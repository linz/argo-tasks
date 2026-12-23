import { fsa, FsMemory } from '@chunkd/fs';
import assert from 'node:assert';
import { beforeEach, describe, it } from 'node:test';

import { RgbaNztm2000Tiff } from '../../../__test__/tiff.util.ts';
import { fakeLasHeader } from '../../../utils/__test__/las.data.ts';
import type { GeospatialDataCategory } from '../../../utils/metadata.ts';
import type { CommandArguments } from '../../../utils/type.util.ts';
import { UrlFolder } from '../../common.ts';
import { SampleCollection } from '../../generate-path/__test__/sample.ts';
import { FakeCogTiff } from '../../tileindex-validate/__test__/tileindex.validate.data.ts';
import type { PathMetadata } from '../path.generate.ts';
import { commandGeneratePath, extractEpsg, extractGsd, generatePath } from '../path.generate.ts';

describe('GeneratePathImagery', () => {
  it('Should match - urban aerial from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-imagery',
      geospatialCategory: 'urban-aerial-photos',
      region: 'auckland',
      slug: 'auckland_2023_0.3m',
      gsd: 0.3,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-imagery/auckland/auckland_2023_0.3m/rgb/2193/');
  });
  it('Should match - generic ancillary aerial photos from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-imagery',
      geospatialCategory: 'ancillary-aerial-photos',
      region: 'auckland',
      slug: 'auckland_2023_0.3m',
      gsd: 0.3,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-imagery/auckland/auckland_2023_0.3m/rgb/2193/');
  });

  it('Should match - generic ancillary near infrared aerial photos from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-imagery',
      geospatialCategory: 'ancillary-near-infrared-aerial-photos',
      region: 'auckland',
      slug: 'auckland_2023_0.3m',
      gsd: 0.3,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-imagery/auckland/auckland_2023_0.3m/rgbnir/2193/');
  });

  it('Should match - coastal ancillary aerial photos with gsd in product folder', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-coastal',
      geospatialCategory: 'ancillary-aerial-photos',
      region: 'auckland',
      slug: 'auckland_2023',
      gsd: 0.3,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-coastal/auckland/auckland_2023/rgb_0.3m/2193/');
  });

  it('Should match - coastal ancillary near infrared aerial photos with gsd in product folder', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-coastal',
      geospatialCategory: 'ancillary-near-infrared-aerial-photos',
      region: 'auckland',
      slug: 'auckland_2023',
      gsd: 0.3,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-coastal/auckland/auckland_2023/rgbnir_0.3m/2193/');
  });

  it('Should match - scanned aerial photos from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-imagery',
      geospatialCategory: 'scanned-aerial-photos',
      region: 'waikato',
      slug: 'waikato_sn11978_1992-1995_0.4m',
      gsd: 0.4,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-imagery/waikato/waikato_sn11978_1992-1995_0.4m/rgb/2193/');
  });

  it('Should match - near-infrared aerial photos from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-imagery',
      geospatialCategory: 'near-infrared-aerial-photos',
      region: 'auckland',
      slug: 'auckland_2023_0.3m',
      gsd: 0.3,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-imagery/auckland/auckland_2023_0.3m/rgbnir/2193/');
  });
});

describe('GeneratePathHillshade', () => {
  it('Should match - DEM hillshade 8m igor', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dem-hillshade-igor',
      region: 'new-zealand',
      slug: 'new-zealand-contour',
      gsd: 8,
      epsg: 2193,
    };
    assert.equal(
      generatePath(metadata),
      's3://nz-elevation/new-zealand/new-zealand-contour/dem-hillshade-igor_8m/2193/',
    );
  });
  it('Should match - DEM hillshade 8m default', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dem-hillshade',
      region: 'new-zealand',
      slug: 'new-zealand-contour',
      gsd: 8,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-elevation/new-zealand/new-zealand-contour/dem-hillshade_8m/2193/');
  });
  it('Should match - DEM hillshade 1m igor', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dem-hillshade-igor',
      region: 'new-zealand',
      slug: 'new-zealand',
      gsd: 1,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-elevation/new-zealand/new-zealand/dem-hillshade-igor_1m/2193/');
  });
  it('Should match - DEM hillshade 1m default', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dem-hillshade',
      region: 'new-zealand',
      slug: 'new-zealand',
      gsd: 1,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-elevation/new-zealand/new-zealand/dem-hillshade_1m/2193/');
  });
  it('Should match - DSM hillshade 1m igor', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dsm-hillshade-igor',
      region: 'new-zealand',
      slug: 'new-zealand',
      gsd: 1,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-elevation/new-zealand/new-zealand/dsm-hillshade-igor_1m/2193/');
  });
  it('Should match - DSM hillshade 1m default', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dsm-hillshade',
      region: 'new-zealand',
      slug: 'new-zealand',
      gsd: 1,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-elevation/new-zealand/new-zealand/dsm-hillshade_1m/2193/');
  });
});

describe('GeneratePathGeospatialDataCategories', () => {
  it('Should match - dem from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dem',
      region: 'auckland',
      slug: 'auckland_2023',
      gsd: 1,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-elevation/auckland/auckland_2023/dem_1m/2193/');
  });
  it('Should match - dsm from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dsm',
      region: 'auckland',
      slug: 'auckland_2023',
      gsd: 1,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-elevation/auckland/auckland_2023/dsm_1m/2193/');
  });
  it('Should match - intensity from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-coastal',
      geospatialCategory: 'intensity',
      region: 'northland',
      slug: 'doubtless-bay-and-mangonui-harbour_2025',
      gsd: 2,
      epsg: 2193,
    };
    assert.equal(
      generatePath(metadata),
      's3://nz-coastal/northland/doubtless-bay-and-mangonui-harbour_2025/intensity_2m/2193/',
    );
  });
  it('Should match - point cloud from slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'point-cloud',
      region: 'auckland',
      slug: 'auckland_2023',
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://nz-elevation/auckland/auckland_2023/pc/2193/');
  });
  it('Should error - raster category without a GSD', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-elevation',
      geospatialCategory: 'dem',
      region: 'auckland',
      slug: 'auckland_2023',
      epsg: 2193,
    };
    assert.throws(() => generatePath(metadata), { message: 'Missing GSD for geospatial category dem.' });
  });
  it('Should error - invalid geospatial category', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-imagery',
      geospatialCategory: 'not-a-valid-category' as GeospatialDataCategory,
      region: 'wellington',
      slug: 'napier_2017-2018_0.05m',
      gsd: 0.5,
      epsg: 2193,
    };
    assert.throws(() => {
      generatePath(metadata);
    }, Error("Path can't be generated from collection as no matching category for not-a-valid-category."));
  });
});

describe('GeneratePathFloodMap', () => {
  it('Should match - flood map from region and slug', () => {
    const metadata: PathMetadata = {
      targetBucketName: 'nz-flood-map',
      geospatialCategory: 'flood-map',
      region: 'taranaki',
      slug: 'waitara-river',
    };
    assert.equal(generatePath(metadata), 's3://nz-flood-map/taranaki/waitara-river/');
  });
});

describe('GeneratePathRequiredMetadata', () => {
  const metadata = { region: 'auckland', slug: 'auckland_2023' };

  it('Should match - imagery without a GSD in its path', () => {
    assert.equal(
      generatePath({
        ...metadata,
        targetBucketName: 'nz-imagery',
        geospatialCategory: 'urban-aerial-photos',
        epsg: 2193,
      }),
      's3://nz-imagery/auckland/auckland_2023/rgb/2193/',
    );
  });

  it('Should error - coastal ancillary imagery without a GSD', () => {
    assert.throws(
      () =>
        generatePath({
          ...metadata,
          targetBucketName: 'nz-coastal',
          geospatialCategory: 'ancillary-aerial-photos',
          epsg: 2193,
        }),
      { message: 'Missing GSD for geospatial category ancillary-aerial-photos.' },
    );
  });

  it('Should error - imagery and point clouds without an EPSG', () => {
    for (const geospatialCategory of ['urban-aerial-photos', 'point-cloud'] as const) {
      assert.throws(() => generatePath({ ...metadata, targetBucketName: 'nz-imagery', geospatialCategory }), {
        message: `Missing EPSG for geospatial category ${geospatialCategory}.`,
      });
    }
  });
});

describe('epsg', () => {
  const TiffEPSG = new FakeCogTiff('s3://path/fake.tiff', {
    epsg: 2193,
  });
  it('Should return EPSG code', () => {
    assert.equal(extractEpsg(TiffEPSG), '2193');
  });
  const TiffNoEPSG = new FakeCogTiff('s3://path/fake.tiff', { epsg: undefined });
  it('Should fail - unable to find EPSG code', () => {
    assert.throws(() => {
      extractEpsg(TiffNoEPSG);
    }, Error);
  });
  for (const epsg of [3788, 3789, 3790, 3791]) {
    it(`Should return offshore island EPSG:${epsg} from the map sheet registry`, () => {
      const tiff = new FakeCogTiff('s3://path/fake.tiff', { epsg });
      assert.equal(extractEpsg(tiff), epsg);
    });
  }
  const TiffInvalidEPSG = new FakeCogTiff('s3://path/fake.tiff', { epsg: 2319 });
  it('Should fail - invalid EPSG code', () => {
    assert.throws(() => {
      extractEpsg(TiffInvalidEPSG);
    }, Error);
  });
});

describe('gsd', () => {
  const TiffGsd = new FakeCogTiff('s3://path/fake.tiff', {
    resolution: [0.3],
  });
  it('Should return resolution', () => {
    assert.equal(extractGsd(TiffGsd), 0.3);
  });
  const TiffNoGsd = new FakeCogTiff('s3://path/fake.tiff', {
    resolution: [],
  });
  it('Should fail - unable to find resolution', () => {
    assert.throws(() => {
      extractGsd(TiffNoGsd);
    }, Error);
  });
});

describe('metadata from collection', () => {
  it('Should return urban aerial photos path', () => {
    const collection = structuredClone(SampleCollection);

    const metadata: PathMetadata = {
      targetBucketName: 'bucket',
      geospatialCategory: collection['linz:geospatial_category'],
      region: collection['linz:region'],
      slug: collection['linz:slug'],
      gsd: 0.3,
      epsg: 2193,
    };
    assert.equal(generatePath(metadata), 's3://bucket/manawatu-whanganui/palmerston-north_2024_0.3m/rgb/2193/');
  });
});

type CommandGeneratePathArgs = CommandArguments<typeof commandGeneratePath>;
describe('command.generatePath', () => {
  const mem = new FsMemory();
  beforeEach(() => {
    fsa.register('memory://', mem);
    fsa.register('file:///tmp/generate-args', mem);
    mem.files.clear();
  });

  const baseArgs: CommandGeneratePathArgs = {
    config: undefined,
    verbose: false,
    targetBucketName: 'some-output-bucket',
    source: fsa.toUrl(''),
  };

  it('should generate a output', async (t) => {
    t.mock.method(fsa, 'exists', () => Promise.resolve(false));
    await fsa.write(
      fsa.toUrl('memory://bucket/source/test/collection.json'),
      Buffer.from(
        JSON.stringify({
          'linz:geospatial_category': 'urban-aerial-photos',
          'linz:region': 'wellington',
          'linz:slug': 'source-test',
          links: [{ href: './BQ32.json', rel: 'item' }],
        }),
      ),
    );
    await fsa.write(
      fsa.toUrl('memory://bucket/source/test/BQ32.json'),
      Buffer.from(
        JSON.stringify({
          assets: {
            visual: {
              href: './BQ32.tiff',
            },
          },
        }),
      ),
    );
    await fsa.write(fsa.toUrl('memory://bucket/source/test/BQ32.tiff'), RgbaNztm2000Tiff);

    await commandGeneratePath.handler({ ...baseArgs, source: await UrlFolder.from('memory://bucket/source/test/') });

    const output = await fsa.read(fsa.toUrl('/tmp/generate-path/target'));
    assert.deepEqual(output.toString('utf-8'), 's3://some-output-bucket/wellington/source-test/rgb/2193/');
  });

  /** Point cloud collection with one item whose LAZ asset has the given horizontal EPSG */
  async function writePointCloudCollection(epsg: number | null): Promise<void> {
    await fsa.write(
      fsa.toUrl('memory://bucket/source/pc/collection.json'),
      Buffer.from(
        JSON.stringify({
          'linz:geospatial_category': 'point-cloud',
          'linz:region': 'wellington',
          'linz:slug': 'wellington_2024',
          links: [{ href: './BQ32.json', rel: 'item' }],
        }),
      ),
    );
    await fsa.write(
      fsa.toUrl('memory://bucket/source/pc/BQ32.json'),
      Buffer.from(JSON.stringify({ assets: { data: { href: './BQ32.laz' } } })),
    );
    await fsa.write(fsa.toUrl('memory://bucket/source/pc/BQ32.laz'), fakeLasHeader([0, 0, 1, 1], { epsg }));
  }

  it('should generate a point cloud output with the EPSG of its first point cloud', async (t) => {
    t.mock.method(fsa, 'exists', () => Promise.resolve(false));
    await writePointCloudCollection(2193);

    await commandGeneratePath.handler({ ...baseArgs, source: await UrlFolder.from('memory://bucket/source/pc/') });

    const output = await fsa.read(fsa.toUrl('/tmp/generate-path/target'));
    assert.deepEqual(output.toString('utf-8'), 's3://some-output-bucket/wellington/wellington_2024/pc/2193/');
  });

  it('should error when the first point cloud has no CRS', async () => {
    await writePointCloudCollection(null);

    await assert.rejects(
      commandGeneratePath.handler({ ...baseArgs, source: await UrlFolder.from('memory://bucket/source/pc/') }),
      { message: 'Missing point cloud CRS: memory://bucket/source/pc/BQ32.laz' },
    );
  });

  it('should generate a flood map output without reading a tiff', async (t) => {
    t.mock.method(fsa, 'exists', () => Promise.resolve(false));
    await fsa.write(
      fsa.toUrl('memory://bucket/source/flood/collection.json'),
      Buffer.from(
        JSON.stringify({
          'linz:geospatial_category': 'flood-map',
          'linz:region': 'taranaki',
          'linz:slug': 'waitara-river',
          links: [{ href: './waitara-river_1pct-baseline.json', rel: 'item' }],
        }),
      ),
    );

    await commandGeneratePath.handler({
      ...baseArgs,
      targetBucketName: 's3://nz-flood-map/',
      source: await UrlFolder.from('memory://bucket/source/flood/'),
    });

    const output = await fsa.read(fsa.toUrl('/tmp/generate-path/target'));
    assert.deepEqual(output.toString('utf-8'), 's3://nz-flood-map/taranaki/waitara-river/');
  });

  it('should error when generated ODR destination already exists', async (t) => {
    t.mock.method(fsa, 'exists', () => Promise.resolve(true));

    await fsa.write(
      fsa.toUrl('memory://bucket/source/test/collection.json'),
      Buffer.from(
        JSON.stringify({
          'linz:geospatial_category': 'urban-aerial-photos',
          'linz:region': 'wellington',
          'linz:slug': 'source-test',
          links: [{ href: './BQ32.json', rel: 'item' }],
        }),
      ),
    );

    await fsa.write(
      fsa.toUrl('memory://bucket/source/test/BQ32.json'),
      Buffer.from(
        JSON.stringify({
          assets: {
            visual: {
              href: './BQ32.tiff',
            },
          },
        }),
      ),
    );

    await fsa.write(fsa.toUrl('memory://bucket/source/test/BQ32.tiff'), RgbaNztm2000Tiff);

    await assert.rejects(
      commandGeneratePath.handler({
        ...baseArgs,
        source: await UrlFolder.from('memory://bucket/source/test/'),
      }),
      {
        message:
          'An existing collection was found at s3://some-output-bucket/wellington/source-test/rgb/2193/collection.json. To overwrite or update the existing collection, supply its ODR URL using odr_url.',
      },
    );
  });
});
