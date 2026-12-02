import { fsa, FsMemory } from '@chunkd/fs';
import assert from 'node:assert';
import { afterEach, before, describe, it } from 'node:test';
import type { StacCollection } from 'stac-ts';

import type { Category } from '../../commands/basemaps-github/make.cog.github.ts';
import { SampleCollection } from '../../commands/stac-collection-output/__test__/stac.collection.output.data.ts';
import type { BasemapsIndividual } from '../basemaps.import.ts';
import { getBasemapsCategory, getBasemapsIndividual, isInAerialMap } from '../basemaps.import.ts';
import type { GeospatialDataCategory, StacCollectionLinz } from '../metadata.ts';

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

describe('isInAerialMap', () => {
  const mem = new FsMemory();
  const aerialMap = fsa.toUrl('memory:///config/tileset/aerial.json');

  before(() => {
    fsa.register('memory:///', mem);
  });
  afterEach(() => {
    mem.files.clear();
  });

  it('should match the layer named after the standardized linz:slug', async () => {
    await fsa.write(aerialMap, JSON.stringify({ layers: [{ name: 'other-2024-0.1m' }] }));
    assert.strictEqual(await isInAerialMap(SampleCollection, aerialMap), false);

    await fsa.write(aerialMap, JSON.stringify({ layers: [{ name: 'palmerston-north-2024-0.3m' }] }));
    assert.strictEqual(await isInAerialMap(SampleCollection, aerialMap), true);
  });
  it('should treat an unreadable aerial map as not containing the layer', async () => {
    assert.strictEqual(await isInAerialMap(SampleCollection, aerialMap), false);
  });
});
