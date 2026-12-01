import assert from 'node:assert';
import { describe, it } from 'node:test';

import type { MapTileIndex } from '../mapsheet.ts';
import {
  AntipodesBountyMapSheetData,
  AntipodesIslandsMapSheet,
  AucklandIslandsMapSheet,
  AucklandIslandsMapSheetData,
  CampbellMapSheet,
  CampbellMapSheetData,
  ChathamMapSheet,
  ChathamMapSheetData,
  createLookupMapSheet,
  getMapSheet,
  KermadecMapSheetData,
  MapSheet,
  RaoulIslandMapSheet,
  SheetRanges,
  SnaresMapSheetData,
} from '../mapsheet.ts';
import { MapSheetData } from './mapsheet.data.ts';

describe('MapSheets', () => {
  it('should extract MapTileIndex from 1:500 tile filename', () => {
    assert.deepEqual(MapSheet.getMapTileIndex('2022_CG10_500_080037.tiff'), {
      mapSheet: 'CG10',
      gridSize: 500,
      x: 37,
      y: 80,
      name: 'CG10_500_080037',
      origin: { x: 1236640, y: 4837560 },
      width: 240,
      height: 360,
      bbox: [1236640, 4837200, 1236880, 4837560],
    });
  });
  it('should extract MapTileIndex from 1:50k tile filename', () => {
    assert.deepEqual(MapSheet.getMapTileIndex('AS21.tiff'), {
      mapSheet: 'AS21',
      gridSize: 50_000,
      x: 1_492_000, // MapSheet.offset('AS21').x
      y: 6_234_000, // MapSheet.offset('AS21').y
      name: 'AS21',
      origin: { x: 1_492_000, y: 6_234_000 }, // MapSheet.offset('AS21')
      width: 24_000, // MapSheet.width
      height: 36_000, // MapSheet.height
      bbox: [
        1_492_000, // MapSheet.offset('AS21').x
        6_198_000, // MapSheet.offset('AS21').y - MapSheet.height
        1_516_000, // MapSheet.offset('AS21').x + MapSheet.width
        6_234_000, // MapSheet.offset('AS21').y
      ],
    });
  });

  it('should calculate offsets', () => {
    assert.deepEqual(MapSheet.offset('AS00'), { x: 988000, y: 6234000 });
    assert.deepEqual(MapSheet.offset('AS21'), { x: 1492000, y: 6234000 });
    assert.deepEqual(MapSheet.offset('BG33'), { x: 1780000, y: 5730000 });
    assert.deepEqual(MapSheet.offset('BW14'), { x: 1324000, y: 5226000 });
  });

  it('should calculate for all sheets', () => {
    for (const ms of MapSheetData) {
      assert.deepEqual(MapSheet.offset(ms.code), ms.origin);
      assert.equal(MapSheet.isKnown(ms.code), true);
    }
  });

  it('should round trip all sheets', () => {
    for (const ms of MapSheetData) {
      assert.equal(MapSheet.sheetCode(ms.origin.x, ms.origin.y), ms.code);
    }
  });

  it('should not know invalid mapsheets', () => {
    assert.equal(MapSheet.isKnown('BC39'), false);
    assert.equal(MapSheet.isKnown('AAAA'), false);
    assert.equal(MapSheet.isKnown('A'), false);
    assert.equal(MapSheet.isKnown('BC99'), false);
    assert.equal(MapSheet.isKnown('bw14'), false);
    assert.equal(MapSheet.isKnown('AA14'), false);
  });

  it('should validate map sheet range', () => {
    const validSheet = new Set();
    for (const [key, ranges] of Object.entries(SheetRanges)) {
      for (const [low, high] of ranges) {
        for (let i = low; i <= high; i++) {
          const code = String(i).padStart(2, '0');
          validSheet.add(`${key}${code}`);
        }
      }
    }

    for (const sheet of MapSheetData) {
      assert.equal(validSheet.has(sheet.code), true, 'Sheetcode missing: ' + sheet.code);
      validSheet.delete(sheet.code);
    }
    assert.equal(validSheet.size, 0);
  });

  const TestBounds = [
    { name: 'CG10_500_079035', bbox: [1236160, 4837560, 1236400, 4837920] },
    { name: 'CG10_500_079036', bbox: [1236400, 4837560, 1236640, 4837920] },
  ] as const;

  for (const test of TestBounds) {
    it('should get expected size with file ' + test.name, () => {
      const mapTileIndex = MapSheet.getMapTileIndex(test.name) as MapTileIndex;
      assert.equal(mapTileIndex.origin.x, test.bbox[0]);
      assert.equal(mapTileIndex.origin.y, test.bbox[3]);
      assert.equal(mapTileIndex.width, test.bbox[2] - test.bbox[0]);
      assert.equal(mapTileIndex.height, test.bbox[3] - test.bbox[1]);
    });

    it('should get expected bounds with file ' + test.name, () => {
      const mapTileIndex = MapSheet.getMapTileIndex(test.name) as MapTileIndex;
      assert.equal(String(mapTileIndex.bbox), String(test.bbox));
    });
  }
});

describe('ChathamMapSheet', () => {
  // Values sourced from nz-chatham-island-linz-map-sheets-topo-150k.shp (EPSG:3793)
  it('should extract MapTileIndex from 1:50k tile filename', () => {
    assert.deepEqual(ChathamMapSheet.getMapTileIndex('CI06.tiff'), {
      mapSheet: 'CI06',
      gridSize: 50_000,
      x: 3_506_000,
      y: 5_104_000,
      name: 'CI06',
      origin: { x: 3_506_000, y: 5_104_000 },
      width: 24_000,
      height: 36_000,
      bbox: [3_506_000, 5_068_000, 3_530_000, 5_104_000],
    });
  });

  it('should extract MapTileIndex from a sub-tiled filename', () => {
    // Regression test for an issue where tileindex-validate mis-tiled
    // a Chatham Islands tile against the mainland NZTM50 grid instead.
    assert.deepEqual(ChathamMapSheet.getMapTileIndex('CI06_5000_0507'), {
      mapSheet: 'CI06',
      gridSize: 5000,
      x: 7,
      y: 5,
      name: 'CI06_5000_0507',
      origin: { x: 3_520_400, y: 5_089_600 },
      width: 2400,
      height: 3600,
      bbox: [3_520_400, 5_086_000, 3_522_800, 5_089_600],
    });
  });

  it('should calculate offsets for all six known sheets', () => {
    for (const ms of ChathamMapSheetData) {
      assert.deepEqual(ChathamMapSheet.offset(ms.code), ms.origin);
      assert.equal(ChathamMapSheet.isKnown(ms.code), true);
    }
  });

  it('should round trip all six known sheets', () => {
    for (const ms of ChathamMapSheetData) {
      assert.equal(ChathamMapSheet.sheetCode(ms.origin.x, ms.origin.y), ms.code);
    }
  });

  it('should not know invalid or out-of-range sheets', () => {
    assert.equal(ChathamMapSheet.isKnown('CI99'), false);
    assert.equal(ChathamMapSheet.isKnown('CI00'), false); // no associated sheet
    assert.equal(ChathamMapSheet.isKnown('AS21'), false); // a real mainland sheet code
  });

  it('should throw for the offset of an invalid or out-of-range sheet', () => {
    assert.throws(() => ChathamMapSheet.offset('CI99'), /Unknown map sheet "CI99" for CITM2000/);
    assert.throws(() => ChathamMapSheet.offset('CI00'), /Unknown map sheet "CI00" for CITM2000/);
    assert.throws(() => ChathamMapSheet.offset('AS21'), /Unknown map sheet "AS21" for CITM2000/);
  });

  it('should never synthesize a fake code that collides with one of the six real sheets', () => {
    // Real codes are always "CI0X" (X 1-6); a point outside every real sheet must not synthesize one of
    // those, or it would be silently treated as a real, known sheet. So any "known" code returned must
    // actually contain the point it was calculated from.
    for (let row = -20; row <= 20; row++) {
      for (let col = -20; col <= 20; col++) {
        const x = ChathamMapSheet.origin.x + col * ChathamMapSheet.width;
        const y = ChathamMapSheet.origin.y - row * ChathamMapSheet.height;
        const code = ChathamMapSheet.sheetCode(x, y);
        if (!ChathamMapSheet.isKnown(code)) continue;

        const o = ChathamMapSheet.offset(code);
        const s = ChathamMapSheet.sheetSize(code);
        const inside = x >= o.x && x < o.x + s.width && y <= o.y && y > o.y - s.height;
        assert.ok(inside, `${code} from row=${row},col=${col} is "known" but doesn't contain the point`);
      }
    }
  });

  it('should not be confused with the mainland grid at the same raw x/y', () => {
    // The mainland MapSheet formula still "works" (produces an answer) for Chatham Islands
    // coordinates reprojected into NZTM2000 - it must never be mistaken for a Chatham sheet code.
    const mainlandSheetCode = MapSheet.sheetCode(3_506_000, 5_104_000);
    assert.notEqual(mainlandSheetCode.slice(0, 2), 'CI');
  });
});

describe('createLookupMapSheet', () => {
  // A made-up grid (not a real place) laid out as:
  //   +------+------+
  //   | XX01 |      |
  //   +------+------+
  //   | XX02 | XX03 |
  //   +------+------+
  // Note XX01 is NOT the westernmost/northernmost corner for both axes on its own
  const sheets = [
    { code: 'XX01', row: 0, col: 0, origin: { x: 1_000_000, y: 2_000_000 } },
    { code: 'XX02', row: 1, col: 0, origin: { x: 1_000_000, y: 1_964_000 } },
    { code: 'XX03', row: 1, col: 1, origin: { x: 1_024_000, y: 1_964_000 } },
  ];
  const grid = createLookupMapSheet({ name: 'TestGrid', crs: 1234, sheets });

  it('should use the name and crs it was given', () => {
    assert.equal(grid.name, 'TestGrid');
    assert.equal(grid.crs, 1234);
  });

  it('should derive the grid origin from the westernmost and northernmost sheets', () => {
    assert.deepEqual(grid.origin, { x: 1_000_000, y: 2_000_000 });
  });

  it('should calculate offsets and round trip every sheet', () => {
    for (const s of sheets) {
      assert.deepEqual(grid.offset(s.code), s.origin);
      assert.equal(grid.isKnown(s.code), true);
      assert.equal(grid.sheetCode(s.origin.x, s.origin.y), s.code);
    }
  });

  it('should find the sheet for a point in the middle of it', () => {
    assert.equal(grid.sheetCode(1_030_000, 1_950_000), 'XX03');
  });

  it('should return a copy of the origin, not the stored object', () => {
    const origin = grid.offset('XX01');
    origin.x = 0;
    assert.deepEqual(grid.offset('XX01'), { x: 1_000_000, y: 2_000_000 });
  });

  it('should not know the empty cell and synthesize an unknown code for it', () => {
    // row 0, col 1 has no sheet
    const code = grid.sheetCode(1_030_000, 1_990_000);
    assert.equal(code.slice(0, 2), 'XX');
    assert.equal(grid.isKnown(code), false);
  });

  it('should throw for unknown sheet codes, listing the known ones', () => {
    assert.throws(() => grid.offset('XX99'), /Unknown map sheet "XX99" for TestGrid; known sheets: XX01, XX02, XX03/);
  });

  it('should throw when given no sheets', () => {
    assert.throws(() => createLookupMapSheet({ name: 'Empty', crs: 1234, sheets: [] }), /must have at least one sheet/);
  });

  it('should give 1:25k sheets their real size for whole-sheet file names', () => {
    const scattered = createLookupMapSheet({
      name: 'Scattered',
      crs: 1234,
      sheets: [{ code: 'YY02', origin: { x: 1_051_000, y: 2_268_000 }, scale: 25_000 }],
    });
    assert.deepEqual(scattered.getMapTileIndex('YY02.tiff')?.bbox, [1_051_000, 2_250_000, 1_063_000, 2_268_000]);
  });
});

describe('offshore island grids', () => {
  // Expected extents of each grid's first sheet at 1:50k, sourced from its LDS map sheet layer
  const grids = [
    {
      grid: CampbellMapSheet,
      data: CampbellMapSheetData,
      epsg: 3789,
      // nz-campbell-is-motu-ihupuku-topo-50-map-sheets.shp
      first: { code: 'CM01', bbox: [3_497_000, 4_159_000, 3_521_000, 4_195_000] },
    },
    {
      grid: AucklandIslandsMapSheet,
      data: AucklandIslandsMapSheetData,
      epsg: 3788,
      // nz-auckland-is-topo-50-map-sheets.shp
      first: { code: 'AK01', bbox: [3_485_000, 4_382_000, 3_509_000, 4_418_000] },
    },
    {
      grid: AucklandIslandsMapSheet,
      data: SnaresMapSheetData,
      epsg: 3788,
      // nz-snares-island-tini-heke-topo-25-map-sheets.shp
      first: { code: 'SI01', bbox: [3_536_000, 4_668_000, 3_548_000, 4_686_000] },
    },
    {
      grid: AntipodesIslandsMapSheet,
      data: AntipodesBountyMapSheetData,
      epsg: 3790,
      // nz-antipodes-and-bounty-is-topo-25-map-sheets.shp
      first: { code: 'AI01', bbox: [3_478_000, 4_485_000, 3_490_000, 4_503_000] },
    },
    {
      grid: RaoulIslandMapSheet,
      data: KermadecMapSheetData,
      epsg: 3791,
      // nz-kermadec-is-topo-25-map-sheets.shp
      first: { code: 'KI01', bbox: [3_501_000, 6_753_000, 3_513_000, 6_771_000] },
    },
  ];

  for (const { grid, data, epsg, first } of grids) {
    describe(grid.name, () => {
      it('should be registered for its EPSG code', () => {
        assert.equal(getMapSheet(epsg), grid);
      });

      it('should match the LDS extent for its first sheet', () => {
        assert.deepEqual(grid.getMapTileIndex(`${first.code}.tiff`)?.bbox, first.bbox);
      });

      it('should round trip every sheet', () => {
        for (const ms of data) {
          const size = grid.sheetSize(ms.code);
          const centreX = ms.origin.x + size.width / 2;
          const centreY = ms.origin.y - size.height / 2;
          assert.equal(grid.sheetCode(centreX, centreY), ms.code);
        }
      });
      it('should prefer KI01 where it overlaps KI02', () => {
        assert.equal(RaoulIslandMapSheet.sheetCode(3_510_000, 6_760_000), 'KI01'); // in the 4km shared strip
        assert.equal(RaoulIslandMapSheet.sheetCode(3_515_000, 6_760_000), 'KI02'); // past KI01's right edge
      });
    });
  }
});

describe('KI01/KI02 overlap', () => {
  // KI01 is x 3,501,000-3,513,000 and KI02 is x 3,509,000-3,521,000, both y 6,753,000-6,771,000
  const y0 = 6_760_000;
  const y1 = 6_762_000;

  it('should prefer KI01 for a single point where it overlaps KI02', () => {
    assert.equal(RaoulIslandMapSheet.sheetCode(3_510_000, 6_760_000), 'KI01'); // in the 4km shared strip
    assert.equal(RaoulIslandMapSheet.sheetCode(3_515_000, 6_760_000), 'KI02'); // past KI01's right edge
  });

  describe('sheetsIntersecting', () => {
    const cases: { name: string; x: [number, number]; expected: string[] }[] = [
      { name: 'both sheets for a bbox in the overlap', x: [3_511_500, 3_512_500], expected: ['KI01', 'KI02'] },
      { name: 'only KI02 for a bbox past KI01s right edge', x: [3_513_500, 3_514_500], expected: ['KI02'] },
      { name: 'only KI01 for a bbox before KI02s left edge', x: [3_502_000, 3_503_000], expected: ['KI01'] },
      { name: 'no sheets for a bbox outside every sheet', x: [3_600_000, 3_601_000], expected: [] },
      { name: 'no sheets for a bbox only touching KI02s right edge', x: [3_521_000, 3_522_000], expected: [] },
    ];

    for (const c of cases) {
      it(`should return ${c.name}`, () => {
        const bbox: [number, number, number, number] = [c.x[0], y0, c.x[1], y1];
        assert.deepEqual(RaoulIslandMapSheet.sheetsIntersecting?.(bbox), c.expected);
      });
    }
  });

  it('should not exist on the mainland grid, so getCovering keeps its flood fill there', () => {
    assert.equal('sheetsIntersecting' in MapSheet, false);
  });
});

describe('getMapSheet', () => {
  it('should resolve the mainland and Chatham Islands grids by EPSG code', () => {
    assert.equal(getMapSheet(2193), MapSheet);
    assert.equal(getMapSheet(3793), ChathamMapSheet);
  });

  it('should throw for an unsupported target EPSG', () => {
    assert.throws(() => getMapSheet(4326), /Unsupported target EPSG:4326/);
  });
});
