import { fsa } from '@chunkd/fs';
import type { StacCollection } from 'stac-ts';

import { urlPathEndsWith } from '../commands/common.ts';
import { logger } from '../log.ts';
import { protocolAwareString } from './filelist.ts';
import type { StacCollectionLinz } from './metadata.ts';
import { slugify } from './slugify.ts';

export interface PublishedCollection {
  collection: StacCollection & StacCollectionLinz;
  /** Location of the `collection.json` */
  location: URL;
}

/**
 * Load the published collection of a dataset being resupplied.
 *
 * @param odrUrl folder or `collection.json` of the published collection
 * @param category geospatial category of the new dataset
 *
 * @throws if the collection is missing, its slug is invalid, or its category differs
 */
export async function loadPublishedCollection(odrUrl: URL, category: string): Promise<PublishedCollection> {
  const location = urlPathEndsWith(odrUrl, '/collection.json') ? odrUrl : new URL('collection.json', odrUrl);
  const collection = await fsa.readJson<StacCollection & StacCollectionLinz>(location);
  if (collection == null) throw new Error(`Failed to get collection.json from ${protocolAwareString(location)}.`);

  const slug = collection['linz:slug'];
  if (slug !== slugify(slug)) throw new Error(`Invalid slug: ${slug}.`);

  const odrCategory = collection['linz:geospatial_category'];
  if (odrCategory !== category) {
    logger.error({ odrCategory, expected: category }, 'LoadPublishedCollection:Error:GeospatialCategoryMismatch');
    throw new Error(
      `Geospatial category at ODR URL [${odrCategory}] does not match new dataset category [${category}]`,
    );
  }
  return { collection, location };
}

/**
 * Check a new collection does not overwrite a published one
 *
 * @param target folder of the new collection
 *
 * @throws if there is a `collection.json` in the folder
 */
export async function assertNoPublishedCollection(target: string): Promise<void> {
  const location = new URL('collection.json', target);
  if (await fsa.exists(location)) {
    throw new Error(
      `An existing collection was found at ${protocolAwareString(location)}. To overwrite or update the existing collection, supply its ODR URL using odr_url.`,
    );
  }
}

/**
 * Write setup values to files for Argo to use
 *
 * @param output folder of the setup files
 * @param values file contents by file name
 */
export async function writeSetupFiles(output: URL, values: Record<string, string>): Promise<void> {
  for (const [name, value] of Object.entries(values)) await fsa.write(new URL(name, output), value);
}
