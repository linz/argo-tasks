import { fsa, FsMemory } from '@chunkd/fs';
import assert from 'node:assert';
import { beforeEach, describe, it } from 'node:test';

import { StrList, Url } from '../../common.ts';
import type { CommandGroupArgs } from '../group.ts';
import { commandGroup } from '../group.ts';

describe('group', () => {
  const memoryFs = new FsMemory();
  beforeEach(() => {
    fsa.register('file:///tmp/group', memoryFs);
    memoryFs.files.clear();
  });
  const defaultValues: CommandGroupArgs = {
    config: undefined,
    verbose: false,
    fromFile: undefined,
    forceOutput: false,
    size: 0,
    groupSize: undefined,
    inputs: [],
  };

  it('should load from a JSON array', async () => {
    await commandGroup.handler({
      ...defaultValues,
      inputs: [await StrList.from(JSON.stringify([1, 2, 3, 4]))],
      forceOutput: true,
      size: 50,
    });
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output.json')), ['000']);
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output/000.json')), [1, 2, 3, 4]);
  });

  it('should load from multiple JSON arrays', async () => {
    const cliArgs: CommandGroupArgs = {
      ...defaultValues,
      inputs: [await StrList.from(JSON.stringify([JSON.stringify([1, 2, 3, 4]), JSON.stringify(['alpha'])]))],
      forceOutput: true,
      size: 3,
    };
    await commandGroup.handler(cliArgs);

    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output.json')), ['000', '001']);
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output/000.json')), [1, 2, 3]);
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output/001.json')), [4, 'alpha']);
  });

  it('should load from strings', async () => {
    await commandGroup.handler({
      ...defaultValues,
      inputs: [
        await StrList.from(JSON.stringify(['s3://foo/bar', JSON.stringify([1, 2, 3, 4]), JSON.stringify(['alpha'])])),
      ],
      forceOutput: true,
      size: 3,
    });
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output.json')), ['000', '001']);
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output/000.json')), ['s3://foo/bar', 1, 2]);
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output/001.json')), [3, 4, 'alpha']);
  });

  it('should load from a file', async () => {
    await fsa.write(fsa.toUrl('/tmp/group/input.json'), Buffer.from(JSON.stringify([1, 2, 3, 4, 5])));

    await commandGroup.handler({
      ...defaultValues,
      inputs: [],
      fromFile: await Url.from('/tmp/group/input.json'),
      forceOutput: true,
      size: 3,
      config: undefined,
      verbose: false,
    });
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output.json')), ['000', '001']);
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output/000.json')), [1, 2, 3]);
    assert.deepEqual(await fsa.readJson(fsa.toUrl('/tmp/group/output/001.json')), [4, 5]);
  });
});

describe('group --group-size', () => {
  const memoryFs = new FsMemory();
  const sourceFs = new FsMemory();
  beforeEach(() => {
    fsa.register('file:///tmp/group', memoryFs);
    fsa.register('memory://source/', sourceFs);
    memoryFs.files.clear();
    sourceFs.files.clear();
  });

  async function item(output: string, ...inputs: [string, number][]): Promise<{ output: string; input: string[] }> {
    for (const [name, size] of inputs) await fsa.write(fsa.toUrl(`memory://source/${name}`), Buffer.alloc(size));
    return { output, input: inputs.map(([name]) => `memory://source/${name}`) };
  }

  async function runGroup(items: unknown[], size: number, groupSize: string): Promise<unknown[][]> {
    await fsa.write(fsa.toUrl('/tmp/group/input.json'), Buffer.from(JSON.stringify(items)));
    await commandGroup.handler({
      config: undefined,
      verbose: false,
      forceOutput: true,
      inputs: [],
      fromFile: await Url.from('/tmp/group/input.json'),
      size,
      groupSize,
    });
    const ids = await fsa.readJson<string[]>(fsa.toUrl('/tmp/group/output.json'));
    return Promise.all(ids.map((id) => fsa.readJson<unknown[]>(fsa.toUrl(`/tmp/group/output/${id}.json`))));
  }

  it('should sum input sizes per item with one listing per folder', async (t) => {
    const a = await item('a', ['x/a1.tiff', 3], ['y/a2.tiff', 3]);
    const b = await item('b', ['x/b.tiff', 4]);
    const c = await item('c', ['y/c.tiff', 4]);
    const details = t.mock.method(sourceFs, 'details');
    assert.deepEqual(await runGroup([a, b, c], 50, '10'), [[a, b], [c]]);
    assert.equal(details.mock.callCount(), 2);
  });

  it('should not list input folders when --group-size is not positive', async (t) => {
    const items = [await item('a', ['a.tiff', 4]), await item('b', ['b.tiff', 4]), await item('c', ['c.tiff', 4])];
    const details = t.mock.method(sourceFs, 'details');
    assert.deepEqual(await runGroup(items, 2, '-1'), [[items[0], items[1]], [items[2]]]);
    assert.deepEqual(await runGroup(items, 2, '0'), [[items[0], items[1]], [items[2]]]);
    assert.equal(details.mock.callCount(), 0);
  });

  it('should count items without sizes towards --size only', async () => {
    const a = await item('a', ['a.tiff', 10]);
    const missing = { output: 'missing', input: ['memory://source/missing.tiff'] };
    assert.deepEqual(await runGroup(['x', a, missing, 'y', 'z'], 3, '10'), [
      ['x', a],
      [missing, 'y', 'z'],
    ]);
  });

  it('should match input sizes when folder names contain spaces and brackets', async (t) => {
    const a = await item('a', ['NZ 10m (2017-2018)/a.tiff', 4]);
    const b = await item('b', ['NZ 10m (2017-2018)/b.tiff', 4]);
    // S3 listings percent-encode brackets, unlike URLs built from the input paths
    const details = sourceFs.details.bind(sourceFs);
    t.mock.method(sourceFs, 'details', async function* (loc: URL, opts?: { recursive?: boolean }) {
      for await (const file of details(loc, opts)) {
        yield { ...file, url: new URL(file.url.href.replaceAll('(', '%28').replaceAll(')', '%29')) };
      }
    });
    assert.deepEqual(await runGroup([a, b], 50, '4'), [[a], [b]]);
  });

  it('should match input sizes when file names contain a literal %', async (t) => {
    const a = await item('a', ['x/100%complete.tiff', 4]);
    const b = await item('b', ['x/b.tiff', 4]);
    // S3 listings percent-encode a literal % as %25
    const details = sourceFs.details.bind(sourceFs);
    t.mock.method(sourceFs, 'details', async function* (loc: URL, opts?: { recursive?: boolean }) {
      for await (const file of details(loc, opts)) {
        yield { ...file, url: new URL(file.url.href.replace('100%complete', '100%25complete')) };
      }
    });
    assert.deepEqual(await runGroup([a, b], 50, '4'), [[a], [b]]);
  });

  it('should fail when no item has input file sizes', async () => {
    const missing = { output: 'missing', input: ['memory://source/missing.tiff'] };
    await assert.rejects(runGroup(['a', missing, 'b'], 2, '10'), /no input file sizes found/);
  });
});
