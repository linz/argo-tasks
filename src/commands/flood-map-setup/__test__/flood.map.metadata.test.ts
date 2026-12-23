import assert from 'node:assert';
import { describe, it } from 'node:test';

import { slugify } from '../../../utils/slugify.ts';
import {
  descriptionFromProjectName,
  getOtherLicence,
  getRegion,
  getUnapproved,
  organisationKey,
} from '../flood.map.metadata.ts';

describe('organisationKey', () => {
  const cases: [string, string][] = [
    ['Wellington City Council', 'wellington_city_council'],
    ['Thames-Coromandel District Council', 'thames_coromandel_district_council'],
    ['Waipā District Council', 'waipa_district_council'],
    ["Hawke's Bay Regional Council", 'hawkes_bay_regional_council'],
    ['wellington_water', 'wellington_water'],
  ];
  for (const [name, key] of cases) {
    it(`should key "${name}"`, () => {
      assert.equal(organisationKey(name), key);
    });
  }
});

describe('getUnapproved', () => {
  it('should keep outputs not approved for publication', () => {
    const outputs = [
      { id: 'a', folder: 'f', publicationState: 'approved_for_publication' },
      { id: 'b', folder: 'f', publicationState: 'awaiting_council_review' },
      { id: 'c', folder: 'f', publicationState: null },
      { id: 'd', folder: 'f' },
    ];
    assert.deepEqual(
      getUnapproved(outputs).map((output) => output.id),
      ['b', 'c', 'd'],
    );
  });
});

describe('getOtherLicence', () => {
  it('should keep outputs not licensed CC-BY-4.0', () => {
    const outputs = [
      { id: 'a', folder: 'f', licence: 'CC-BY-4.0' },
      { id: 'b', folder: 'f', licence: 'CC0-1.0' },
      { id: 'c', folder: 'f', licence: 'OGL-UK-3.0' },
      { id: 'd', folder: 'f', licence: 'UNKNOWN' },
      { id: 'e', folder: 'f', licence: 'CUSTOM' },
      { id: 'f', folder: 'f', licence: null },
      { id: 'g', folder: 'f' },
    ];
    assert.deepEqual(
      getOtherLicence(outputs).map((output) => output.id),
      ['b', 'c', 'd', 'e', 'f', 'g'],
    );
  });
});

describe('getRegion', () => {
  it('should prefer the owner over the folder', () => {
    assert.equal(getRegion([{ folder: 'nelson_city_council', owner: 'Hutt City Council' }]), 'wellington');
  });

  it('should fall back to the folder without an owner', () => {
    assert.equal(getRegion([{ folder: 'marlborough_district_council', owner: null }]), 'marlborough');
    assert.equal(getRegion([{ folder: 'tasman_district_council', owner: ' ' }]), 'tasman');
    assert.equal(getRegion([{ folder: 'tauranga_city_council', owner: '' }]), 'bay-of-plenty');
  });

  it('should fall back to the folder for an owner without a region', () => {
    assert.equal(getRegion([{ folder: 'west_coast_regional_council', owner: 'NIWA' }]), 'west-coast');
  });

  it('should keep one region for several outputs', () => {
    const outputs = [
      { folder: 'wellington_water', owner: 'Porirua City Council' },
      { folder: 'wellington_water', owner: 'Upper Hutt City Council' },
    ];
    assert.equal(getRegion(outputs), 'wellington');
  });

  it('should fail without a region', () => {
    assert.throws(() => getRegion([{ folder: 'example_consulting', owner: 'Example Consulting' }]), {
      message:
        'No region for owner "Example Consulting" in folder "example_consulting": add it to OrganisationRegions or pass --region',
    });
  });

  it('should fail for more than one region', () => {
    const outputs = [
      { folder: 'nelson_city_council', owner: null },
      { folder: 'tasman_district_council', owner: null },
    ];
    assert.throws(() => getRegion(outputs), { message: 'Expected one region, found [nelson, tasman]: pass --region' });
  });

  it('should fail without outputs', () => {
    assert.throws(() => getRegion([]), { message: 'Expected one region, found []: pass --region' });
  });
});

describe('descriptionFromProjectName', () => {
  const slugs: [string, string][] = [
    ['Waitara River', 'waitara-river'],
    ['Example Town Stormwater Modelling', 'example-town-stormwater'],
    ['Example River Flood Modelling and Hazard Mapping', 'example-river'],
    ['Sampletown 1D/2D Hydraulic modelling', 'sampletown'],
    ['Sample River flood model - 2023', 'sample-river'],
    ['Sampletown Stormwater model — delivered2018 build006', 'sampletown-stormwater'],
    ['Sampletown CBD v015 delivered results', 'sampletown-cbd'],
    ['Sample Stormwater Catchment Model Build [AB_ID00001]', 'sample-stormwater-catchment'],
    ['Catchment 9 Stormwater Model (being replaced by Example Model)', 'catchment-9-stormwater'],
    [
      '1% AEP Example Stormwater Flood Modelling - Scenario Sample Climate',
      'example-stormwater-scenario-sample-climate',
    ],
    ['Upper March Flood Investigation', 'upper-march'],
    ['Regionwide Project Bay of Examples Coast Catchment', 'bay-of-examples-coast-catchment'],
    ['Coastal wave run-up modelling - Sample Road - XBeach-NH December 2024', 'coastal-wave-run-up-sample-road'],
    ['Mid-Example River Flood Modelling', 'mid-example-river'],
    ['Waitōtara River', 'waitotara-river'],
    ['Karamea River UPDATED Flood Modelling', 'karamea-river-updated'],
    [
      'Technical Report: Coastal Inundation Modelling for Northern Example Harbour',
      'coastal-inundation-northern-example-harbour',
    ],
    ['Hangatāhua/Stony River,', 'hangatahua-stony-river'],
    ['One Two Three Four Five Six', 'one-two-three-four-five'],
  ];
  for (const [name, slug] of slugs) {
    it(`should slug "${name}"`, () => {
      assert.equal(slugify(descriptionFromProjectName(name)), slug);
    });
  }

  it('should title case and keep macrons', () => {
    assert.equal(descriptionFromProjectName('Example River and Stopbank Model'), 'Example River Stopbank');
    assert.equal(descriptionFromProjectName('Waitōtara River'), 'Waitōtara River');
    assert.equal(
      descriptionFromProjectName('Coastal wave run-up modelling - Sample Road - XBeach-NH December 2024'),
      'Coastal Wave Run-Up Sample Road',
    );
  });

  it('should fail without words', () => {
    assert.throws(() => descriptionFromProjectName('Flood Model 2024'), {
      message:
        'No geographic description left from modelling project name "Flood Model 2024": pass --geographic-description',
    });
  });
});
