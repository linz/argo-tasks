import { removeDiacritics } from '../../utils/slugify.ts';

/**
 * `linz:region` of the organisations that own or supply flood models,
 * keyed by `organisationKey()`, which also matches MCERT's upload folder names
 */
export const OrganisationRegions: Readonly<Record<string, string>> = {
  auckland_council: 'auckland',
  bay_of_plenty_regional_council: 'bay-of-plenty',
  carterton_district_council: 'wellington',
  christchurch_city_council: 'canterbury',
  environment_canterbury: 'canterbury',
  environment_southland: 'southland',
  gisborne_district_council: 'gisborne',
  greater_wellington_regional_council: 'wellington',
  hamilton_city_council: 'waikato',
  hauraki_district_council: 'waikato',
  hawkes_bay_regional_council: 'hawkes-bay',
  horizons_regional_council: 'manawatu-whanganui',
  hurunui_district_council: 'canterbury',
  hutt_city_council: 'wellington',
  marlborough_district_council: 'marlborough',
  nelson_city_council: 'nelson',
  northland_regional_council: 'northland',
  otago_regional_council: 'otago',
  porirua_city_council: 'wellington',
  rotorua_lakes_council: 'bay-of-plenty',
  southland_district_council: 'southland',
  taranaki_regional_council: 'taranaki',
  tasman_district_council: 'tasman',
  tauranga_city_council: 'bay-of-plenty',
  thames_coromandel_district_council: 'waikato',
  upper_hutt_city_council: 'wellington',
  waikato_regional_council: 'waikato',
  waipa_district_council: 'waikato',
  wellington_city_council: 'wellington',
  wellington_water: 'wellington',
  west_coast_regional_council: 'west-coast',
};

export const ApprovedForPublication = 'approved_for_publication';

/** An MCERT output of a modelling project */
export interface FloodModelOutput {
  /** `declaration_id`, the output's file name */
  id: string;
  /** MCERT upload folder, e.g. `wellington_water` */
  folder: string;
  /** `owned_by_organisation` from the harmonisation log, e.g. `Hutt City Council` */
  owner?: string | null;
  /** `publication_state` from the harmonisation log, e.g. `approved_for_publication` */
  publicationState?: string | null;
  /** `licence_type` from the harmonisation log, e.g. `CC-BY-4.0` */
  licence?: string | null;
}

/** Outputs whose `publication_state` is not `approved_for_publication` */
export function getUnapproved(outputs: FloodModelOutput[]): FloodModelOutput[] {
  return outputs.filter((output) => output.publicationState !== ApprovedForPublication);
}

export const OpenLicences: readonly string[] = ['CC0-1.0', 'CC-BY-4.0', 'OGL-UK-3.0'];

/** Outputs whose `licence_type` is not one of `OpenLicences` */
export function getNotOpenLicence(outputs: FloodModelOutput[]): FloodModelOutput[] {
  return outputs.filter((output) => output.licence == null || !OpenLicences.includes(output.licence));
}

/**
 * Key of an organisation name in `OrganisationRegions`.
 *
 * @example organisationKey("Thames-Coromandel District Council") // "thames_coromandel_district_council"
 */
export function organisationKey(name: string): string {
  return removeDiacritics(name)
    .toLowerCase()
    .replaceAll("'", '')
    .replaceAll(/[^a-z0-9]+/g, '_')
    .replaceAll(/^_|_$/g, '');
}

function regionOf(name: string | null | undefined): string | undefined {
  if (name == null || name.trim() === '') return undefined;
  return OrganisationRegions[organisationKey(name)];
}

/**
 * Get the `linz:region` of a modelling project from the owner of each output, else from its upload folder.
 *
 * @throws if an output has no region, or the outputs are in more than one region
 */
export function getRegion(outputs: Pick<FloodModelOutput, 'folder' | 'owner'>[]): string {
  const regions = new Set<string>();
  for (const output of outputs) {
    const region = regionOf(output.owner) ?? regionOf(output.folder);
    if (region == null) {
      throw new Error(
        `No region for owner "${output.owner ?? ''}" in folder "${output.folder}": add it to OrganisationRegions or pass --region`,
      );
    }
    regions.add(region);
  }
  if (regions.size !== 1) {
    throw new Error(`Expected one region, found [${[...regions].sort().join(', ')}]: pass --region`);
  }
  return [...regions][0] as string;
}

const MaxDescriptionWords = 5;
const GenericWords: ReadonlySet<string> = new Set([
  'aep',
  'and',
  'assessment',
  'build',
  'delivered',
  'fhm',
  'flood',
  'flooding',
  'floods',
  'for',
  'hazard',
  'hazards',
  'hydraulic',
  'investigation',
  'mapping',
  'model',
  'modeling',
  'modelling',
  'models',
  'project',
  'rapid',
  'regionwide',
  'report',
  'results',
  'study',
  'supplied',
  'the',
]);
const Months = 'january|february|march|april|may|june|july|august|september|october|november|december';
const DroppedWord = /^((19|20)\d{2}|v\d+|(build|delivered)\d+|[12]d)$/;
const ReportTitle = /^.*\breport\s*:/;
const Bracketed = /\([^)]*\)|\[[^\]]*\]/g;
const MonthYear = new RegExp(`\\b(${Months})\\s+(19|20)\\d{2}\\b`, 'g');
const Percentage = /\d+(\.\d+)?\s*%/g;
const WordSeparator = /[^\p{L}\p{N}-]+/u;

function isDropped(word: string): boolean {
  const ascii = removeDiacritics(word);
  return GenericWords.has(ascii) || DroppedWord.test(ascii);
}

function titleCase(word: string): string {
  return word
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('-');
}

/**
 * Make a `linz:geographic_description` from a modelling project name.
 *
 * Drops report titles, bracketed text, dates, versions, percentages and generic words,
 * then keeps the first five words in title case. A hyphenated word, e.g. `run-up`, counts as one word.
 *
 * @example descriptionFromProjectName("Example River and Stopbank Model") // "Example River Stopbank"
 * @example descriptionFromProjectName("Waitōtara River") // "Waitōtara River"
 * @throws if no word is left
 */
export function descriptionFromProjectName(name: string): string {
  const text = name
    .normalize('NFC')
    .toLowerCase()
    .replace(ReportTitle, ' ')
    .replaceAll(Bracketed, ' ')
    .replaceAll(MonthYear, ' ')
    .replaceAll(Percentage, ' ');
  const words = text
    .split(WordSeparator)
    .map((word) => word.replaceAll(/-+/g, '-').replaceAll(/^-|-$/g, ''))
    .filter((word) => word !== '' && !isDropped(word));
  if (words.length === 0) {
    throw new Error(
      `No geographic description left from modelling project name "${name}": pass --geographic-description`,
    );
  }
  return words.slice(0, MaxDescriptionWords).map(titleCase).join(' ');
}
