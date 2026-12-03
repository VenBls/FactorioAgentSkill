import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { encodeBlueprint } from '../lib/blueprint.mjs';
import { createBlueprintLibrary } from '../lib/library.mjs';

const blueprint = {
  blueprint: {
    item: 'blueprint',
    label: '测试工位',
    entities: [
      {
        name: 'assembling-machine-3',
        position: { x: 0.5, y: 0.5 },
        quality: 'rare',
        items: [{ id: { name: 'speed-module-3', quality: 'rare' }, items: { in_inventory: [{ stack: 0 }, { stack: 1, count: 2 }] } }],
      },
      { name: 'long-handed-inserter', position: { x: -0.5, y: 2.5 }, items: { coal: 2 } },
    ],
    tiles: [{ name: 'concrete', position: { x: 3, y: 0 } }],
  },
};
const examplePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5iAAAAAASUVORK5CYII=', 'base64');

async function testLibrary(t) {
  const directory = await mkdtemp(join(tmpdir(), 'factorio-agent-library-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  return { directory, library: createBlueprintLibrary(directory) };
}

test('blueprint book counts include tiles and quality item requests, with per-page footprint estimates', async (t) => {
  const { library } = await testLibrary(t);
  const entry = await library.add({
    key: 'nested',
    blueprint: {
      blueprint_book: {
        blueprints: [{ index: 3, blueprint_book: { blueprints: [blueprint] } }],
      },
    },
  });
  assert.deepEqual(entry.pageFootprints, [{
    path: [3, 0], label: '测试工位', dimensions: { width: 5, height: 3, basis: 'occupied-positions' },
  }]);
  assert.equal(entry.dimensions, null);
  assert.equal(entry.materialsSource, 'blueprint-counts');
  assert.deepEqual(entry.materials, [
    { name: 'assembling-machine-3', kind: 'entity', quality: 'rare', count: 1 },
    { name: 'long-handed-inserter', kind: 'entity', count: 1 },
    { name: 'coal', kind: 'item', count: 2 },
    { name: 'speed-module-3', kind: 'item', quality: 'rare', count: 3 },
    { name: 'concrete', kind: 'tile', count: 1 },
  ]);
  assert.deepEqual(entry.completeness, { ready: false, missing: ['thumbnail', 'designReasoning', 'notes'] });
});

test('revision edits preserve history and share only artwork for the same blueprint', async (t) => {
  const { directory, library } = await testLibrary(t);
  const added = await library.add({ key: 'test-cell', blueprint });
  assert.equal(await library.getThumbnail(added.id), null);
  await assert.rejects(library.setThumbnail(added.id, { bytes: Buffer.from('not png') }), /PNG/);
  const rendered = await library.setThumbnail(added.id, { bytes: examplePng });
  assert.equal(rendered.thumbnail.url, '/api/v1/library/' + added.id + '/thumbnail');
  assert.equal(rendered.thumbnail.width, 1);
  assert.equal(rendered.thumbnail.height, 1);
  const edited = await library.update(added.id, {
    designReasoning: '直插和并排复制。',
    notes: '独立供料。',
    sourcePath: 'examples/factory/build.mjs',
    materials: [{ name: 'assembling-machine-3', quality: 'rare', count: 1 }],
    dimensions: { width: 9, height: 10 },
    flows: { inputs: [{ name: 'iron-plate', kind: 'item', label: '铁板', perMinute: 60, supplyPerMinute: 64 }],
      outputs: [{ name: 'iron-gear-wheel', kind: 'item', perMinute: 30, measuredPerMinute: 29.9 }] },
  });
  assert.equal(edited.previousId, added.id);
  assert.equal(edited.materialsSource, 'provided');
  assert.equal(edited.dimensions.basis, 'provided');
  assert.equal(edited.dimensions.width, 9);
  assert.deepEqual(edited.completeness, { ready: true, missing: [] });
  assert.deepEqual((await createBlueprintLibrary(directory).getThumbnail(edited.id)).bytes, examplePng);
  assert.equal((await library.get(added.id)).designReasoning, '');
  assert.equal((await library.update(edited.id, { notes: '独立供料。' })).id, edited.id);
  assert.equal((await library.list({ q: '直插' }))[0].id, edited.id);
  assert.equal((await library.list({ q: 'factory/build' }))[0].id, edited.id);
  const { flows } = (await library.list({ q: '铁板' }))[0];
  assert.equal(flows.inputs[0].supplyPerMinute, 64);
  assert.equal(flows.outputs[0].measuredPerMinute, 29.9);
  await assert.rejects(library.update(edited.id, { sourcePath: '../outside' }), /repository-relative/);
  await assert.rejects(library.update(edited.id, { materials: [{ name: 'iron', count: 0 }] }), /positive integer/);
  await assert.rejects(library.update(edited.id, { flows: { inputs: [], outputs: [{ name: 'lab', kind: 'research', perMinute: 0 }] } }), /positive perMinute/);
  assert.equal((await library.update(edited.id, { flows: null })).flows, undefined);

  const changed = await library.update(edited.id, { blueprint: { blueprint: { item: 'blueprint', tiles: blueprint.blueprint.tiles } } });
  assert.equal(changed.thumbnail, null);
  assert.equal(changed.materialsSource, 'blueprint-counts');
  assert.equal(changed.dimensions.width, 1);
  assert.equal(changed.flows, undefined);
  assert.equal(await library.remove(edited.id), true);
  assert.equal(await library.get(edited.id), null);
  assert.equal(await library.getThumbnail(edited.id), null);
  assert.equal(await library.update(edited.id, {}), null);
  assert.equal(await library.remove(edited.id), false);
  assert.deepEqual((await library.getThumbnail(added.id)).bytes, examplePng);
});

test('legacy revision IDs and files remain readable and users can create a new revision', async (t) => {
  const { directory, library } = await testLibrary(t);
  const exchange = encodeBlueprint(blueprint);
  const record = { key: 'prior', label: '测试工位', notes: '', tags: [], blueprint: exchange };
  const id = createHash('sha256').update(JSON.stringify([record.key, exchange, record.label, record.notes, record.tags])).digest('hex');
  const legacy = { id, ...record, kind: 'blueprint', blueprintSha256: createHash('sha256').update(exchange).digest('hex') };
  legacy.createdAt = '2026-01-01T00:00:00.000Z';
  await writeFile(join(directory, id + '.json'), JSON.stringify(legacy));
  assert.equal((await library.add({ key: 'prior', blueprint })).id, id);
  assert.equal((await library.get(id)).dimensions.width, 5);
  assert.equal((await library.get(id)).designReasoning, '');
  const updated = await library.update(id, { notes: '初次整理' });
  assert.equal(updated.previousId, id);
  assert.equal((await library.list({ key: 'prior' })).length, 2);
});
