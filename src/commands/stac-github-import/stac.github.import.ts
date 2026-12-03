import type { ConfigTileSetRaster } from '@basemaps/config';
import { standardizeLayerName } from '@basemaps/config';
import { fsa } from '@chunkd/fs';
import { command, oneOf, option, string } from 'cmd-ts';
import path from 'path';
import type * as st from 'stac-ts';

import { CliInfo } from '../../cli.info.ts';
import { logger } from '../../log.ts';
import { ConcurrentQueue } from '../../utils/concurrent.queue.ts';
import { DEFAULT_FORMAT } from '../../utils/config.ts';
import { getPacificAucklandYearMonthDay } from '../../utils/date.ts';
import { protocolAwareString } from '../../utils/filelist.ts';
import type { GithubFiles } from '../../utils/github.ts';
import { GithubApi } from '../../utils/github.ts';
import type { GeospatialDataCategory, StacCollectionLinz } from '../../utils/metadata.ts';
import { GeospatialDataCategories } from '../../utils/metadata.ts';
import type { Category } from '../basemaps-github/make.cog.github.ts';
import { Categories } from '../basemaps-github/make.cog.github.ts';
import { config, registerCli, Url, verbose } from '../common.ts';
import { prettyPrint } from '../pretty-print/pretty.print.ts';

const imageryRepo = 'linz/imagery';

/** Basemaps aerial map tile set config */
const DefaultAerialMap = 'https://raw.githubusercontent.com/linz/basemaps-config/master/config/tileset/aerial.json';

const BasemapsCategories: Partial<Record<GeospatialDataCategory, Category>> = {
  [GeospatialDataCategories.RuralAerialPhotos]: 'Rural Aerial Photos',
  [GeospatialDataCategories.UrbanAerialPhotos]: 'Urban Aerial Photos',
  [GeospatialDataCategories.ScannedAerialPhotos]: 'Scanned Aerial Imagery',
  [GeospatialDataCategories.SatelliteImagery]: 'Satellite Imagery',
  [GeospatialDataCategories.Dem]: 'Elevation',
  [GeospatialDataCategories.Dsm]: 'Elevation',
};

/** Max GSD in metres of ancillary aerial photos imported as 'Urban Aerial Photos' */
const AncillaryUrbanMaxGsd = 0.1;

const AerialMapCategories: ReadonlySet<GeospatialDataCategory> = new Set([
  GeospatialDataCategories.RuralAerialPhotos,
  GeospatialDataCategories.UrbanAerialPhotos,
]);

/** Max calendar years between capture end and import for a new aerial map layer */
const AerialMapMaxAgeYears = 2;

export type BasemapsIndividual = 'individual' | 'combined';

/**
 * Repositories that a STAC collection may be imported into
 */
export const ValidRepos: string[] = ['linz/coastal', 'linz/elevation', 'linz/flood-map', imageryRepo];

export const ItemRepos: string[] = ['linz/flood-map'];

export const commandStacGithubImport = command({
  name: 'stac-github-import',
  description: `Format and push a STAC collection.json file (with its items for ${ItemRepos.join(', ')}) and Argo Workflows parameters file to a GitHub repository`,
  version: CliInfo.version,
  args: {
    config,
    verbose,
    //example: s3://linz-workflow-artifacts/2023-04/25-ispi-manawatu-whanganui-2010-2011-0-4m-tttsb/flat/
    source: option({
      type: Url,
      long: 'source',
      description: 'Source location of the collection.json file',
    }),
    // example: s3://linz-imagery/manawatu-whanganui/manawatu-whanganui_2010-2011_0.4m/rgb/2193/
    target: option({
      type: Url,
      long: 'target',
      description: 'Target location for the collection.json file',
    }),
    repoName: option({
      type: oneOf(ValidRepos),
      long: 'repo-name',
      defaultValue: () => imageryRepo,
      defaultValueIsSerializable: true,
    }),
    copyOption: option({
      type: oneOf(['--force', '--no-clobber', '--force-no-clobber']),
      long: 'copy-option',
      defaultValue: () => '--no-clobber' as const,
      defaultValueIsSerializable: true,
    }),
    ticket: option({
      type: string,
      long: 'ticket',
      description: 'Associated JIRA ticket e.g. AIP-74',
      defaultValue: () => '',
      defaultValueIsSerializable: true,
    }),
    basemapsCategory: option({
      type: oneOf(['', 'auto', ...Categories]),
      long: 'basemaps-category',
      description: `Basemaps import category for the parameters file, "auto" from the collection (${imageryRepo} only), empty for no Basemaps import`,
      defaultValue: () => '' as const,
      defaultValueIsSerializable: true,
    }),
    basemapsIndividual: option({
      type: oneOf(['auto', 'individual', 'combined']),
      long: 'basemaps-individual',
      description:
        'Basemaps import as a standalone layer (individual) or into the aerial map (combined), "auto" from the collection and aerial map',
      defaultValue: () => 'auto' as const,
      defaultValueIsSerializable: true,
    }),
    basemapsAerial: option({
      type: Url,
      long: 'basemaps-aerial',
      description: 'Basemaps aerial map tile set config for "auto" --basemaps-individual',
      defaultValue: () => fsa.toUrl(DefaultAerialMap),
      defaultValueIsSerializable: true,
    }),
  },

  async handler(args) {
    registerCli(this, args);

    const gh = new GithubApi(args.repoName);

    const basemapsConfigLocation = new URL('config-url', args.source);
    const prBody: string[] = [];
    const basemapsConfigLink = await fsa.read(basemapsConfigLocation);
    prBody.push(`**Basemaps preview link for Visual QA:** [Basemaps 🗺️](${String(basemapsConfigLink)})`);
    prBody.push(`**ODR destination path:** \`${args.target.href}\``);

    // Load information from the template inside the repo
    logger.info({ template: path.join('template', 'catalog.json') }, 'Stac:ReadTemplate');
    const catalogPath = path.join('template', 'catalog.json');
    const catalog = await gh.getContent(catalogPath);
    if (catalog == null) throw new Error(`Failed to get catalog.json from ${args.repoName} repo.`);
    const catalogJson = JSON.parse(catalog) as st.StacCatalog;

    // Catalog template should have a absolute link to itself
    const selfLink = catalogJson.links.find((f) => f.rel === 'self');
    if (selfLink == null) throw new Error('unable to find self link in catalog');
    logger.info({ href: selfLink.href }, 'Stac:SetRoot');
    // Update the root link in the collection to the one defined in the repo template

    const sourceCollection = new URL('collection.json', args.source);
    const targetCollection = new URL('collection.json', args.target);
    const targetCollectionPath = path.join('stac', targetCollection.pathname);

    const collection = await fsa.readJson<st.StacCollection & StacCollectionLinz>(sourceCollection);

    const rootLink = collection.links.find((f) => f.rel === 'root');
    if (rootLink) {
      rootLink.href = selfLink.href;
      rootLink.type = 'application/json';
    } else {
      collection.links.unshift({ rel: 'root', href: selfLink.href, type: 'application/json' });
    }
    sortLinks(collection.links);

    // branch: "feat/bot-01GYXCC7823GVKF6BJA6K354TR-AIP-36"
    const ticketBranchSuffix = args.ticket ? `-${args.ticket}` : '';
    const branch = `feat/bot-${collection.id}${ticketBranchSuffix}`;

    // commit and pull request title: "feat: import Manawatū-Whanganui 0.4m Rural Aerial Photos (2010-2011) AIP-66"
    const titleTicketSuffix = args.ticket ? ` ${args.ticket}` : '';
    const title = `feat: import ${collection.title}${titleTicketSuffix}`;

    const itemFiles: GithubFiles[] = [];
    if (ItemRepos.includes(args.repoName)) {
      const items = await createItemFiles(collection, sourceCollection, targetCollection);
      const unlinkedItems = await findUnlinkedItemFiles(gh, branch, targetCollectionPath, items);
      itemFiles.push(...items, ...unlinkedItems);
    }
    const collectionFileContent = await prettyPrint(JSON.stringify(collection), DEFAULT_FORMAT);
    const collectionFile = { path: targetCollectionPath, content: collectionFileContent };
    const basemaps = await getBasemapsParameters(collection, args);
    if (basemaps) {
      prBody.push(`**Basemaps import:** ${basemaps.basemaps_category}, ${basemaps.basemaps_individual}`);
    }
    const parametersFileContent = {
      source: args.source,
      target: args.target,
      ticket: args.ticket,
      copy_option: args.copyOption,
      region: collection['linz:region'],
      flatten: 'false',
      ...basemaps,
    };
    const parametersFile = {
      path: `publish-odr-parameters/${collection.id}-${Date.now()}.yaml`,
      content: JSON.stringify(parametersFileContent, null, 2),
    };
    logger.info({ commit: title, branch }, 'Git:Commit');
    // create pull request
    const pr = await gh.createPullRequest(
      branch,
      title,
      [collectionFile, ...itemFiles, parametersFile],
      prBody.join('\n'),
    );
    if (pr != null) {
      const prUrl = new URL(`https://github.com/${args.repoName}/pull/${pr}`);
      logger.info({ prUrl: protocolAwareString(prUrl) }, 'Git:PullRequestCreated');
      await fsa.write(fsa.toUrl('/tmp/pull-request/url'), prUrl.href);
    }
  },
});

/**
 * Basemaps import parameters for the parameters file, "auto" resolved from the collection
 *
 * @returns `undefined` for no Basemaps import
 */
async function getBasemapsParameters(
  collection: st.StacCollection & StacCollectionLinz,
  args: {
    repoName: string;
    basemapsCategory: '' | 'auto' | Category;
    basemapsIndividual: 'auto' | BasemapsIndividual;
    basemapsAerial: URL;
  },
): Promise<{ basemaps_category: Category; basemaps_individual: BasemapsIndividual } | undefined> {
  if (args.basemapsCategory === '') return undefined;
  if (args.basemapsCategory === 'auto' && args.repoName !== imageryRepo) return undefined;
  const category = args.basemapsCategory === 'auto' ? getBasemapsCategory(collection) : args.basemapsCategory;
  if (category == null) return undefined;
  const individual =
    args.basemapsIndividual === 'auto'
      ? getBasemapsIndividual(collection, await isInAerialMap(collection, args.basemapsAerial))
      : args.basemapsIndividual;
  return { basemaps_category: category, basemaps_individual: individual };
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
 * captured up to {@link AerialMapMaxAgeYears} NZ calendar years before `now`, else 'individual'.
 *
 * @param collection STAC Collection
 * @param inAerialMap whether the collection already has a layer in the aerial map
 * @param now import date
 */
export function getBasemapsIndividual(
  collection: st.StacCollection & StacCollectionLinz,
  inAerialMap: boolean,
  now: Date = new Date(),
): BasemapsIndividual {
  if (inAerialMap) return 'combined';
  if (collection['linz:lifecycle'] !== 'completed') return 'individual';
  if (collection['linz:event_name']) return 'individual';
  if (!AerialMapCategories.has(collection['linz:geospatial_category'])) return 'individual';
  const end = collection.extent.temporal.interval[0]?.[1];
  if (end == null) return 'individual';
  return getNzYear(end) < getNzYear(now.toISOString()) - AerialMapMaxAgeYears ? 'individual' : 'combined';
}

/** Calendar year in Pacific/Auckland, as STAC dates are stored as NZ midnight in UTC */
function getNzYear(dateTime: string): number {
  return Number(getPacificAucklandYearMonthDay(dateTime)?.slice(0, 4));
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
    logger.warn({ aerialMap: protocolAwareString(aerialMap), err }, 'StacGithubImport:AerialMapReadFailed');
    return false;
  }
  const name = standardizeLayerName(collection['linz:slug']);
  return tileSet.layers?.some((l) => l.name === name) ?? false;
}

/** All other rel's are set between "root" and "item" */
const RelPriorityDefault = 50;
/** Ensure root rel are put before everything else */
const RelPriority: Record<string, number> = {
  root: 0,
  item: 100,
};

/** Sort collection links keeping non items at the top then items sorted by href */
export function sortLinks(links: st.StacLink[]): void {
  links.sort((a, b) => {
    if (a.rel === b.rel) return a.href.localeCompare(b.href);
    const aRel = RelPriority[a.rel] ?? RelPriorityDefault;
    const bRel = RelPriority[b.rel] ?? RelPriorityDefault;
    if (aRel === bRel) return a.href.localeCompare(b.href);
    return aRel - bRel;
  });
}

/** Read the items the collection links, unchanged, at their target paths */
export async function createItemFiles(
  collection: st.StacCollection,
  sourceCollection: URL,
  targetCollection: URL,
): Promise<GithubFiles[]> {
  const queue = new ConcurrentQueue(25);
  const files: GithubFiles[] = [];
  for (const link of collection.links) {
    if (link.rel !== 'item') continue;
    queue.push(async () => {
      const content = await fsa.read(new URL(link.href, sourceCollection));
      const target = new URL(link.href, targetCollection);
      files.push({ path: path.join('stac', target.pathname), content: content.toString() });
    });
  }
  await queue.join();
  return files;
}

/** Find the .json files next to the collection that it no longer links */
export async function findUnlinkedItemFiles(
  gh: Pick<GithubApi, 'getBranch' | 'listFiles'>,
  branch: string,
  collectionPath: string,
  itemFiles: GithubFiles[],
): Promise<GithubFiles[]> {
  const linked = new Set([collectionPath, ...itemFiles.map((f) => f.path)]);
  const ref = (await gh.getBranch(branch)) ?? 'master';
  const files = await gh.listFiles(ref, path.dirname(collectionPath));
  return files.filter((f) => f.endsWith('.json') && !linked.has(f)).map((f) => ({ path: f, content: null }));
}
