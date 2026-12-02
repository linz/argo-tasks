import { fsa } from '@chunkd/fs';
import { command, oneOf, option, string } from 'cmd-ts';
import path from 'path';
import type * as st from 'stac-ts';

import { CliInfo } from '../../cli.info.ts';
import { logger } from '../../log.ts';
import type { BasemapsIndividual } from '../../utils/basemaps.import.ts';
import {
  DefaultAerialMap,
  getBasemapsCategory,
  getBasemapsIndividual,
  isInAerialMap,
} from '../../utils/basemaps.import.ts';
import { ConcurrentQueue } from '../../utils/concurrent.queue.ts';
import { DEFAULT_FORMAT } from '../../utils/config.ts';
import { protocolAwareString } from '../../utils/filelist.ts';
import type { GithubFiles } from '../../utils/github.ts';
import { GithubApi } from '../../utils/github.ts';
import type { StacCollectionLinz } from '../../utils/metadata.ts';
import type { Category } from '../basemaps-github/make.cog.github.ts';
import { Categories } from '../basemaps-github/make.cog.github.ts';
import { config, registerCli, Url, verbose } from '../common.ts';
import { prettyPrint } from '../pretty-print/pretty.print.ts';

const imageryRepo = 'linz/imagery';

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
