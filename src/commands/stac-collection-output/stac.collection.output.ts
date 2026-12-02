import type { ConfigTileSetRaster } from '@basemaps/config';
import { standardizeLayerName } from '@basemaps/config';
import { fsa } from '@chunkd/fs';
import { command, option, optional } from 'cmd-ts';
import type { StacCollection } from 'stac-ts';

import { CliInfo } from '../../cli.info.ts';
import { logger } from '../../log.ts';
import { protocolAwareString } from '../../utils/filelist.ts';
import { MapSheet } from '../../utils/mapsheet.ts';
import type { GeospatialDataCategory, StacCollectionLinz } from '../../utils/metadata.ts';
import { GeospatialDataCategories } from '../../utils/metadata.ts';
import type { Category } from '../basemaps-github/make.cog.github.ts';
import { config, registerCli, Url, UrlFolder, urlPathEndsWith, verbose } from '../common.ts';

const BasemapsCategories: Partial<Record<GeospatialDataCategory, Category>> = {
  [GeospatialDataCategories.RuralAerialPhotos]: 'Rural Aerial Photos',
  [GeospatialDataCategories.UrbanAerialPhotos]: 'Urban Aerial Photos',
  [GeospatialDataCategories.ScannedAerialPhotos]: 'Scanned Aerial Imagery',
  [GeospatialDataCategories.SatelliteImagery]: 'Satellite Imagery',
  [GeospatialDataCategories.Dem]: 'Elevation',
  [GeospatialDataCategories.Dsm]: 'Elevation',
};

/** Max GSD in metres of ancillary aerial photos imported as 'Urban Aerial Photos' */
export const AncillaryUrbanMaxGsd = 0.1;

const AerialMapCategories: ReadonlySet<GeospatialDataCategory> = new Set([
  GeospatialDataCategories.RuralAerialPhotos,
  GeospatialDataCategories.UrbanAerialPhotos,
]);

/** Max calendar years between capture end and import for a new aerial map layer */
export const AerialMapMaxAgeYears = 2;

export type BasemapsIndividual = 'individual' | 'combined';

/** Output files written for Argo, keyed by file name */
export type StacCollectionOutputFiles = {
  scale: string;
  /** Empty if the collection has no Basemaps category */
  basemaps_category: Category | '';
  basemaps_individual: BasemapsIndividual;
};

export const commandStacCollectionOutput = command({
  name: 'stac-collection-output',
  description: 'Read a STAC collection. Outputs implemented field(s): scale, basemaps_category, basemaps_individual.',
  version: CliInfo.version,
  args: {
    config,
    verbose,
    odrUrl: option({
      type: Url,
      long: 'odr-url',
      description: 'Open Data Registry URL of existing dataset',
    }),
    output: option({
      type: UrlFolder,
      long: 'output',
      description: 'Where to store output files',
      defaultValueIsSerializable: true,
      defaultValue: () => fsa.toUrl('file:///tmp/stac-collection-output/'),
    }),
    basemapsAerial: option({
      type: optional(Url),
      long: 'basemaps-aerial',
      description:
        'Basemaps aerial map tile set config, e.g. https://raw.githubusercontent.com/linz/basemaps-config/master/config/tileset/aerial.json. Collections with a layer in it are "combined" in basemaps_individual',
    }),
  },

  async handler(args) {
    registerCli(this, args);
    const startTime = performance.now();

    logger.info('StacCollectionOutput:Start');

    const collectionLocation = urlPathEndsWith(args.odrUrl, '/collection.json')
      ? args.odrUrl
      : new URL('collection.json', args.odrUrl);
    const collection = await fsa.readJson<StacCollection & StacCollectionLinz>(collectionLocation);
    if (collection == null) {
      throw new Error(`Failed to get collection.json from ${protocolAwareString(collectionLocation)}.`);
    }
    const scale = getScale(collection, collectionLocation);
    const basemapsCategory = getBasemapsCategory(collection);
    const inAerialMap = args.basemapsAerial ? await isInAerialMap(collection, args.basemapsAerial) : false;
    const basemapsIndividual = getBasemapsIndividual(collection, inAerialMap);
    await writeSetupFiles(
      { scale, basemaps_category: basemapsCategory ?? '', basemaps_individual: basemapsIndividual },
      args.output,
    );
    logger.info(
      {
        duration: performance.now() - startTime,
        args: { odrUrl: args.odrUrl, scale, basemapsCategory, inAerialMap, basemapsIndividual },
      },
      'StacCollectionOutput:Done',
    );
  },
});

/**
 * Get the scale from the first item link in a STAC Collection.
 * Example item link format is CM01_5000_0305.json with the scale being '5000'.
 *
 * @param collection STAC Collection
 * @param collectionLocation Location of the STAC Collection
 * @throws Will throw an error if the scale is not retrieved
 * @returns scale as a string
 */
export function getScale(collection: StacCollection & StacCollectionLinz, collectionLocation: URL): string {
  const itemLink = collection.links.find((f) => f.rel === 'item');
  if (!itemLink?.href) {
    logger.error({ collection: protocolAwareString(collectionLocation) }, 'GetScale:Failed:ItemLinkRefMissing');
    throw new Error(`No valid item link href found in collection at ${protocolAwareString(collectionLocation)}.`);
  }
  const mapTileIndex = MapSheet.getMapTileIndex(itemLink.href);
  const scale = mapTileIndex?.gridSize.toString();
  if (!scale) {
    logger.error({ collection: protocolAwareString(collectionLocation), itemLink: itemLink.href }, 'GetScale:Failed');
    throw new Error(
      `Failed to get scale from collection ${protocolAwareString(collectionLocation)} itemLink ${itemLink.href}.`,
    );
  }
  return scale;
}

/**
 * Get the Basemaps import category of a STAC Collection.
 * Imagery with a `linz:event_name` is 'Event'.
 * Ancillary aerial photos are 'Urban Aerial Photos' up to {@link AncillaryUrbanMaxGsd}, else 'Rural Aerial Photos'.
 *
 * @param collection STAC Collection
 * @returns Basemaps category, `undefined` if the geospatial category has none
 */
export function getBasemapsCategory(collection: StacCollectionLinz): Category | undefined {
  const geospatialCategory = collection['linz:geospatial_category'];
  const category =
    geospatialCategory === GeospatialDataCategories.AncillaryAerialPhotos
      ? getAncillaryCategory(collection.gsd)
      : BasemapsCategories[geospatialCategory];
  if (category == null) return undefined;
  if (category !== 'Elevation' && collection['linz:event_name']) return 'Event';
  return category;
}

function getAncillaryCategory(gsd: number | undefined): Category {
  if (gsd != null && gsd <= AncillaryUrbanMaxGsd) return 'Urban Aerial Photos';
  return 'Rural Aerial Photos';
}

/**
 * Get the Basemaps import config of a STAC Collection.
 * 'combined' (aerial map) if the layer is in the aerial map,
 * or if the collection is completed, non-event rural or urban aerial photos
 * captured up to {@link AerialMapMaxAgeYears} calendar years before `now`, else 'individual'.
 *
 * @param collection STAC Collection
 * @param inAerialMap whether the collection already has a layer in the aerial map
 * @param now import date
 */
export function getBasemapsIndividual(
  collection: StacCollection & StacCollectionLinz,
  inAerialMap: boolean,
  now: Date = new Date(),
): BasemapsIndividual {
  if (inAerialMap) return 'combined';
  if (collection['linz:lifecycle'] !== 'completed') return 'individual';
  if (collection['linz:event_name']) return 'individual';
  if (!AerialMapCategories.has(collection['linz:geospatial_category'])) return 'individual';
  const end = collection.extent.temporal.interval[0]?.[1];
  if (end == null) return 'individual';
  return new Date(end).getUTCFullYear() < now.getUTCFullYear() - AerialMapMaxAgeYears ? 'individual' : 'combined';
}

/**
 * Check if the Basemaps aerial map has a layer named after the collection's `linz:slug`; false if the config can't be read or has no layers.
 *
 * @param collection STAC Collection
 * @param aerialMap Basemaps aerial map tile set config location
 */
export async function isInAerialMap(collection: StacCollectionLinz, aerialMap: URL): Promise<boolean> {
  let tileSet: Partial<ConfigTileSetRaster>;
  try {
    tileSet = await fsa.readJson<Partial<ConfigTileSetRaster>>(aerialMap);
  } catch (err) {
    logger.warn({ aerialMap: protocolAwareString(aerialMap), err }, 'StacCollectionOutput:AerialMapReadFailed');
    return false;
  }
  const name = standardizeLayerName(collection['linz:slug']);
  return tileSet.layers?.some((l) => l.name === name) ?? false;
}

/**
 * Write the implemented STAC collection fields to files for Argo to use
 *
 * @param fields file name to value
 * @param output the output path for the setup files
 */
async function writeSetupFiles(fields: StacCollectionOutputFiles, output: URL): Promise<void> {
  for (const [name, value] of Object.entries<string>(fields)) {
    await fsa.write(new URL(name, output), value);
  }
}
