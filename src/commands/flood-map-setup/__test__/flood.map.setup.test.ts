import { fsa, FsMemory } from '@chunkd/fs';
import assert from 'node:assert';
import { afterEach, before, describe, it } from 'node:test';

import type { CommandArguments } from '../../../utils/type.util.ts';
import {
  commandFloodMapSetup,
  loadProjectOutputs,
  loadPublishableOutputs,
  setupFromCollection,
  setupFromOutputs,
} from '../flood.map.setup.ts';

function mcertOutput(
  project: string,
  owner: string | null,
  state: string | null = 'approved_for_publication',
  licence: string | null = 'CC-BY-4.0',
): string {
  return JSON.stringify({
    properties: {
      'processing:harmonisation_log': {
        modelling_project_name: project,
        owned_by_organisation: owner,
        publication_state: state,
        licence_type: licence,
      },
    },
  });
}

const Ulid = /^[0-9A-HJKMNP-TV-Z]{26}$/;

describe('flood-map-setup', () => {
  const mem = new FsMemory();
  const source = fsa.toUrl('memory://bucket/export/');

  before(() => {
    fsa.register('memory://', mem);
    fsa.register('s3://nz-flood-map/', mem);
  });

  afterEach(() => {
    mem.files.clear();
  });

  async function writeExport(): Promise<void> {
    await fsa.write(
      new URL('wellington_water/a.json', source),
      mcertOutput('Example River Flood Model', 'Hutt City Council'),
    );
    await fsa.write(new URL('wellington_water/a.parquet', source), 'parquet');
    await fsa.write(new URL('hutt_city_council/b.json', source), mcertOutput('Example River Flood Model', null));
    await fsa.write(new URL('nelson_city_council/c.json', source), mcertOutput('Sample River', 'Nelson City Council'));
    await fsa.write(new URL('manifest.json', source), '{}');
    await fsa.write(new URL('old/hutt_city_council/d.json', source), mcertOutput('Example River Flood Model', null));
  }

  describe('loadProjectOutputs', () => {
    it('should load the outputs of a project from the export folders only', async () => {
      await writeExport();
      const outputs = await loadProjectOutputs(source, 'Example River Flood Model');
      assert.deepEqual(
        outputs.sort((a, b) => a.folder.localeCompare(b.folder)),
        [
          {
            id: 'b',
            folder: 'hutt_city_council',
            owner: null,
            publicationState: 'approved_for_publication',
            licence: 'CC-BY-4.0',
          },
          {
            id: 'a',
            folder: 'wellington_water',
            owner: 'Hutt City Council',
            publicationState: 'approved_for_publication',
            licence: 'CC-BY-4.0',
          },
        ],
      );
    });
  });

  describe('loadPublishableOutputs', () => {
    it('should load approved outputs', async () => {
      await writeExport();
      const outputs = await loadPublishableOutputs(source, 'Example River Flood Model');
      assert.equal(outputs.length, 2);
    });

    it('should fail for an unknown project', async () => {
      await writeExport();
      await assert.rejects(loadPublishableOutputs(source, 'Unknown Model'), {
        message: 'No outputs for modelling project "Unknown Model" in memory://bucket/export/',
      });
    });

    it('should fail if any output is not approved for publication', async () => {
      await writeExport();
      await fsa.write(
        new URL('hutt_city_council/e.json', source),
        mcertOutput('Example River Flood Model', null, 'awaiting_council_review'),
      );
      await fsa.write(
        new URL('hutt_city_council/f.json', source),
        mcertOutput('Example River Flood Model', null, null),
      );
      await assert.rejects(loadPublishableOutputs(source, 'Example River Flood Model'), {
        message:
          'Outputs of modelling project "Example River Flood Model" not approved for publication: ' +
          'hutt_city_council/e (awaiting_council_review), hutt_city_council/f (no publication_state)',
      });
    });

    it('should load outputs with any open licence', async () => {
      for (const licence of ['CC0-1.0', 'CC-BY-4.0', 'OGL-UK-3.0']) {
        await fsa.write(
          new URL(`nelson_city_council/${licence}.json`, source),
          mcertOutput('Sample River', 'Nelson City Council', 'approved_for_publication', licence),
        );
      }
      const outputs = await loadPublishableOutputs(source, 'Sample River');
      assert.equal(outputs.length, 3);
    });

    it('should fail if any output has no open licence', async () => {
      await writeExport();
      await fsa.write(
        new URL('hutt_city_council/e.json', source),
        mcertOutput('Example River Flood Model', null, 'approved_for_publication', 'UNKNOWN'),
      );
      await fsa.write(
        new URL('hutt_city_council/f.json', source),
        mcertOutput('Example River Flood Model', null, 'approved_for_publication', null),
      );
      await assert.rejects(loadPublishableOutputs(source, 'Example River Flood Model'), {
        message:
          'Outputs of modelling project "Example River Flood Model" without an open licence (CC0-1.0, CC-BY-4.0, OGL-UK-3.0): ' +
          'hutt_city_council/e (UNKNOWN), hutt_city_council/f (no licence_type)',
      });
    });

    it('should report both reasons', async () => {
      await fsa.write(
        new URL('nelson_city_council/c.json', source),
        mcertOutput('Sample River', 'Nelson City Council', 'awaiting_internal_review', 'CUSTOM'),
      );
      await assert.rejects(loadPublishableOutputs(source, 'Sample River'), {
        message:
          'Outputs of modelling project "Sample River" not approved for publication: ' +
          'nelson_city_council/c (awaiting_internal_review). ' +
          'Outputs of modelling project "Sample River" without an open licence (CC0-1.0, CC-BY-4.0, OGL-UK-3.0): ' +
          'nelson_city_council/c (CUSTOM)',
      });
    });
  });

  describe('setupFromOutputs', () => {
    it('should set up a new collection from the project', async () => {
      await writeExport();
      const setup = setupFromOutputs(
        'Example River Flood Model',
        await loadProjectOutputs(source, 'Example River Flood Model'),
      );
      assert.match(setup.collectionId, Ulid);
      assert.deepEqual(
        { ...setup, collectionId: undefined },
        {
          collectionId: undefined,
          slug: 'example-river',
          region: 'wellington',
          geographicDescription: 'Example River',
        },
      );
    });

    it('should use the given region and geographic description', () => {
      const outputs = [{ id: 'a', folder: 'example_consulting', owner: 'Example Consulting' }];
      const setup = setupFromOutputs('Te Awa Model', outputs, 'waikato', "Te Awa O'Waikato");
      assert.equal(setup.region, 'waikato');
      assert.equal(setup.geographicDescription, "Te Awa O'Waikato");
      assert.equal(setup.slug, 'te-awa-owaikato');
    });
  });

  describe('setupFromCollection', () => {
    const odrUrl = fsa.toUrl('memory://nz-flood-map/wellington/example-river/');
    const collection = {
      id: '01KCYV2Q5H9C1ZP3C8W0N8A7RM',
      'linz:slug': 'example-river',
      'linz:region': 'wellington',
      'linz:geospatial_category': 'flood-map',
      'linz:geographic_description': 'Example River',
      'flood:modelling_project_name': 'Example River Flood Model',
    };

    it('should reuse the published collection', async () => {
      await fsa.write(new URL('collection.json', odrUrl), JSON.stringify(collection));
      assert.deepEqual(await setupFromCollection(odrUrl, 'Example River Flood Model'), {
        collectionId: '01KCYV2Q5H9C1ZP3C8W0N8A7RM',
        slug: 'example-river',
        region: 'wellington',
        geographicDescription: 'Example River',
      });
    });

    it('should fail for the published collection of another project', async () => {
      await fsa.write(new URL('collection.json', odrUrl), JSON.stringify(collection));
      await assert.rejects(setupFromCollection(odrUrl, 'Example River Flood Model 2026'), {
        message:
          'Collection memory://nz-flood-map/wellington/example-river/collection.json is for modelling project ' +
          '"Example River Flood Model", not "Example River Flood Model 2026". Pass --allow-renamed-project to reuse it',
      });
    });

    it('should reuse the published collection of a renamed project', async () => {
      await fsa.write(new URL('collection.json', odrUrl), JSON.stringify(collection));
      const setup = await setupFromCollection(odrUrl, 'Example River Flood Model 2026', true);
      assert.equal(setup.collectionId, '01KCYV2Q5H9C1ZP3C8W0N8A7RM');
      assert.equal(setup.slug, 'example-river');
    });

    it('should fail for a collection of another category', async () => {
      await fsa.write(
        new URL('collection.json', odrUrl),
        JSON.stringify({ ...collection, 'linz:geospatial_category': 'urban-aerial-photos' }),
      );
      await assert.rejects(setupFromCollection(odrUrl, 'Example River Flood Model'), {
        message: 'Geospatial category at ODR URL [urban-aerial-photos] does not match new dataset category [flood-map]',
      });
    });
  });

  describe('command', () => {
    const output = fsa.toUrl('memory://tmp/flood-map-setup/');
    const baseArgs: CommandArguments<typeof commandFloodMapSetup> = {
      config: undefined,
      verbose: false,
      source,
      project: 'Example River Flood Model',
      region: undefined,
      geographicDescription: undefined,
      odrUrl: undefined,
      allowRenamedProject: false,
      targetBucketName: 'nz-flood-map',
      output,
    };
    const published = {
      id: '01KCYV2Q5H9C1ZP3C8W0N8A7RM',
      'linz:slug': 'example-river',
      'linz:region': 'wellington',
      'linz:geospatial_category': 'flood-map',
      'flood:modelling_project_name': 'Example River Flood Model',
    };
    const publishedUrl = fsa.toUrl('s3://nz-flood-map/wellington/example-river/collection.json');

    it('should write the setup files', async () => {
      await writeExport();
      await commandFloodMapSetup.handler(baseArgs);

      const read = async (name: string): Promise<string> => (await fsa.read(new URL(name, output))).toString();
      assert.match(await read('collection-id'), Ulid);
      assert.equal(await read('linz-slug'), 'example-river');
      assert.equal(await read('region'), 'wellington');
      assert.equal(await read('geographic-description'), 'Example River');
    });

    it('should fail if a collection is published at the generated path', async () => {
      await writeExport();
      await fsa.write(publishedUrl, JSON.stringify(published));
      await assert.rejects(commandFloodMapSetup.handler({ ...baseArgs, targetBucketName: 's3://nz-flood-map/' }), {
        message:
          'An existing collection was found at s3://nz-flood-map/wellington/example-river/collection.json. ' +
          'To overwrite or update the existing collection, supply its ODR URL using odr_url.',
      });
      assert.equal(await fsa.exists(new URL('collection-id', output)), false);
    });

    it('should reuse the published collection from its ODR URL', async () => {
      await writeExport();
      await fsa.write(publishedUrl, JSON.stringify(published));
      await commandFloodMapSetup.handler({ ...baseArgs, odrUrl: publishedUrl });
      assert.equal((await fsa.read(new URL('collection-id', output))).toString(), published.id);
    });

    it('should only reuse the published collection of another project if allowed', async () => {
      await writeExport();
      const odrProject = { ...published, 'flood:modelling_project_name': 'Example River 2020' };
      await fsa.write(publishedUrl, JSON.stringify(odrProject));
      const args = { ...baseArgs, odrUrl: publishedUrl };
      await assert.rejects(commandFloodMapSetup.handler(args), /is for modelling project "Example River 2020"/);
      assert.equal(await fsa.exists(new URL('collection-id', output)), false);

      await commandFloodMapSetup.handler({ ...args, allowRenamedProject: true });
      assert.equal((await fsa.read(new URL('collection-id', output))).toString(), published.id);
    });

    it('should fail for outputs without an open licence', async () => {
      await fsa.write(
        new URL('wellington_water/a.json', source),
        mcertOutput(
          'Example River Flood Model',
          'Hutt City Council',
          'approved_for_publication',
          'CLIENT_CONFIDENTIAL',
        ),
      );
      await assert.rejects(commandFloodMapSetup.handler(baseArgs), /without an open licence/);
      assert.equal(await fsa.exists(new URL('linz-slug', output)), false);
    });

    it('should fail for outputs not approved for publication, also for a published collection', async () => {
      await fsa.write(
        new URL('wellington_water/a.json', source),
        mcertOutput('Example River Flood Model', 'Hutt City Council', 'awaiting_council_review'),
      );
      const odrUrl = fsa.toUrl('memory://nz-flood-map/wellington/example-river/');
      await assert.rejects(commandFloodMapSetup.handler({ ...baseArgs, odrUrl }), /not approved for publication/);
      assert.equal(await fsa.exists(new URL('linz-slug', output)), false);
    });
  });
});
