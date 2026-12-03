import { fsa, FsMemory } from '@chunkd/fs';
import assert from 'node:assert';
import { afterEach, before, describe, it } from 'node:test';
import type { StacCollection } from 'stac-ts';

import type { GeospatialDataCategory, StacCollectionLinz } from '../../../utils/metadata.ts';
import type { Category } from '../../basemaps-github/make.cog.github.ts';
import type { BasemapsIndividual } from '../stac.github.import.ts';
import { getBasemapsCategory, getBasemapsIndividual, isInAerialMap } from '../stac.github.import.ts';

/** Completed, non-event urban aerial photos captured in 2025 */
const Collection: StacCollection & StacCollectionLinz = {
  type: 'Collection',
  stac_version: '1.0.0',
  id: 'any-id',
  description: 'any-description',
  license: 'CC-BY-4.0',
  links: [],
  extent: {
    spatial: { bbox: [[175.49, -36.8, 175.51, -36.79]] },
    temporal: { interval: [['2025-01-10T11:00:00Z', '2025-02-20T11:00:00Z']] },
  },
  'linz:lifecycle': 'completed',
  'linz:geospatial_category': 'urban-aerial-photos',
  'linz:region': 'manawatu-whanganui',
  'linz:slug': 'palmerston-north_2024_0.3m',
  'linz:security_classification': 'unclassified',
};

describe('getBasemapsCategory', () => {
  const Cases: { category: GeospatialDataCategory; event?: string; gsd?: number; expected: Category | undefined }[] = [
    { category: 'rural-aerial-photos', expected: 'Rural Aerial Photos' },
    { category: 'urban-aerial-photos', expected: 'Urban Aerial Photos' },
    { category: 'scanned-aerial-photos', expected: 'Scanned Aerial Imagery' },
    { category: 'satellite-imagery', expected: 'Satellite Imagery' },
    { category: 'dem', expected: 'Elevation' },
    { category: 'dsm', expected: 'Elevation' },
    { category: 'near-infrared-aerial-photos', expected: undefined },
    { category: 'urban-aerial-photos', event: 'Storm', expected: 'Event' },
    { category: 'dem', event: 'Storm', expected: 'Elevation' },
    { category: 'ancillary-aerial-photos', gsd: 0.1, expected: 'Urban Aerial Photos' },
    { category: 'ancillary-aerial-photos', gsd: 0.15, expected: 'Rural Aerial Photos' },
    { category: 'ancillary-aerial-photos', expected: 'Rural Aerial Photos' },
    { category: 'ancillary-aerial-photos', gsd: 0.1, event: 'Storm', expected: 'Event' },
  ];
  for (const { category, event, gsd, expected } of Cases) {
    const name = `${category}${event ? ' with an event name' : ''}${gsd == null ? '' : ` and GSD ${gsd}`}`;
    it(`should map ${name} to ${expected ?? 'no category'}`, () => {
      const collection = { ...Collection, 'linz:geospatial_category': category, 'linz:event_name': event, gsd };
      assert.strictEqual(getBasemapsCategory(collection), expected);
    });
  }
});

describe('getBasemapsIndividual', () => {
  const Now = new Date('2026-12-01T00:00:00Z');
  function captureEnd(end: string | null): Pick<StacCollection, 'extent'> {
    return { extent: { ...Collection.extent, temporal: { interval: [['2020-01-01T00:00:00Z', end]] } } };
  }

  const Cases: {
    name: string;
    collection: Partial<StacCollection & StacCollectionLinz>;
    inAerialMap?: boolean;
    expected: BasemapsIndividual;
  }[] = [
    { name: 'completed recent urban aerial photos', collection: {}, expected: 'combined' },
    {
      name: 'completed recent rural aerial photos',
      collection: { 'linz:geospatial_category': 'rural-aerial-photos' },
      expected: 'combined',
    },
    {
      name: 'satellite imagery',
      collection: { 'linz:geospatial_category': 'satellite-imagery' },
      expected: 'individual',
    },
    {
      name: 'ancillary aerial photos',
      collection: { 'linz:geospatial_category': 'ancillary-aerial-photos' },
      expected: 'individual',
    },
    { name: 'an ongoing collection', collection: { 'linz:lifecycle': 'ongoing' }, expected: 'individual' },
    { name: 'event imagery', collection: { 'linz:event_name': 'Storm' }, expected: 'individual' },
    {
      name: 'an ongoing event layer already in the aerial map',
      collection: { 'linz:lifecycle': 'ongoing', 'linz:event_name': 'Storm' },
      inAerialMap: true,
      expected: 'combined',
    },
    {
      name: 'a capture end 2 calendar years before the import year',
      collection: captureEnd('2024-12-30T11:00:00Z'),
      expected: 'combined',
    },
    {
      name: 'a capture end 3 calendar years before the import year',
      collection: captureEnd('2023-12-30T11:00:00Z'),
      expected: 'individual',
    },
    { name: 'no capture end', collection: captureEnd(null), expected: 'individual' },
  ];
  for (const { name, collection, inAerialMap, expected } of Cases) {
    it(`should return ${expected} for ${name}`, () => {
      assert.strictEqual(getBasemapsIndividual({ ...Collection, ...collection }, inAerialMap ?? false, Now), expected);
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

  const Cases: { name: string; layers?: { name: string }[]; expected: boolean }[] = [
    {
      name: 'a layer named after the standardized linz:slug',
      layers: [{ name: 'palmerston-north-2024-0.3m' }],
      expected: true,
    },
    { name: 'no matching layer', layers: [{ name: 'other-2024-0.1m' }], expected: false },
    { name: 'an unreadable aerial map', expected: false },
  ];
  for (const { name, layers, expected } of Cases) {
    it(`should return ${expected} for ${name}`, async () => {
      if (layers) await fsa.write(aerialMap, JSON.stringify({ layers }));
      assert.strictEqual(await isInAerialMap(Collection, aerialMap), expected);
    });
  }
});
