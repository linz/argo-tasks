import { fsa } from '@chunkd/fs';
import { boolean, command, flag, option, optional, string } from 'cmd-ts';
import path from 'node:path';
import { ulid } from 'ulid';

import { CliInfo } from '../../cli.info.ts';
import { logger } from '../../log.ts';
import { assertNoPublishedCollection, loadPublishedCollection, writeSetupFiles } from '../../utils/collection.setup.ts';
import { protocolAwareString } from '../../utils/filelist.ts';
import { GeospatialDataCategories } from '../../utils/metadata.ts';
import { slugify } from '../../utils/slugify.ts';
import { config, registerCli, Url, UrlFolder, verbose } from '../common.ts';
import { formatBucketName, generatePath } from '../generate-path/path.generate.ts';
import type { FloodModelOutput } from './flood.map.metadata.ts';
import {
  descriptionFromProjectName,
  getNotOpenLicence,
  getRegion,
  getUnapproved,
  OpenLicences,
} from './flood.map.metadata.ts';

const HarmonisationLog = 'processing:harmonisation_log';

interface HarmonisationLogFields {
  modelling_project_name?: string;
  owned_by_organisation?: string | null;
  publication_state?: string | null;
  licence_type?: string | null;
}

export interface FloodMapSetup {
  collectionId: string;
  slug: string;
  region: string;
  geographicDescription: string;
}

export const commandFloodMapSetup = command({
  name: 'flood-map-setup',
  description:
    'Flood map collection setup for a modelling project. Outputs collection-id, linz-slug, region and geographic-description files within /tmp/flood-map-setup/',
  version: CliInfo.version,
  args: {
    config,
    verbose,

    source: option({
      type: UrlFolder,
      long: 'source',
      description: 'MCERT export folder, containing <folder>/<declaration_id>.json',
    }),

    project: option({
      type: string,
      long: 'project',
      description: 'Modelling project name, e.g. "Waitara River Flood Model"',
    }),

    region: option({
      type: optional(string),
      long: 'region',
      description: 'Region of the collection, instead of the region of the organisations',
    }),

    geographicDescription: option({
      type: optional(string),
      long: 'geographic-description',
      description: 'Geographic description of the collection, instead of the one from the project name',
    }),

    odrUrl: option({
      type: optional(Url),
      long: 'odr-url',
      description: 'Open Data Registry URL of the existing collection',
    }),

    allowRenamedProject: flag({
      type: boolean,
      defaultValue: () => false,
      long: 'allow-renamed-project',
      description: 'Allow the collection at --odr-url to have another modelling project name',
      defaultValueIsSerializable: true,
    }),

    targetBucketName: option({
      type: string,
      long: 'target-bucket-name',
      description: 'Target bucket name, e.g. nz-flood-map',
    }),

    output: option({
      type: UrlFolder,
      long: 'output',
      description: 'Where to store output files',
      defaultValueIsSerializable: true,
      defaultValue: () => fsa.toUrl('file:///tmp/flood-map-setup/'),
    }),
  },

  async handler(args) {
    registerCli(this, args);
    const startTime = performance.now();
    logger.info({ project: args.project }, 'FloodMapSetup:Start');

    const outputs = await loadPublishableOutputs(args.source, args.project);
    const setup = args.odrUrl
      ? await setupFromCollection(args.odrUrl, args.project, args.allowRenamedProject)
      : setupFromOutputs(args.project, outputs, args.region, args.geographicDescription);

    if (args.odrUrl == null) {
      const target = generatePath({
        targetBucketName: formatBucketName(args.targetBucketName),
        geospatialCategory: GeospatialDataCategories.FloodMap,
        region: setup.region,
        slug: setup.slug,
      });
      await assertNoPublishedCollection(target);
    }

    await writeSetupFiles(args.output, {
      'collection-id': setup.collectionId,
      'linz-slug': setup.slug,
      region: setup.region,
      'geographic-description': setup.geographicDescription,
    });
    logger.info({ duration: performance.now() - startTime, ...setup }, 'FloodMapSetup:Done');
  },
});

/**
 * Reuse the setup of the published collection of the project
 *
 * @throws if the collection is for another project name, unless `allowRenamedProject`
 */
export async function setupFromCollection(
  odrUrl: URL,
  project: string,
  allowRenamedProject = false,
): Promise<FloodMapSetup> {
  const { collection, location } = await loadPublishedCollection(odrUrl, GeospatialDataCategories.FloodMap);

  const odrProject = collection['flood:modelling_project_name'];
  if (odrProject !== project) {
    const odrLocation = protocolAwareString(location);
    if (!allowRenamedProject) {
      throw new Error(
        `Collection ${odrLocation} is for modelling project "${String(odrProject)}", not "${project}". Pass --allow-renamed-project to reuse it`,
      );
    }
    logger.warn({ odrUrl: odrLocation, odrProject, project }, 'FloodMapSetup:Warn:ProjectNameMismatch');
  }

  return {
    collectionId: collection.id,
    slug: collection['linz:slug'],
    region: collection['linz:region'],
    geographicDescription: collection['linz:geographic_description'] ?? '',
  };
}

/** New setup from the MCERT outputs of the project */
export function setupFromOutputs(
  project: string,
  outputs: FloodModelOutput[],
  region?: string,
  geographicDescription?: string,
): FloodMapSetup {
  const description = geographicDescription?.trim() || descriptionFromProjectName(project);
  return {
    collectionId: ulid(),
    slug: slugify(description),
    region: region?.trim() || getRegion(outputs),
    geographicDescription: description,
  };
}

/**
 * Load the outputs of a modelling project to publish.
 *
 * @throws if there are none, or any is not approved for publication or has no open licence
 */
export async function loadPublishableOutputs(source: URL, project: string): Promise<FloodModelOutput[]> {
  const outputs = await loadProjectOutputs(source, project);
  if (outputs.length === 0) {
    throw new Error(`No outputs for modelling project "${project}" in ${protocolAwareString(source)}`);
  }
  const unapproved = getUnapproved(outputs).map((o) => describeOutput(o, o.publicationState, 'publication_state'));
  const notOpen = getNotOpenLicence(outputs).map((o) => describeOutput(o, o.licence, 'licence_type'));

  const errors: string[] = [];
  if (unapproved.length > 0) {
    errors.push(`Outputs of modelling project "${project}" not approved for publication: ${unapproved.join(', ')}`);
  }
  if (notOpen.length > 0) {
    errors.push(
      `Outputs of modelling project "${project}" without an open licence (${OpenLicences.join(', ')}): ${notOpen.join(', ')}`,
    );
  }
  if (errors.length > 0) throw new Error(errors.join('. '));
  return outputs;
}

function describeOutput(output: FloodModelOutput, value: string | null | undefined, field: string): string {
  return `${output.folder}/${output.id} (${value ?? `no ${field}`})`;
}

/** Load the outputs of a modelling project from `<source>/<folder>/<declaration_id>.json` */
export async function loadProjectOutputs(source: URL, project: string): Promise<FloodModelOutput[]> {
  const outputs: FloodModelOutput[] = [];
  for await (const location of fsa.list(source)) {
    const relative = path.posix.relative(source.pathname, location.pathname);
    const folder = path.posix.dirname(relative);
    if (!relative.endsWith('.json') || folder === '.' || folder.includes('/')) continue;

    const stac = await fsa.readJson<{ properties?: Record<string, HarmonisationLogFields | undefined> }>(location);
    const log = stac.properties?.[HarmonisationLog];
    if (log?.modelling_project_name !== project) continue;
    outputs.push({
      id: path.posix.basename(relative, '.json'),
      folder,
      owner: log.owned_by_organisation,
      publicationState: log.publication_state,
      licence: log.licence_type,
    });
  }
  return outputs;
}
