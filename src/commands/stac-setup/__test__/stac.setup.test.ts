import { fsa, FsMemory } from '@chunkd/fs';
import assert from 'node:assert';
import { afterEach, before, beforeEach, describe, it } from 'node:test';

import { RgbaNztm2000Tiff } from '../../../__test__/tiff.util.ts';
import { logger } from '../../../log.ts';
import type { GeospatialDataCategory } from '../../../utils/metadata.ts';
import { MeterAsString } from '../../common.ts';
import { formatBucketName, generatePath } from '../../generate-path/path.generate.ts';
import type { SlugMetadata } from '../stac.setup.ts';
import { commandStacSetup, formatDate, slugFromMetadata } from '../stac.setup.ts';
import {
  HawkesBayResupplyCollection,
  PointCloudCollection,
  RgbnirCollection,
  SampleCollection,
} from './stac.setup.data.ts';

describe('stac-setup', () => {
  const mem = new FsMemory();
  const collectionLocation = fsa.toUrl('memory:///collection.json');

  before(() => {
    fsa.register('memory:///', mem); // use 3 slashes to ensure URL is correct (otherwise filename is used as the host)
  });

  beforeEach(async () => {
    await fsa.write(collectionLocation, JSON.stringify(SampleCollection));
    // add an item so stac-setup can read the first item of a collection
    const item = { assets: { visual: { href: './BA34_1000_3040.tiff' } } };
    await fsa.write(fsa.toUrl('memory:///BA34_1000_3040.json'), JSON.stringify(item));
    await fsa.write(fsa.toUrl('memory:///BA34_1000_3040.tiff'), RgbaNztm2000Tiff);
  });

  afterEach(() => {
    mem.files.clear();
  });

  const BaseArgs = {
    verbose: false,
    startDate: undefined,
    endDate: undefined,
    endYear: undefined,
    startYear: undefined,
    config: undefined,
    surveyId: undefined,
    odrUrl: undefined,
    output: fsa.toUrl('memory:///tmp/stac-setup/'),
    gsd: '1',
    dataType: 'uint8',
    region: 'gisborne',
    geographicDescription: 'Wairoa',
    geospatialCategory: 'dem',
    targetBucketName: formatBucketName('test-bucket'),
    targetEpsg: 2193,
  };

  it('should retrieve setup from collection', async () => {
    const baseArgs = {
      ...BaseArgs,
      odrUrl: collectionLocation,
      startYear: '2013',
      endYear: '2014',
      gsd: '0.3',
      region: 'gisborne',
      geographicDescription: 'Wairoa',
      geospatialCategory: SampleCollection['linz:geospatial_category'],
    } as const;
    await commandStacSetup.handler(baseArgs);

    const files = await fsa.toArray(fsa.list(fsa.toUrl('memory:///tmp/stac-setup/')));
    files.sort((a, b) => a.href.localeCompare(b.href));
    assert.deepStrictEqual(files, [
      fsa.toUrl('memory:///tmp/stac-setup/collection-id'),
      fsa.toUrl('memory:///tmp/stac-setup/linz-slug'),
    ]);
    const slug = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/linz-slug'));
    assert.strictEqual(slug.toString(), 'palmerston-north_2024_0.3m');
    const collectionId = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/collection-id'));
    assert.strictEqual(collectionId.toString(), '01HGF4RAQSM53Z26Y7C27T1GMB');
  });

  it('should retrieve setup from args', async (t) => {
    // Avoid checking real S3 during unit tests
    t.mock.method(fsa, 'exists', () => Promise.resolve(false));
    const baseArgs = {
      ...BaseArgs,
      odrUrl: undefined,
      startYear: '2013',
      endYear: '2014',
      gsd: '1',
      region: 'gisborne',
      geographicDescription: 'Wairoa',
      geospatialCategory: 'dem',
    } as const;
    await commandStacSetup.handler(baseArgs);

    const files = await fsa.toArray(fsa.list(fsa.toUrl('memory:///tmp/stac-setup/')));
    files.sort((a, b) => a.href.localeCompare(b.href));
    assert.deepStrictEqual(files, [
      fsa.toUrl('memory:///tmp/stac-setup/collection-id'),
      fsa.toUrl('memory:///tmp/stac-setup/linz-slug'),
    ]);
    const slug = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/linz-slug'));
    assert.strictEqual(slug.toString(), 'wairoa_2013-2014');
    const collectionId = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/collection-id'));
    assert.notStrictEqual(collectionId.toString(), '01HGF4RAQSM53Z26Y7C27T1GMB');
  });

  it('should not include the date in the slug', async (t) => {
    // Simulate no existing collection at the generated ODR path
    t.mock.method(fsa, 'exists', () => Promise.resolve(false));

    const baseArgs = {
      ...BaseArgs,
      odrUrl: undefined,
      startYear: '',
      endYear: '',
      gsd: '10',
      region: 'new-zealand',
      geographicDescription: '',
      geospatialCategory: 'dem',
    } as const;

    await commandStacSetup.handler(baseArgs);

    const files = await fsa.toArray(fsa.list(fsa.toUrl('memory:///tmp/stac-setup/')));
    files.sort((a, b) => a.href.localeCompare(b.href));
    assert.deepStrictEqual(files, [
      fsa.toUrl('memory:///tmp/stac-setup/collection-id'),
      fsa.toUrl('memory:///tmp/stac-setup/linz-slug'),
    ]);
    const slug = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/linz-slug'));
    assert.strictEqual(slug.toString(), 'new-zealand');
  });

  it('should throw an error when collection.json already exists', async (t) => {
    // Simulate existing collection at the generated ODR path
    t.mock.method(fsa, 'exists', () => Promise.resolve(true));

    const baseArgs = {
      ...BaseArgs,
      startYear: '1982',
      endYear: '1983',
      gsd: '0.375',
      region: 'chatham-islands',
      surveyId: 'SN8066',
      geographicDescription: 'Chatham Islands',
      geospatialCategory: 'scanned-aerial-photos',
    } as const;

    await assert.rejects(commandStacSetup.handler(baseArgs), {
      message: `An existing collection was found at s3://test-bucket/chatham-islands/chatham-islands_sn8066_1982-1983_0.375m/rgb/${baseArgs.targetEpsg}/collection.json. To overwrite or update the existing collection, supply its ODR URL using odr_url.`,
    });
  });

  it('should throw an error with the coastal ancillary path when collection.json already exists', async (t) => {
    // Simulate existing collection at the generated ODR path
    t.mock.method(fsa, 'exists', () => Promise.resolve(true));

    const baseArgs = {
      ...BaseArgs,
      startYear: '2023',
      endYear: '2023',
      gsd: '0.3',
      region: 'auckland',
      geographicDescription: 'Auckland',
      geospatialCategory: 'ancillary-aerial-photos',
      targetBucketName: 'nz-coastal',
    } as const;

    await assert.rejects(commandStacSetup.handler(baseArgs), {
      message: `An existing collection was found at s3://nz-coastal/auckland/auckland_2023/rgb_0.3m/${baseArgs.targetEpsg}/collection.json. To overwrite or update the existing collection, supply its ODR URL using odr_url.`,
    });
  });

  it('should generate a slug with a survey id', async (t) => {
    // Simulate no existing collection at the generated ODR path
    t.mock.method(fsa, 'exists', () => Promise.resolve(false));

    const baseArgs = {
      ...BaseArgs,
      startYear: '1982',
      endYear: '1983',
      gsd: '0.375',
      region: 'chatham-islands',
      surveyId: 'SN8066',
      geographicDescription: 'Chatham Islands',
      geospatialCategory: 'scanned-aerial-photos',
    } as const;
    await commandStacSetup.handler(baseArgs);

    const slug = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/linz-slug'));
    assert.equal(String(slug), 'chatham-islands_sn8066_1982-1983_0.375m');
  });
  it('should generate a new collection id for a point cloud at its pc path', async (t) => {
    const exists = t.mock.method(fsa, 'exists', () => Promise.resolve(false));

    await commandStacSetup.handler({
      ...BaseArgs,
      startYear: '2023',
      endYear: '2024',
      gsd: '',
      dataType: '',
      geospatialCategory: 'point-cloud',
      targetBucketName: 'nz-elevation',
    });

    assert.equal(
      String(exists.mock.calls[0]?.arguments[0]),
      's3://nz-elevation/gisborne/wairoa_2023-2024/pc/2193/collection.json',
    );
    const slug = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/linz-slug'));
    assert.equal(String(slug), 'wairoa_2023-2024');
    const collectionId = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/collection-id'));
    assert.match(String(collectionId), /^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('should error if startDate and startYear are both supplied', async () => {
    const baseArgs = {
      ...BaseArgs,
      startYear: '1982',
      startDate: '1982-01-01',
    } as const;
    const ret = await commandStacSetup.handler(baseArgs).catch((e) => String(e));
    assert.equal(ret, 'Error: --start-date and --start-year are mutually exclusive');
  });

  it('should error if endDate and endYear are both supplied', async () => {
    const baseArgs = {
      ...BaseArgs,
      endYear: '1982',
      endDate: '1982-01-01',
    } as const;
    const ret = await commandStacSetup.handler(baseArgs).catch((e) => String(e));
    assert.equal(ret, 'Error: --end-date and --end-year are mutually exclusive');
  });

  it('should fail when GSD does not match collection', async () => {
    await assert.rejects(
      commandStacSetup.handler({
        ...BaseArgs,
        odrUrl: collectionLocation,
        geospatialCategory: SampleCollection['linz:geospatial_category'],
        gsd: '1', // different to collection which is 0.3
      }),
      { message: 'GSD at ODR URL [0.3] does not match new TIFF GSD [1]' },
    );
  });

  it('should pass when data type matches collection', async () => {
    await commandStacSetup.handler({
      ...BaseArgs,
      odrUrl: collectionLocation,
      geospatialCategory: SampleCollection['linz:geospatial_category'],
      gsd: '0.3',
      dataType: 'uint8',
    });

    const collectionId = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/collection-id'));
    assert.strictEqual(collectionId.toString(), '01HGF4RAQSM53Z26Y7C27T1GMB');
  });

  it('should warn and allow uint16 resupply for RGB collections with uint8 ODR data', async (t) => {
    await fsa.write(collectionLocation, JSON.stringify(HawkesBayResupplyCollection));

    const warnStub = t.mock.method(logger, 'warn');

    await commandStacSetup.handler({
      ...BaseArgs,
      odrUrl: collectionLocation,
      geospatialCategory: HawkesBayResupplyCollection['linz:geospatial_category'],
      gsd: '0.3',
      dataType: 'uint16',
    });

    assert.equal(warnStub.mock.callCount(), 1);
    const opts = warnStub.mock.calls[0]?.arguments[0] as Record<string, string>;
    assert.equal(opts['sourceDataType'], 'uint16');
    assert.equal(opts['geospatialCategory'], 'urban-aerial-photos');
    assert.equal(
      opts['reason'],
      'RGB imagery is standardised to 8-bit WebP, so a uint16 resupply of a uint8 ODR collection is allowed',
    );

    const files = await fsa.toArray(fsa.list(fsa.toUrl('memory:///tmp/stac-setup/')));
    files.sort((a, b) => a.href.localeCompare(b.href));
    assert.deepStrictEqual(files, [
      fsa.toUrl('memory:///tmp/stac-setup/collection-id'),
      fsa.toUrl('memory:///tmp/stac-setup/linz-slug'),
    ]);

    const collectionId = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/collection-id'));
    assert.strictEqual(collectionId.toString(), HawkesBayResupplyCollection.id);

    const slug = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/linz-slug'));
    assert.strictEqual(slug.toString(), HawkesBayResupplyCollection['linz:slug']);
  });

  it('should keep the collection id of a point cloud ODR dataset without TIFF checks', async () => {
    await fsa.write(collectionLocation, JSON.stringify(PointCloudCollection));

    await commandStacSetup.handler({
      ...BaseArgs,
      odrUrl: collectionLocation,
      geospatialCategory: PointCloudCollection['linz:geospatial_category'],
      gsd: '',
      dataType: '',
    });

    const collectionId = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/collection-id'));
    assert.strictEqual(String(collectionId), PointCloudCollection.id);
    const slug = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/linz-slug'));
    assert.strictEqual(String(slug), PointCloudCollection['linz:slug']);
  });

  it('should reject an ODR collection with a different geospatial category', async () => {
    await fsa.write(collectionLocation, JSON.stringify(PointCloudCollection));

    await assert.rejects(
      commandStacSetup.handler({ ...BaseArgs, odrUrl: collectionLocation, geospatialCategory: 'dem' }),
      { message: 'Geospatial category at ODR URL [point-cloud] does not match new dataset category [dem]' },
    );
  });

  it('should reject 16-bit resupply of 8-bit RGBNIR ODR dataset', async () => {
    await fsa.write(collectionLocation, JSON.stringify(RgbnirCollection));

    await assert.rejects(
      commandStacSetup.handler({
        ...BaseArgs,
        odrUrl: collectionLocation,
        geospatialCategory: RgbnirCollection['linz:geospatial_category'],
        gsd: '0.3',
        dataType: 'uint16',
      }),
      { message: 'Data type at ODR URL [uint8] does not match new TIFF data type [uint16]' },
    );
  });

  it('should reject 8-bit resupply of 16-bit RGBNIR ODR dataset', async () => {
    const rgbnirUint16 = { ...RgbnirCollection, data_type: 'uint16' };
    await fsa.write(collectionLocation, JSON.stringify(rgbnirUint16));

    await assert.rejects(
      commandStacSetup.handler({
        ...BaseArgs,
        odrUrl: collectionLocation,
        geospatialCategory: RgbnirCollection['linz:geospatial_category'],
        gsd: '0.3',
        dataType: 'uint8',
      }),
      { message: 'Data type at ODR URL [uint16] does not match new TIFF data type [uint8]' },
    );
  });

  it('should pass when uint16 data type matches uint16 collection', async () => {
    const rgbnirUint16 = { ...RgbnirCollection, data_type: 'uint16' };
    await fsa.write(collectionLocation, JSON.stringify(rgbnirUint16));

    await commandStacSetup.handler({
      ...BaseArgs,
      odrUrl: collectionLocation,
      geospatialCategory: RgbnirCollection['linz:geospatial_category'],
      gsd: '0.3',
      dataType: 'uint16',
    });

    const collectionId = await fsa.read(fsa.toUrl('memory:///tmp/stac-setup/collection-id'));
    assert.strictEqual(collectionId.toString(), rgbnirUint16.id);
  });

  it('should reject 8-bit resupply of 16-bit RGB ODR dataset', async () => {
    await fsa.write(collectionLocation, JSON.stringify({ ...SampleCollection, data_type: 'uint16' }));

    await assert.rejects(
      commandStacSetup.handler({
        ...BaseArgs,
        odrUrl: collectionLocation,
        geospatialCategory: SampleCollection['linz:geospatial_category'],
        gsd: '0.3',
        dataType: 'uint8',
      }),
      { message: 'Data type at ODR URL [uint16] does not match new TIFF data type [uint8]' },
    );
  });
});

describe('slugFromMetadata', () => {
  it('Should match - urban with geographic description', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'urban-aerial-photos',
      geographicDescription: 'Napier',
      region: 'hawkes-bay',
      date: '2017-2018',
      gsd: '0.05',
    };
    assert.equal(slugFromMetadata(metadata), 'napier_2017-2018_0.05m');
  });

  it('Should match - rural with geographic description', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'rural-aerial-photos',
      geographicDescription: 'North Island Weather Event',
      region: 'hawkes-bay',
      date: '2023',
      gsd: '0.25',
    };
    assert.equal(slugFromMetadata(metadata), 'north-island-weather-event_2023_0.25m');
  });
  it('Should match - region as no optional metadata', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'urban-aerial-photos',
      geographicDescription: undefined,
      region: 'auckland',
      date: '2023',
      gsd: '0.3',
    };
    assert.equal(slugFromMetadata(metadata), 'auckland_2023_0.3m');
  });

  it('Should match - dem (no optional metadata)', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'dem',
      geographicDescription: undefined,
      region: 'auckland',
      date: '2023',
      gsd: '10',
    };
    assert.equal(slugFromMetadata(metadata), 'auckland_2023');
  });
  it('Should match - point cloud (no optional metadata)', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'point-cloud',
      geographicDescription: undefined,
      region: 'auckland',
      date: '2023',
      gsd: '',
    };
    assert.equal(slugFromMetadata(metadata), 'auckland_2023');
  });
  it('Should match - dsm (no optional metadata)', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'dsm',
      geographicDescription: undefined,
      region: 'auckland',
      date: '2023',
      gsd: '10',
    };
    assert.equal(slugFromMetadata(metadata), 'auckland_2023');
  });
  it('Should match - ancillary aerial photos with gsd (not coastal)', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'ancillary-aerial-photos',
      geographicDescription: undefined,
      region: 'auckland',
      date: '2023',
      gsd: '0.3',
      targetBucketName: 'nz-imagery',
    };
    assert.equal(slugFromMetadata(metadata), 'auckland_2023_0.3m');
  });
  it('Should match - coastal ancillary aerial photos without gsd', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'ancillary-aerial-photos',
      geographicDescription: undefined,
      region: 'auckland',
      date: '2023',
      gsd: '0.3',
      targetBucketName: 'nz-coastal',
    };
    assert.equal(slugFromMetadata(metadata), 'auckland_2023');
  });
  it('Should match - coastal ancillary near infrared aerial photos without gsd', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'ancillary-near-infrared-aerial-photos',
      geographicDescription: undefined,
      region: 'auckland',
      date: '2023',
      gsd: '0.3',
      targetBucketName: 'nz-coastal',
    };
    assert.equal(slugFromMetadata(metadata), 'auckland_2023');
  });
  it('Should error as historic imagery needs a surveyId', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'scanned-aerial-photos',
      geographicDescription: undefined,
      region: 'wellington',
      date: '1963',
      gsd: '1',
    };
    assert.throws(() => {
      slugFromMetadata(metadata);
    }, Error('Historical imagery needs a surveyId'));
  });

  it('Should error as is not a matching geospatial category.', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'not-a-valid-category' as unknown as GeospatialDataCategory,
      geographicDescription: undefined,
      region: 'wellington',
      date: '1963',
      gsd: '1',
    };
    assert.throws(() => {
      slugFromMetadata(metadata);
    }, Error("Slug can't be generated from collection as no matching category: not-a-valid-category."));
  });

  it('Should not include the date in the slug', () => {
    const metadata: SlugMetadata = {
      geospatialCategory: 'dem',
      geographicDescription: 'new-zealand',
      region: 'new-zealand',
      date: '',
      gsd: '10',
    };
    assert.equal(slugFromMetadata(metadata), 'new-zealand');
  });

  it('should support geographicDescription with historical imagery', () => {
    assert.equal(
      slugFromMetadata({
        geospatialCategory: 'scanned-aerial-photos',
        surveyId: 'SN8066',
        region: 'auckland',
        geographicDescription: 'West-Coast',
        gsd: '0.35',
        date: '1982',
      }),
      'west-coast_sn8066_1982_0.35m',
    );
  });
});

describe('coastal path co-location', () => {
  const pathFor = (geospatialCategory: GeospatialDataCategory, gsd: string): string => {
    const base = { region: 'auckland', geographicDescription: 'Mangawhai to Snells', date: '2025', gsd };
    const slug = slugFromMetadata({ ...base, geospatialCategory, targetBucketName: 'nz-coastal' });
    return generatePath({
      ...base,
      geospatialCategory,
      slug,
      gsd: Number(gsd),
      targetBucketName: 'nz-coastal',
      epsg: 2193,
    });
  };

  it('should publish ancillary imagery and intensity alongside DEM and DSM of the same survey', () => {
    assert.deepStrictEqual(
      [
        pathFor('dem', '1'),
        pathFor('dsm', '1'),
        pathFor('ancillary-aerial-photos', '0.3'),
        pathFor('ancillary-near-infrared-aerial-photos', '0.3'),
        pathFor('intensity', '2'),
      ],
      [
        's3://nz-coastal/auckland/mangawhai-to-snells_2025/dem_1m/2193/',
        's3://nz-coastal/auckland/mangawhai-to-snells_2025/dsm_1m/2193/',
        's3://nz-coastal/auckland/mangawhai-to-snells_2025/rgb_0.3m/2193/',
        's3://nz-coastal/auckland/mangawhai-to-snells_2025/rgbnir_0.3m/2193/',
        's3://nz-coastal/auckland/mangawhai-to-snells_2025/intensity_2m/2193/',
      ],
    );
    // Imagery and DSM of the same survey resolve to the same survey folder
    assert.strictEqual(
      new URL('../..', pathFor('ancillary-aerial-photos', '0.3')).href,
      new URL('../..', pathFor('dsm', '1')).href,
    );
  });
});

describe('formatDate', () => {
  it('Should return date as single year', () => {
    assert.equal(formatDate('2023', '2023'), '2023');
  });
  it('Should return date as two years', () => {
    assert.equal(formatDate('2023', '2024'), '2023-2024');
  });
  it('Should only return a date if both are set', () => {
    assert.equal(formatDate(undefined, '2023'), '');
    assert.equal(formatDate('', '2023'), '');

    assert.equal(formatDate('2023', undefined), '');
    assert.equal(formatDate('2023', ''), '');
  });

  it('should format full dates without timezone conversion', () => {
    assert.equal(formatDate('2023-01-01T00:00:00.000Z', '2024-01-01T00:00:00.000Z'), '2023-2024');
    assert.equal(formatDate('2023-01-01', '2024-01-01'), '2023-2024');
  });
});

describe('checkGsd', () => {
  it('Should return GSD unaltered', async () => {
    assert.equal(await MeterAsString.from('0.3'), '0.3');
  });

  it('Should return GSD with trailing m removed', async () => {
    assert.equal(await MeterAsString.from('0.3m'), '0.3');
  });

  it('Should throw error if GSD is not a number', async () => {
    await assert.rejects(async () => await MeterAsString.from('foo'), Error('Invalid value: foo. must be a number.'));
    await assert.rejects(
      async () => await MeterAsString.from('1.4deg'),
      Error('Invalid value: 1.4deg. must be a number.'),
    );
  });
});
