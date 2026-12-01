import { EpsgCode, ProjectionLoader } from '@basemaps/geo';

/** Parse topographic map sheet names in the format `${mapSheet}_${gridSize}_${y}${x}` */
const MapSheetRegex = /(?<sheetCode>[A-Z]{2}\d{2})(_(?<gridSize>\d+)_(?<tileId>\d+))?/;

export interface MapTileIndex {
  /**
   * Topo50 MapSheet code
   * @example
   * ```typescript
   * "BP27"
   * "CH10"
   * ```
   **/
  mapSheet: string;
  /**
   * Grid size, 1,000, 500
   * @see {MapSheet.gridSizes}
   */
  gridSize: number;
  /** Tile X offset */
  x: number;
  /** Tile Y offset */
  y: number;
  /**
   * Combined tile name in the format `${mapSheet}_${gridSize}_${y}${x}`
   *
   * Tile offsets are "0" padded to 2 characters unless
   * {gridSize} is less than 500 where 3 characters is used.
   *
   * @example
   * ```typescript
   * "BP27_1000_4817"
   * "CH10_500_001052"
   * ```
   */
  name: string;
  /** Top left point of the MapSheet Tile */
  origin: { x: number; y: number };
  /** Width of the Tile (meters) */
  width: number;
  /** Height of the tile (meters) */
  height: number;
  /** Bounding box of the tile [minX, minY, maxX, maxY] */
  bbox: [number, number, number, number];
}

export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export type Bounds = Point & Size;

/**
 * Common shape of a topographic map sheet grid, so that commands (eg `tileindex-validate`) can
 * work with more than one grid (eg mainland NZTM50 {@link MapSheet} vs {@link ChathamMapSheet})
 * without caring which one they have.
 */
export interface MapSheetLike {
  /** Human readable name of this map sheet grid, eg "NZTM2000" or "Chatham Islands" */
  name: string;
  /** EPSG code of the coordinate reference system this map sheet grid is defined in */
  crs: number;
  /** Top left point of the grid the map sheets are laid out on */
  origin: Point;
  /** Width of a 1:50k map sheet (meters) */
  width: number;
  /** Height of a 1:50k map sheet (meters) */
  height: number;
  /** Base (1:50k) scale of the grid (meters) */
  gridSizeMax: number;
  /** Allowed grid sizes for sub-tiling a map sheet (meters) */
  gridSizes: readonly number[];
  /** Calculate the map sheet code covering a X & Y point */
  sheetCode(x: number, y: number): string;
  /** Get the expected origin for a map sheet code */
  offset(sheetCode: string): Point;
  /** Is this sheet code part of the known range for this grid */
  isKnown(sheet: string): boolean;
  /** Get the expected origin and map sheet information from a file name */
  getMapTileIndex(fileName: string): MapTileIndex | null;
  /** Size of a specific map sheet (meters): 24,000 x 36,000 at 1:50k, 12,000 x 18,000 at 1:25k */
  sheetSize(sheetCode: string): Size;
  /** Size of a specific map sheet (meters): 24,000 x 36,000 at 1:50k, 12,000 x 18,000 at 1:25k */
  sheetSize(sheetCode: string): Size;
  /**
   * Codes of the sheets whose bounds intersect `bbox` [minX, minY, maxX, maxY], for grids that are a list of
   * (possibly overlapping) sheets rather than a regular grid, see {@link createLookupMapSheet}
   */
  sheetsIntersecting?(bbox: [number, number, number, number]): string[];
}

const charA = 'A'.charCodeAt(0);
const charS = 'S'.charCodeAt(0);

export const MapSheetTileGridSize = 50_000;
export const GridSizes = [MapSheetTileGridSize, 10_000, 5_000, 2_000, 1_000, 500] as const;
export type GridSize = (typeof GridSizes)[number];

/**
 * Shared tile calculation logic between {@link MapSheet} and {@link ChathamMapSheet}: both are
 * laid out with 24,000m x 36,000m 1:50k sheets and tiling schemes, they only differ in the CRS
 * and how a sheet code maps to its origin.
 *
 * @param mapSheet The grid `fileName`'s sheet code belongs to; its own `width`/`height`/`offset`
 * are used so this works correctly for any registered grid, not just the mainland one.
 */
function computeMapTileIndex(fileName: string, mapSheet: MapSheetLike): MapTileIndex | null {
  const match = fileName.match(MapSheetRegex);
  if (match == null) return null;

  const sheetCode = match?.groups?.['sheetCode'];
  if (sheetCode == null) return null;

  const gridSize = Number(match?.groups?.['gridSize'] ?? MapSheetTileGridSize);
  const out: MapTileIndex = {
    mapSheet: sheetCode,
    gridSize: gridSize,
    x: -1,
    y: -1,
    name: match[0],
    origin: { x: 0, y: 0 },
    width: 0,
    height: 0,
    bbox: [0, 0, 0, 0],
  };

  const mapSheetOffset = mapSheet.offset(sheetCode);
  if (out.gridSize === MapSheetTileGridSize) {
    out.y = mapSheetOffset.y;
    out.x = mapSheetOffset.x;
    out.origin = mapSheetOffset;
    const size = mapSheet.sheetSize(sheetCode);
    out.width = size.width;
    out.height = size.height;
    // As in NZTM negative Y goes north, the minY is actually the bottom right point
    out.bbox = [out.origin.x, out.origin.y - out.height, out.origin.x + out.width, out.origin.y];
    return out;
  }

  // 1:500 has X/Y is 3 digits not 2
  if (out.gridSize === 500) {
    out.y = Number(match?.groups?.['tileId']?.slice(0, 3));
    out.x = Number(match?.groups?.['tileId']?.slice(3));
  } else {
    out.y = Number(match?.groups?.['tileId']?.slice(0, 2));
    out.x = Number(match?.groups?.['tileId']?.slice(2));
  }
  if (isNaN(out.gridSize) || isNaN(out.x) || isNaN(out.y)) return null;

  const origin = mapSheet.offset(out.mapSheet);

  const tileOffset = computeTileSize(mapSheet, out.gridSize, out.x, out.y);
  out.origin.x = origin.x + tileOffset.x;
  out.origin.y = origin.y - tileOffset.y;
  out.width = tileOffset.width;
  out.height = tileOffset.height;
  // As in NZTM negative Y goes north, the minY is actually the bottom right point
  out.bbox = [out.origin.x, out.origin.y - tileOffset.height, out.origin.x + tileOffset.width, out.origin.y];
  return out;
}

/** Generate the size of a tile inside a map sheet at a specific grid size */
function computeTileSize(
  mapSheet: Pick<MapSheetLike, 'width' | 'height' | 'gridSizeMax'>,
  gridSize: number,
  x: number,
  y: number,
): Bounds {
  const scale = gridSize / mapSheet.gridSizeMax;
  const offsetX = mapSheet.width * scale;
  const offsetY = mapSheet.height * scale;
  return { x: (x - 1) * offsetX, y: (y - 1) * offsetY, width: offsetX, height: offsetY };
}

/**
 * Topographic 1:50k map sheet calculator
 *
 * Useful for working with LINZ's Topo 1:50k map sheet names and any of the tile indexes
 *
 * LINZ Topo50:
 * - https://www.linz.govt.nz/products-services/maps/new-zealand-topographic-maps/topo50-map-chooser/topo50-sheet-index
 *
 * Tile Indexes:
 * - https://data.linz.govt.nz/layer/104687-nz-150k-tile-index/ 1:50,000
 * - https://data.linz.govt.nz/layer/104690-nz-110k-tile-index/ 1:10,000
 * - https://data.linz.govt.nz/layer/104691-nz-15k-tile-index/  1:5,000
 * - https://data.linz.govt.nz/layer/106966-nz-12k-tile-index/  1:2,000
 * - https://data.linz.govt.nz/layer/104692-nz-11k-tile-index/  1:1,000
 * - https://data.linz.govt.nz/layer/106965-nz-1500-tile-index/ 1:500
 **/
export const MapSheet = {
  /** Human readable name of this map sheet grid */
  name: 'NZTM2000',
  /** EPSG code of the CRS this map sheet grid is defined in (NZGD2000 / NZTM2000) */
  crs: EpsgCode.Nztm2000,
  /** Height of Topo 1:50k map sheets (meters) */
  height: 36_000,
  /** Width of Topo 1:50k map sheets (meters) */
  width: 24_000,
  /** Base scale Topo 1:50k map sheets (meters) */
  scale: MapSheetTileGridSize,
  /** Map Sheets start at AS and end at CK */
  code: { start: 'AS', end: 'CK' },
  /** The top left point for where map sheets start from in NZTM2000 (EPSG:2193) */
  origin: { x: 988000, y: 6234000 },
  gridSizeMax: MapSheetTileGridSize,
  roundCorrection: 0.01,
  /** Allowed grid sizes, these should exist in the LINZ Data service (meters) */
  gridSizes: GridSizes,

  /**
   * Get the expected origin and map sheet information from a file name
   *
   * @example
   * ```typescript
   * MapSheet.getMapTileIndex("BP27_1000_4817.tiff") // { mapSheet: "BP27", gridSize: 1000, x: 17, y:48 }
   * ```
   */
  getMapTileIndex(fileName: string): MapTileIndex | null {
    return computeMapTileIndex(fileName, MapSheet);
  },
  /**
   * Calculate the expected X & Y origin point for a map sheet
   *
   * @example
   * ```typescript
   * MapSheet.offset("AZ") // { x: 988000, y: 5982000 }
   * ```
   */
  offset(sheetCode: string): { x: number; y: number } {
    const ms = sheetCode.slice(0, 2);
    const x = Number(sheetCode.slice(2));

    const baseYOffset = charS - charA;
    const firstLetterOffset = (ms.charCodeAt(0) - charA) * 26;
    const secondLetterOffset = ms.charCodeAt(1) - charA;

    let y = firstLetterOffset + secondLetterOffset - baseYOffset;

    // There are three missing map sheet codes
    if (ms > 'CI') y -= 3;
    else if (ms > 'BO') y -= 2;
    else if (ms > 'BI') y--;

    return { x: MapSheet.width * x + MapSheet.origin.x, y: MapSheet.origin.y - MapSheet.height * y };
  },

  /**
   * Calculate the Mapsheet sheet code from a NZTM2000 (EPSG:2193) X & Y point
   *
   * @warning this does **not** ensure the sheet code is inside the expected range see {@link MapSheet.isKnown}
   *
   * @example
   * ```typescript
   * MapSheet.offset(988000, 5982000) // "AZ00"
   * ```
   * @param x X offset of the sheet
   * @param y Y offset of the sheet
   * @returns Sheet code
   */
  sheetCode(x: number, y: number): string {
    const offsetX = Math.round(Math.floor((x - MapSheet.origin.x) / MapSheet.width));
    const offsetY = Math.round(Math.floor((MapSheet.origin.y - y) / MapSheet.height));

    let charYOffset = offsetY;

    // BI does not exist
    if (charYOffset >= 16) charYOffset++;
    // BO does not exist
    if (charYOffset >= 22) charYOffset++;
    // CI does not exist
    if (charYOffset >= 42) charYOffset++;

    // Sheet codes start at "AS"
    const baseYOffset = charS - charA;
    charYOffset = charYOffset + baseYOffset;

    const firstLetterOffset = String.fromCharCode(Math.floor(charYOffset / 26) + charA);
    const secondLetterOffset = String.fromCharCode((charYOffset % 26) + charA);

    return `${firstLetterOffset}${secondLetterOffset}${String(offsetX).padStart(2, '0')}`;
  },

  /** Generate the size of tile inside a map sheet at a specific grid size */
  tileSize(gridSize: number, x: number, y: number): Bounds {
    return computeTileSize(MapSheet, gridSize, x, y);
  },

  /** Size of a map sheet (meters), every mainland sheet is 1:50k */
  sheetSize(_sheetCode: string): Size {
    return { width: MapSheet.width, height: MapSheet.height };
  },

  /**
   * Is this mapsheet part of the known mapsheet ranges
   *
   * {@link SheetRanges}
   */
  isKnown(sheet: string): boolean {
    const key = sheet.slice(0, 2);
    const index = Number(sheet.slice(2, 4));
    if (Number.isNaN(index)) return false;
    const ranges = SheetRanges[key as keyof typeof SheetRanges];
    if (ranges == null) return false;
    for (const [low, high] of ranges) {
      if (low <= index && index <= high) return true;
    }
    return false;
  },
};

/**
 * Ranges of valid sheet columns for each sheet row. Keys are the row names, and values are ranges
 * between which there are valid rows. For example `"AS": [(21, 22), (24, 24)]` means the valid
 * sheets in row AS are AS21, AS22, and AS24.
 */
export const SheetRanges = {
  AS: [
    [21, 22],
    [24, 24],
  ],
  AT: [[23, 26]],
  AU: [[24, 29]],
  AV: [[24, 30]],
  AW: [[25, 32]],
  AX: [[27, 33]],
  AY: [[28, 35]],
  AZ: [[28, 36]],
  BA: [[29, 37]],
  BB: [[30, 37]],
  BC: [
    [30, 38],
    [40, 41],
  ],
  BD: [[31, 46]],
  BE: [[31, 46]],
  BF: [[30, 45]],
  BG: [[29, 45]],
  BH: [[28, 44]],
  BJ: [[27, 43]],
  BK: [[28, 40]],
  BL: [[28, 40]],
  BM: [
    [23, 25],
    [32, 39],
  ],
  BN: [
    [22, 29],
    [32, 38],
  ],
  BP: [[22, 37]],
  BQ: [[21, 36]],
  BR: [
    [19, 30],
    [32, 34],
  ],
  BS: [[19, 29]],
  BT: [[18, 28]],
  BU: [[16, 27]],
  BV: [[15, 27]],
  BW: [[14, 26]],
  BX: [[12, 26]],
  BY: [[10, 26]],
  BZ: [[8, 23]],
  CA: [[7, 22]],
  CB: [[6, 20]],
  CC: [[5, 20]],
  CD: [[4, 19]],
  CE: [[4, 18]],
  CF: [[4, 17]],
  CG: [[4, 16]],
  CH: [[5, 14]],
  CJ: [[7, 11]],
  CK: [[7, 9]],
} as const;

/** A single Topo50 map sheet in a lookup based grid, see {@link createLookupMapSheet} */
export interface LookupSheetDefinition {
  /** Sheet code, eg "CI06" */
  code: string;
  /** Top left point of the sheet, in the grid's CRS */
  origin: Point;
  /** Map scale of the sheet, defaults to 50_000. 1:25k sheets (eg Snares) are 12,000m x 18,000m instead of 24,000m x 36,000m */
  scale?: 50_000 | 25_000;
}

/**
 * Create a map sheet grid from a small, fixed list of sheets (eg the Chatham or offshore islands).
 *
 * Sheets are laid out on the same 24,000m x 36,000m 1:50k grid as the mainland {@link MapSheet},
 * but sheet codes are looked up from `sheets` rather than calculated.
 *
 * @throws if `sheets` is empty
 */
export function createLookupMapSheet(opts: {
  /** Human readable name of this map sheet grid, eg "CITM2000" */
  name: string;
  /** EPSG code of the CRS this map sheet grid is defined in */
  crs: number;
  /** Every sheet in this grid */
  sheets: LookupSheetDefinition[];
}): MapSheetLike {
  const firstSheet = opts.sheets[0];
  if (firstSheet == null) throw new Error(`Map sheet grid "${opts.name}" must have at least one sheet`);

  const byCode = new Map(opts.sheets.map((s) => [s.code, s]));

  /** Top left point of the whole grid: westernmost x and northernmost y of all sheets */
  const origin = {
    x: Math.min(...opts.sheets.map((s) => s.origin.x)),
    y: Math.max(...opts.sheets.map((s) => s.origin.y)),
  };

  /** Two letter prefix used to synthesize codes for points outside the known sheets, eg "CI" */
  const prefix = firstSheet.code.slice(0, 2);

  /** Size of a sheet from its scale: 24,000 x 36,000 at 1:50k, 12,000 x 18,000 at 1:25k */
  function sizeOf(sheet: LookupSheetDefinition): Size {
    const scale = sheet.scale ?? MapSheetTileGridSize;
    return {
      width: (MapSheet.width * scale) / MapSheetTileGridSize,
      height: (MapSheet.height * scale) / MapSheetTileGridSize,
    };
  }

  const mapSheet: MapSheetLike = {
    name: opts.name,
    crs: opts.crs,
    width: MapSheet.width,
    height: MapSheet.height,
    origin,
    gridSizeMax: MapSheetTileGridSize,
    gridSizes: GridSizes,

    getMapTileIndex(fileName) {
      return computeMapTileIndex(fileName, mapSheet);
    },

    offset(sheetCode) {
      const sheet = byCode.get(sheetCode.slice(0, 4));
      if (sheet == null) {
        throw new Error(
          `Unknown map sheet "${sheetCode}" for ${opts.name}; known sheets: ${[...byCode.keys()].join(', ')}`,
        );
      }
      // Copy so callers can't mutate the stored origin
      return { ...sheet.origin };
    },

    sheetCode(x, y) {
      // First sheet whose bounds contain the point wins (so overlapping sheets, eg KI01/KI02, use the earlier one).
      // Left/top edges are inclusive and right/bottom exclusive, same as the mainland grid's Math.floor
      for (const sheet of opts.sheets) {
        const size = sizeOf(sheet);
        if (
          x >= sheet.origin.x &&
          x < sheet.origin.x + size.width &&
          y <= sheet.origin.y &&
          y > sheet.origin.y - size.height
        ) {
          return sheet.code;
        }
      }
      // Not inside any known sheet; synthesize a parseable code for logs from its row/col on a 1:50k grid
      // from the grid origin. Real codes in these grids are always "<prefix>0X" (fewer than 10 sheets), so the
      // tens digit is kept in 1-9 here to guarantee this can never be mistaken for a real sheet by
      // isKnown()/offset() - two different invalid cells can still synthesize the same code, but that's just
      // log-label ambiguity, not a silent mis-tiling risk.
      const col = Math.floor((x - origin.x) / MapSheet.width);
      const row = Math.floor((origin.y - y) / MapSheet.height);
      return `${prefix}${(Math.abs(row) % 9) + 1}${Math.abs(col) % 10}`;
    },

    isKnown(sheet) {
      return byCode.has(sheet.slice(0, 4));
    },

    /** Size of the given sheet (meters), from its scale: 24,000 x 36,000 at 1:50k, 12,000 x 18,000 at 1:25k */
    sheetSize(sheetCode) {
      const sheet = byCode.get(sheetCode.slice(0, 4));
      if (sheet == null) {
        throw new Error(
          `Unknown map sheet "${sheetCode}" for ${opts.name}; known sheets: ${[...byCode.keys()].join(', ')}`,
        );
      }
      return sizeOf(sheet);
    },

    /**
     * Codes of every sheet whose bounds overlap `bbox` [minX, minY, maxX, maxY].
     * Unlike sheetCode this returns all matches, so data in an overlap (eg KI01/KI02) goes to both sheets.
     * Edges are exclusive, so a bbox that only touches a sheet's edge doesn't count.
     */
    sheetsIntersecting(bbox) {
      const sheets: string[] = [];
      for (const sheet of opts.sheets) {
        const size = sizeOf(sheet);
        const left = sheet.origin.x;
        const right = sheet.origin.x + size.width;
        const top = sheet.origin.y;
        const bottom = sheet.origin.y - size.height;
        if (bbox[0] < right && bbox[2] > left && bbox[1] < top && bbox[3] > bottom) {
          sheets.push(sheet.code);
        }
      }
      return sheets;
    },
  };

  return mapSheet;
}

/**
 * EPSG codes of the offshore island projections, not (yet) in @basemaps/geo's EpsgCode
 *
 * @see https://www.linz.govt.nz/guidance/geodetic-system/coordinate-systems-used-new-zealand/projections/new-zealand-offshore-island-projections
 */
export const OffshoreEpsg = {
  /** Auckland Islands TM 2000, also used for the Snares Islands / Tini Heke */
  AucklandIslands: 3788,
  /** Campbell Island TM 2000 */
  CampbellIsland: 3789,
  /** Antipodes Islands TM 2000, also used for the Bounty Islands */
  AntipodesIslands: 3790,
  /** Raoul Island TM 2000, used for the Kermadec Islands */
  RaoulIsland: 3791,
} as const;

/**
 * The six Chatham Islands Topo50 mapsheets (EPSG:3793, NZGD2000 / Chatham Islands TM 2000),
 * laid out on the same 24,000m x 36,000m 1:50k grid as the mainland {@link MapSheet},
 * with a different origin and layout of sheet codes. The following sheet codes are used:
 *
 * +------+------+------+
 * | CI01 | CI02 | CI03 |
 * |      |      |      |
 * +------+------+------+
 *        | CI04 | CI05 |
 *        |      |      |
 *        +------+------+
 *               | CI06 |
 *               |      |
 *               +------+
 *
 * "CI" is one of the mainland NZ grid's three missing row codes (see {@link SheetRanges})
 * as it's reserved for the Chatham Islands map sheets.
 *
 * Reference:
 * https://data.linz.govt.nz/layer/50089-nz-chatham-island-linz-map-sheets-topo-150k/
 */
export const ChathamMapSheetData: LookupSheetDefinition[] = [
  { code: 'CI01', origin: { x: 3_458_000, y: 5_176_000 } }, // Point Somes
  { code: 'CI02', origin: { x: 3_482_000, y: 5_176_000 } }, // Cape Young
  { code: 'CI03', origin: { x: 3_506_000, y: 5_176_000 } }, // Kaingaroa
  { code: 'CI04', origin: { x: 3_482_000, y: 5_140_000 } }, // Waitangi
  { code: 'CI05', origin: { x: 3_506_000, y: 5_140_000 } }, // Owenga
  { code: 'CI06', origin: { x: 3_506_000, y: 5_104_000 } }, // Pitt Island (Rangiauria)
];

/** Chatham Islands map sheet grid (EPSG:3793), see {@link ChathamMapSheetData} */
export const ChathamMapSheet = createLookupMapSheet({
  name: 'CITM2000',
  crs: EpsgCode.Citm2000,
  sheets: ChathamMapSheetData,
});

/**
 * The four Auckland Islands Topo50 mapsheets (EPSG:3788, NZGD2000 / Auckland Islands TM 2000),
 * laid out on the same 24,000m x 36,000m 1:50k grid as the mainland {@link MapSheet},
 * with a different origin and layout of sheet codes. The following sheet codes are used:
 *
 * +------+------+
 * | AK01 | AK02 |
 * |      |      |
 * +------+------+
 * | AK03 | AK04 |
 * |      |      |
 * +------+------+
 *
 * EPSG:3788 is shared with the Snares Islands / Tini Heke ({@link SnaresMapSheetData}), so both go into a single grid
 *
 * Reference:
 * https://data.linz.govt.nz/layer/50950-nz-auckland-island-topo-50-map-sheets/
 */
export const AucklandIslandsMapSheetData: LookupSheetDefinition[] = [
  { code: 'AK01', origin: { x: 3_485_000, y: 4_418_000 } }, // Disappointment Island
  { code: 'AK02', origin: { x: 3_509_000, y: 4_418_000 } }, // Port Ross
  { code: 'AK03', origin: { x: 3_485_000, y: 4_382_000 } }, // Carnley Harbour
  { code: 'AK04', origin: { x: 3_509_000, y: 4_382_000 } }, // Cape Bennett
];

/**
 * The single Snares Islands / Tini Heke Topo25 mapsheet (EPSG:3788, NZGD2000 / Auckland Islands TM 2000),
 * a 1:25k sheet (12,000m x 18,000m), sharing the Auckland Islands' projection and grid
 *
 * Reference:
 * https://data.linz.govt.nz/layer/50887-nz-snares-island-tini-heke-topo-25-map-sheets/
 */
export const SnaresMapSheetData: LookupSheetDefinition[] = [
  { code: 'SI01', origin: { x: 3_536_000, y: 4_686_000 }, scale: 25_000 }, // Snares Islands
];

/** Auckland Islands and Snares Islands / Tini Heke map sheet grid (EPSG:3788), see {@link AucklandIslandsMapSheetData} and {@link SnaresMapSheetData} */
export const AucklandIslandsMapSheet = createLookupMapSheet({
  name: 'AucklandIslandsTM2000',
  crs: OffshoreEpsg.AucklandIslands,
  sheets: [...AucklandIslandsMapSheetData, ...SnaresMapSheetData],
});

/**
 * The single Campbell Island / Motu Ihupuku Topo50 mapsheet (EPSG:3789, NZGD2000 / Campbell Island TM 2000),
 * a standard 24,000m x 36,000m 1:50k sheet.
 *
 * Reference:
 * https://data.linz.govt.nz/layer/50924-nz-campbell-is-motu-ihupuku-topo-50-map-sheets/
 */
export const CampbellMapSheetData: LookupSheetDefinition[] = [{ code: 'CM01', origin: { x: 3_497_000, y: 4_195_000 } }];

/** Campbell Island map sheet grid (EPSG:3789), see {@link CampbellMapSheetData} */
export const CampbellMapSheet = createLookupMapSheet({
  name: 'CampbellTM2000',
  crs: OffshoreEpsg.CampbellIsland,
  sheets: CampbellMapSheetData,
});

/**
 * The Antipodes Island and Bounty Islands Topo25 mapsheets (EPSG:3790, NZGD2000 / Antipodes Islands TM 2000),
 * 1:25k sheets (12,000m x 18,000m), far apart and not aligned to a common grid
 *
 * Reference: NZ Antipodes and Bounty Is Topo 25 Map Sheets, https://data.linz.govt.nz/
 */
export const AntipodesBountyMapSheetData: LookupSheetDefinition[] = [
  { code: 'AI01', origin: { x: 3_478_000, y: 4_503_000 }, scale: 25_000 }, // Antipodes Island
  { code: 'BI01', origin: { x: 3_497_000, y: 4_717_000 }, scale: 25_000 }, // Bounty Islands
];

/** Antipodes and Bounty Islands map sheet grid (EPSG:3790), see {@link AntipodesBountyMapSheetData} */
export const AntipodesIslandsMapSheet = createLookupMapSheet({
  name: 'AntipodesIslandsTM2000',
  crs: OffshoreEpsg.AntipodesIslands,
  sheets: AntipodesBountyMapSheetData,
});

/**
 * The five Kermadec Islands Topo25 mapsheets (EPSG:3791, NZGD2000 / Raoul Island TM 2000),
 * 1:25k sheets (12,000m x 18,000m), scattered rather than on a regular grid.
 *
 * KI02 (Meyer Islands) overlaps KI01 (Raoul Island) by 4,000m, so KI01 is listed first to take
 * priority in the overlap. LDS names it "KI02ptKI01" but tile names only use the first 4 characters.
 *
 * Reference:
 * https://data.linz.govt.nz/layer/50899-nz-kermadec-is-topo-25-map-sheets/
 */
export const KermadecMapSheetData: LookupSheetDefinition[] = [
  { code: 'KI01', origin: { x: 3_501_000, y: 6_771_000 }, scale: 25_000 }, // Raoul Island
  { code: 'KI02', origin: { x: 3_509_000, y: 6_771_000 }, scale: 25_000 }, // Meyer Islands
  { code: 'KI03', origin: { x: 3_454_000, y: 6_664_000 }, scale: 25_000 }, // Macauley Island
  { code: 'KI04', origin: { x: 3_442_000, y: 6_628_000 }, scale: 25_000 }, // Curtis Island
  { code: 'KI05', origin: { x: 3_411_000, y: 6_542_000 }, scale: 25_000 }, // Esperance Rock
];

/** Kermadec Islands map sheet grid (EPSG:3791), see {@link KermadecMapSheetData} */
export const RaoulIslandMapSheet = createLookupMapSheet({
  name: 'RaoulIslandTM2000',
  crs: OffshoreEpsg.RaoulIsland,
  sheets: KermadecMapSheetData,
});

/** Registry of the map sheet grids supported by `tileindex-validate`, keyed by their EPSG code */
export const MapSheetRegistry: Record<number, MapSheetLike> = {
  [MapSheet.crs]: MapSheet,
  [ChathamMapSheet.crs]: ChathamMapSheet,
  [AucklandIslandsMapSheet.crs]: AucklandIslandsMapSheet,
  [CampbellMapSheet.crs]: CampbellMapSheet,
  [AntipodesIslandsMapSheet.crs]: AntipodesIslandsMapSheet,
  [RaoulIslandMapSheet.crs]: RaoulIslandMapSheet,
};

/**
 * Get the map sheet grid to use for a given target EPSG code
 *
 * @throws if the EPSG code is not one of the supported map sheet grids
 */
export function getMapSheet(epsg: number): MapSheetLike {
  const mapSheet = MapSheetRegistry[epsg];
  if (mapSheet == null) {
    throw new Error(
      `Unsupported target EPSG:${epsg}; supported target EPSG codes: ${Object.keys(MapSheetRegistry).join(', ')}`,
    );
  }
  return mapSheet;
}

/**
 * Register a map sheet grid's projection with @basemaps/geo if it isn't already, eg the offshore island
 * projections (EPSG:3788-3791) which are bundled with it but not registered by default.
 *
 * Only grids in {@link MapSheetRegistry} are loaded, so unknown codes still fail in `Projection.get()`
 * rather than being fetched from the internet.
 */
export async function loadProjection(epsg: number): Promise<void> {
  if (MapSheetRegistry[epsg] == null) return;
  await ProjectionLoader.load(epsg);
}
