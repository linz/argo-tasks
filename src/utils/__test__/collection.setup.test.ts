import { fsa, FsMemory } from '@chunkd/fs';
import assert from 'node:assert';
import { afterEach, before, describe, it } from 'node:test';

import { loadPublishedCollection } from '../collection.setup.ts';

describe('loadPublishedCollection', () => {
  const mem = new FsMemory();
  const folder = fsa.toUrl('memory://nz-elevation/auckland/auckland_2023/pc/2193/');
  const location = new URL('collection.json', folder);
  const collection = { id: 'abc', 'linz:slug': 'auckland_2023', 'linz:geospatial_category': 'point-cloud' };

  before(() => {
    fsa.register('memory://', mem);
  });

  afterEach(() => {
    mem.files.clear();
  });

  it('should load from a folder or a collection.json', async () => {
    await fsa.write(location, JSON.stringify(collection));
    for (const odrUrl of [folder, location]) {
      const published = await loadPublishedCollection(odrUrl, 'point-cloud');
      assert.equal(published.collection.id, 'abc');
      assert.equal(published.location.href, location.href);
    }
  });

  it('should fail for a missing collection', async () => {
    await assert.rejects(loadPublishedCollection(folder, 'point-cloud'), { code: 404 });
  });

  it('should fail for an invalid slug', async () => {
    await fsa.write(location, JSON.stringify({ ...collection, 'linz:slug': 'Auckland 2023' }));
    await assert.rejects(loadPublishedCollection(folder, 'point-cloud'), { message: 'Invalid slug: Auckland 2023.' });
  });
});
