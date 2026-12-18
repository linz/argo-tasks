import { Epsg } from '@basemaps/geo';
import { fsa } from '@chunkd/fs';
import type { Tiff } from '@cogeotiff/core';
import { command, option, positional, string } from 'cmd-ts';
import type { StacCollection, StacItem } from 'stac-ts';

import { CliInfo } from '../../cli.info.ts';
import { logger } from '../../log.ts';
import { protocolAwareString } from '../../utils/filelist.ts';
import type { LasHeader } from '../../utils/las.ts';
import { isPointCloud, readLasHeader } from '../../utils/las.ts';
import { MapSheetRegistry } from '../../utils/mapsheet.ts';
import type { StacCollectionLinz } from '../../utils/metadata.ts';
import { GeospatialDataCategories, isCoastalAncillary } from '../../utils/metadata.ts';
import { config, createTiff, registerCli, UrlFolder, verbose } from '../common.ts';

export interface PathMetadata {
  targetBucketName: string;
  geospatialCategory: string;
  region: string;
  slug: string;
  /** Ground sample distance in metres; not set for point clouds */
  gsd?: number;
  epsg: number;
}

export const commandGeneratePath = command({
  name: 'generate-path',
  description: 'Generate target path from collection metadata',
  version: CliInfo.version,
  args: {
    config,
    verbose,

    targetBucketName: option({
      type: string,
      long: 'target-bucket-name',
      description: 'Target bucket name, e.g. nz-imagery',
    }),

    source: positional({
      type: UrlFolder,
      displayName: 'path',
      description: 'path to source data where collection.json file is located',
    }),
  },

  async handler(args) {
    registerCli(this, args);
    const startTime = performance.now();

    logger.info({ source: protocolAwareString(args.source) }, 'GeneratePath:Start');

    const collection = await fsa.readJson<StacCollection & StacCollectionLinz>(new URL('collection.json', args.source));
    if (collection == null) throw new Error(`Failed to get collection.json from ${protocolAwareString(args.source)}.`);

    const { gsd, epsg } = await loadGsdEpsg(args.source, collection);

    const metadata: PathMetadata = {
      targetBucketName: formatBucketName(args.targetBucketName),
      geospatialCategory: collection['linz:geospatial_category'],
      region: collection['linz:region'],
      slug: collection['linz:slug'],
      gsd,
      epsg,
    };

    const target = generatePath(metadata);

    const collectionLocation = new URL('collection.json', target);

    if (await fsa.exists(collectionLocation)) {
      throw new Error(
        `An existing collection was found at ${protocolAwareString(collectionLocation)}. To overwrite or update the existing collection, supply its ODR URL using odr_url.`,
      );
    }

    logger.info({ duration: performance.now() - startTime, target }, 'GeneratePath:Done');

    await fsa.write(fsa.toUrl('/tmp/generate-path/target'), target);
    logger.info({ location: '/tmp/generate-path/target', target }, 'GeneratePath:Written');
  },
});

/**
 * Generates target path based on dataset category.
 *
 * @param metadata
 * @returns
 */
export function generatePath(metadata: PathMetadata): string {
  const gsdSuffix = isCoastalAncillary(metadata.targetBucketName, metadata.geospatialCategory)
    ? `_${requireGsd(metadata)}m`
    : '';
  if (
    metadata.geospatialCategory === GeospatialDataCategories.AncillaryAerialPhotos ||
    metadata.geospatialCategory === GeospatialDataCategories.UrbanAerialPhotos ||
    metadata.geospatialCategory === GeospatialDataCategories.RuralAerialPhotos ||
    metadata.geospatialCategory === GeospatialDataCategories.SatelliteImagery ||
    metadata.geospatialCategory === GeospatialDataCategories.ScannedAerialPhotos
  ) {
    return `s3://${metadata.targetBucketName}/${metadata.region}/${metadata.slug}/rgb${gsdSuffix}/${metadata.epsg}/`;
  }
  if (
    metadata.geospatialCategory === GeospatialDataCategories.NearInfraredAerialPhotos ||
    metadata.geospatialCategory === GeospatialDataCategories.NearInfraredSatelliteImagery ||
    metadata.geospatialCategory === GeospatialDataCategories.AncillaryNearInfraredAerialPhotos
  ) {
    return `s3://${metadata.targetBucketName}/${metadata.region}/${metadata.slug}/rgbnir${gsdSuffix}/${metadata.epsg}/`;
  }
  if (
    metadata.geospatialCategory === GeospatialDataCategories.Dem ||
    metadata.geospatialCategory === GeospatialDataCategories.Dsm ||
    metadata.geospatialCategory === GeospatialDataCategories.DemHillshade ||
    metadata.geospatialCategory === GeospatialDataCategories.DemHillshadeIgor ||
    metadata.geospatialCategory === GeospatialDataCategories.DsmHillshade ||
    metadata.geospatialCategory === GeospatialDataCategories.DsmHillshadeIgor ||
    metadata.geospatialCategory === GeospatialDataCategories.Intensity
  ) {
    return `s3://${metadata.targetBucketName}/${metadata.region}/${metadata.slug}/${metadata.geospatialCategory}_${requireGsd(metadata)}m/${metadata.epsg}/`;
  }
  if (metadata.geospatialCategory === GeospatialDataCategories.PointCloud) {
    return `s3://${metadata.targetBucketName}/${metadata.region}/${metadata.slug}/pc/${metadata.epsg}/`;
  }

  throw new Error(
    `Path can't be generated from collection as no matching category for ${metadata.geospatialCategory}.`,
  );
}

/** @throws if the category needs a GSD in its path but none was supplied */
function requireGsd(metadata: PathMetadata): number {
  if (metadata.gsd == null) {
    throw new Error(`Missing GSD for geospatial category ${metadata.geospatialCategory}.`);
  }
  return metadata.gsd;
}

export function formatBucketName(bucketName: string): string {
  if (bucketName.startsWith('s3://')) return bucketName.replace('s3://', '').replace('/', '');
  return bucketName;
}

/*
 *  nb: The following functions: 'loadFirstTiff', 'extractGsd', and 'extractEpsg' are
 *  workarounds for use until the eo stac extension is added to the collection.json.
 */

/**
 * GSD and EPSG of a collection from its first TIFF.
 * Point clouds have no GSD, so only their EPSG is returned, read from their first point cloud
 */
export async function loadGsdEpsg(
  source: URL,
  collection: StacCollection & StacCollectionLinz,
): Promise<{ gsd?: number; epsg: number }> {
  if (collection['linz:geospatial_category'] === GeospatialDataCategories.PointCloud) {
    return { epsg: extractPointCloudEpsg(await loadFirstPointCloud(source, collection)) };
  }
  const tiff = await loadFirstTiff(source, collection);
  return { gsd: extractGsd(tiff), epsg: extractEpsg(tiff) };
}

/**
 * Gets the first item listed in collection
 *
 * @returns the item and its location
 */
async function loadFirstItem(source: URL, collection: StacCollection): Promise<{ item: StacItem; itemLocation: URL }> {
  const itemLink = collection.links.find((f) => f.rel === 'item')?.href;
  if (itemLink == null) throw new Error(`No items in collection from ${protocolAwareString(source)}.`);

  const itemLocation = new URL(itemLink, source);
  const item = await fsa.readJson<StacItem>(itemLocation);
  if (item == null) throw new Error(`Failed to get item.json from ${protocolAwareString(itemLocation)}.`);
  return { item, itemLocation };
}

/**
 * Gets tiff of first item listed in collection
 *
 * @param source
 * @param collection
 * @returns
 */
export async function loadFirstTiff(source: URL, collection: StacCollection): Promise<Tiff> {
  const { item, itemLocation } = await loadFirstItem(source, collection);

  const tiffLink = item.assets['visual']?.href;
  if (tiffLink == null) throw new Error(`No tiff assets in Item: ${protocolAwareString(itemLocation)}`);

  const tiffLocation = new URL(tiffLink, source);
  const tiff = await createTiff(tiffLocation);
  if (tiff == null) throw new Error(`Failed to get tiff from ${protocolAwareString(tiffLocation)}.`);
  return tiff;
}

/**
 * Gets the LAS header of the first LAS/LAZ asset of the first item listed in collection
 */
export async function loadFirstPointCloud(source: URL, collection: StacCollection): Promise<LasHeader> {
  const { item, itemLocation } = await loadFirstItem(source, collection);

  const pointCloudLocation = Object.values(item.assets)
    .map((asset) => new URL(asset.href, source))
    .find(isPointCloud);
  if (pointCloudLocation == null) {
    throw new Error(`No point cloud assets in Item: ${protocolAwareString(itemLocation)}`);
  }
  return readLasHeader(pointCloudLocation);
}

/**
 * Load the ground sample distance from a tiff
 *
 * @throws if no GSD is defined
 *
 * @param tiff to load the data from
 * @returns GSD if it exists
 */
export function extractGsd(tiff: Tiff): number {
  const gsd = tiff.images[0]?.resolution[0];
  if (gsd == null) throw new Error(`Missing resolution tiff tag: ${protocolAwareString(tiff.source.url)}`);
  return gsd;
}

/**
 * Load the projection EPSG code from a tiff
 *
 * @throws if no ESPG code is defined
 *
 * @param tiff to load the data from
 * @returns EPSG code if it exists
 */
export function extractEpsg(tiff: Tiff): number {
  const epsg = tiff.images[0]?.epsg;
  if (epsg == null) throw new Error(`Missing epsg tiff tag: ${protocolAwareString(tiff.source.url)}`);
  return validateEpsg(epsg, `tiff: ${protocolAwareString(tiff.source.url)}`);
}

/**
 * Load the horizontal projection EPSG code from a point cloud LAS header
 *
 * @throws if no EPSG code is defined
 */
export function extractPointCloudEpsg(header: LasHeader): number {
  if (header.epsg == null) throw new Error(`Missing point cloud CRS: ${protocolAwareString(header.source)}`);
  return validateEpsg(header.epsg, `point cloud: ${protocolAwareString(header.source)}`);
}

/**
 * @throws if the EPSG code is not a known projection or LINZ map sheet projection
 *
 * @param epsg EPSG code to check
 * @param from where the code was read from, for the error message
 */
function validateEpsg(epsg: number, from: string): number {
  if (!Epsg.Codes.has(epsg) && MapSheetRegistry[epsg] == null) throw new Error(`Invalid EPSG code: ${epsg} on ${from}`);
  return epsg;
}
