import { fsa, FsMemory } from '@chunkd/fs';
import assert from 'node:assert';
import { afterEach, before, beforeEach, describe, it } from 'node:test';
import type { StacCollection, StacLink } from 'stac-ts';

import type { GeospatialDataCategory, StacCollectionLinz } from '../../../utils/metadata.ts';
import type { Category } from '../../basemaps-github/make.cog.github.ts';
import type { BasemapsIndividual } from '../stac.collection.output.ts';
import {
  commandStacCollectionOutput,
  getBasemapsCategory,
  getBasemapsIndividual,
  getScale,
} from '../stac.collection.output.ts';
import { SampleCollection } from './stac.collection.output.data.ts';

describe('getBasemapsCategory', () => {
  const NoEvent = { ...SampleCollection, 'linz:event_name': undefined };
  const Mapping: [GeospatialDataCategory, Category | undefined][] = [
    ['rural-aerial-photos', 'Rural Aerial Photos'],
    ['urban-aerial-photos', 'Urban Aerial Photos'],
    ['scanned-aerial-photos', 'Scanned Aerial Imagery'],
    ['satellite-imagery', 'Satellite Imagery'],
    ['dem', 'Elevation'],
    ['dsm', 'Elevation'],
    ['near-infrared-aerial-photos', undefined],
    ['dem-hillshade', undefined],
  ];
  for (const [category, expected] of Mapping) {
    it(`should map ${category} to ${expected ?? 'no category'}`, () => {
      assert.strictEqual(getBasemapsCategory({ ...NoEvent, 'linz:geospatial_category': category }), expected);
    });
  }
  const WithEvent: [GeospatialDataCategory, Category][] = [
    ['urban-aerial-photos', 'Event'],
    ['ancillary-aerial-photos', 'Event'],
    ['dem', 'Elevation'],
    ['dsm', 'Elevation'],
  ];
  for (const [category, expected] of WithEvent) {
    it(`should map ${category} with an event name to ${expected}`, () => {
      const collection = { ...SampleCollection, 'linz:geospatial_category': category };
      assert.strictEqual(getBasemapsCategory(collection), expected);
    });
  }
  const AncillaryGsd: [number | undefined, Category][] = [
    [0.05, 'Urban Aerial Photos'],
    [0.1, 'Urban Aerial Photos'],
    [0.15, 'Rural Aerial Photos'],
    [undefined, 'Rural Aerial Photos'],
  ];
  for (const [gsd, expected] of AncillaryGsd) {
    it(`should map ancillary aerial photos with GSD ${gsd} to ${expected}`, () => {
      const collection = { ...NoEvent, 'linz:geospatial_category': 'ancillary-aerial-photos', gsd } as const;
      assert.strictEqual(getBasemapsCategory(collection), expected);
    });
  }
});

describe('getBasemapsIndividual', () => {
  const Now = new Date('2026-12-01T00:00:00Z');
  const Recent: StacCollection & StacCollectionLinz = {
    ...SampleCollection,
    'linz:lifecycle': 'completed',
    'linz:event_name': undefined,
    extent: { ...SampleCollection.extent, temporal: { interval: [['2025-01-10T11:00:00Z', '2025-02-20T11:00:00Z']] } },
  };

  const ByCategory: [GeospatialDataCategory, BasemapsIndividual][] = [
    ['urban-aerial-photos', 'combined'],
    ['rural-aerial-photos', 'combined'],
    ['satellite-imagery', 'individual'],
    ['scanned-aerial-photos', 'individual'],
    ['ancillary-aerial-photos', 'individual'],
    ['dem', 'individual'],
  ];
  for (const [category, expected] of ByCategory) {
    it(`should return ${expected} for completed recent ${category}`, () => {
      const collection = { ...Recent, 'linz:geospatial_category': category };
      assert.strictEqual(getBasemapsIndividual(collection, false, Now), expected);
    });
  }
  for (const lifecycle of ['ongoing', 'preview']) {
    it(`should return individual for ${lifecycle} collections`, () => {
      assert.strictEqual(getBasemapsIndividual({ ...Recent, 'linz:lifecycle': lifecycle }, false, Now), 'individual');
    });
  }
  it('should return individual for event imagery', () => {
    assert.strictEqual(getBasemapsIndividual({ ...Recent, 'linz:event_name': 'Storm' }, false, Now), 'individual');
  });
  it('should return combined for a preview event layer already in the aerial map', () => {
    assert.strictEqual(getBasemapsIndividual(SampleCollection, true, Now), 'combined');
  });
  const ByCaptureEnd: [string | null, BasemapsIndividual][] = [
    ['2024-12-31T11:00:00Z', 'combined'],
    ['2023-12-31T10:59:59Z', 'individual'],
    [null, 'individual'],
  ];
  for (const [end, expected] of ByCaptureEnd) {
    it(`should return ${expected} for capture end ${end} with import year ${Now.getUTCFullYear()}`, () => {
      const extent: StacCollection['extent'] = {
        ...Recent.extent,
        temporal: { interval: [['2020-01-01T00:00:00Z', end]] },
      };
      assert.strictEqual(getBasemapsIndividual({ ...Recent, extent }, false, Now), expected);
    });
  }
});

describe('getScale', () => {
  const collectionLocation = fsa.toUrl('memory:///collection.json');
  const NoItemLink = 'No valid item link href found in collection at memory:///collection.json.';
  const Cases: { name: string; links: StacLink[]; error: string }[] = [
    { name: 'item link href is an empty string', links: [{ rel: 'item', href: '' }], error: NoItemLink },
    { name: 'there is no item link', links: [], error: NoItemLink },
    {
      name: 'item link href does not contain a scale',
      links: [{ rel: 'item', href: 'item-without-scale.json' }],
      error: 'Failed to get scale from collection memory:///collection.json itemLink item-without-scale.json.',
    },
  ];

  for (const { name, links, error } of Cases) {
    it(`should throw if ${name}`, () => {
      assert.throws(() => getScale({ ...SampleCollection, links }, collectionLocation), Error(error));
    });
  }
});

describe('stac-collection-output', () => {
  const mem = new FsMemory();
  const collectionLocation = fsa.toUrl('memory:///collection.json');
  const outputLocation = fsa.toUrl('memory:///tmp/stac-collection-output/');
  const aerialLocation = fsa.toUrl('memory:///config/tileset/aerial.json');

  before(() => {
    fsa.register('memory:///', mem); // use 3 slashes to ensure URL is correct (otherwise filename is used as the host)
  });

  beforeEach(async () => {
    await fsa.write(collectionLocation, JSON.stringify(SampleCollection));
  });

  afterEach(() => {
    mem.files.clear();
  });

  const BaseArgs = {
    config: undefined,
    verbose: false,
    odrUrl: collectionLocation,
    output: outputLocation,
    basemapsAerial: undefined,
  };

  async function readOutput(name: string): Promise<string> {
    return (await fsa.read(new URL(name, outputLocation))).toString();
  }

  for (const odrUrl of [collectionLocation, fsa.toUrl('memory:///')]) {
    it(`should retrieve output from collection with --odr-url=${odrUrl.href}`, async () => {
      await commandStacCollectionOutput.handler({ ...BaseArgs, odrUrl });

      const files = await fsa.toArray(fsa.list(outputLocation));
      files.sort((a, b) => a.href.localeCompare(b.href));
      assert.deepStrictEqual(
        files,
        ['basemaps_category', 'basemaps_individual', 'scale'].map((name) => new URL(name, outputLocation)),
      );
      assert.strictEqual(await readOutput('scale'), '1000');
      assert.strictEqual(await readOutput('basemaps_category'), 'Event');
      assert.strictEqual(await readOutput('basemaps_individual'), 'individual');
    });
  }
  it('should combine a collection with a layer in the aerial map', async () => {
    await fsa.write(aerialLocation, JSON.stringify({ layers: [{ name: 'other-2024-0.1m' }] }));
    await commandStacCollectionOutput.handler({ ...BaseArgs, basemapsAerial: aerialLocation });
    assert.strictEqual(await readOutput('basemaps_individual'), 'individual');

    await fsa.write(aerialLocation, JSON.stringify({ layers: [{ name: 'palmerston-north-2024-0.3m' }] }));
    await commandStacCollectionOutput.handler({ ...BaseArgs, basemapsAerial: aerialLocation });
    assert.strictEqual(await readOutput('basemaps_individual'), 'combined');
  });
  it('should treat an unreadable aerial map as not containing the layer', async () => {
    await commandStacCollectionOutput.handler({ ...BaseArgs, basemapsAerial: aerialLocation });
    assert.strictEqual(await readOutput('basemaps_individual'), 'individual');
  });
  it('should write an empty basemaps_category if the collection has none', async () => {
    await fsa.write(
      collectionLocation,
      JSON.stringify({ ...SampleCollection, 'linz:geospatial_category': 'near-infrared-aerial-photos' }),
    );
    await commandStacCollectionOutput.handler(BaseArgs);
    assert.strictEqual(await readOutput('basemaps_category'), '');
  });
});
