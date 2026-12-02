import type { ConfigTileSetRaster } from '@basemaps/config';
import { standardizeLayerName } from '@basemaps/config';
import { fsa } from '@chunkd/fs';
import type { StacCollection } from 'stac-ts';

import type { Category } from '../commands/basemaps-github/make.cog.github.ts';
import { logger } from '../log.ts';
import { protocolAwareString } from './filelist.ts';
import type { GeospatialDataCategory, StacCollectionLinz } from './metadata.ts';
import { GeospatialDataCategories } from './metadata.ts';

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

/** Basemaps aerial map tile set config */
export const DefaultAerialMap =
  'https://raw.githubusercontent.com/linz/basemaps-config/master/config/tileset/aerial.json';

export type BasemapsIndividual = 'individual' | 'combined';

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
 * Check if the Basemaps aerial map has a layer named after the collection's `linz:slug`; false if the config can't be read.
 *
 * @param collection STAC Collection
 * @param aerialMap Basemaps aerial map tile set config location
 */
export async function isInAerialMap(collection: StacCollectionLinz, aerialMap: URL): Promise<boolean> {
  let tileSet: Partial<ConfigTileSetRaster>;
  try {
    tileSet = await fsa.readJson<Partial<ConfigTileSetRaster>>(aerialMap);
  } catch (err) {
    logger.warn({ aerialMap: protocolAwareString(aerialMap), err }, 'BasemapsImport:AerialMapReadFailed');
    return false;
  }
  const name = standardizeLayerName(collection['linz:slug']);
  return tileSet.layers?.some((l) => l.name === name) ?? false;
}
