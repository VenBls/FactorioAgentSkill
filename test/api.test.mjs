import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBlueprintLibrary } from '../lib/index.mjs';
import { createPrototypeCatalog } from '../lib/prototype-catalog.mjs';
import { createFactorioAgentServer } from '../server.mjs';

const example = (name) => readFile(new URL(`../examples/${name}`, import.meta.url), 'utf8');
const compact = JSON.parse(await example('compact-assembly.json'));
const book = await example('r12/robot-district-book.txt');

test('local HTTP workflow compiles, inspects, stores and retrieves revisions', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'factorio-agent-api-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const server = createFactorioAgentServer({ library: createBlueprintLibrary(directory), validate: null, renderThumbnail: null });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function get(path, expected = 200) {
    const response = await fetch(base + path);
    assert.equal(response.status, expected);
    return response;
  }
  async function api(path, body, expected = 200) {
    const response = await fetch(base + '/api/v1/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, expected);
    return response.json();
  }
  const metadata = await (await get('/openapi.json')).json();
  assert.equal(metadata.paths['/api/v1/designs'].post.operationId, 'designBlueprint');
  assert.equal(metadata.paths['/api/v1/blueprints/validate'].post.operationId, 'validateBlueprintOnServer');
  assert.equal(await (await get('/examples/compact-assembly.json')).text(), await example('compact-assembly.json'));
  assert.match(await (await get('/')).text(), /工作台/);
  assert.match(await (await get('/design-principles.html')).text(), /一页一个单元/);
  const design = await api('designs', compact);
  assert.equal(design.inspection.entityCount, 6);
  assert.equal(design.production.imports['iron-plate'], 120);
  assert.equal(design.production.processes[0].installedCount, 1);
  const encoded = await api('blueprints/encode', { document: design.document });
  assert.equal(encoded.blueprint, design.blueprint);
  assert.deepEqual((await api('blueprints/decode', encoded)).document, design.document);
  assert.equal((await api('blueprints/inspect', { blueprint: book })).inspection.entries.length, 2);
  assert.equal((await api('production/analyze', JSON.parse(await example('r12-production.json')))).outputs['logistic-robot'], 12);
  const rail = await api('logistics/analyze', JSON.parse(await example('rail-logistics.json')));
  assert.equal(rail.stations[0].requiredTrackTiles, 36);
  assert.equal(rail.stations[1].buffers['iron-ore'].inboundAtOrBelow, 6_000);
  assert.equal(rail.stations[3].buffers['iron-plate'].outboundAtOrAbove, 3_600);

  assert.deepEqual(await (await get('/api/v1/library')).json(), { entries: [] });
  const input = { key: 'factory', blueprint: design.blueprint, tags: ['制造', '原版'] };
  const [first, duplicate] = await Promise.all([api('library', input), api('library', input)]);
  assert.equal(duplicate.entry.id, first.entry.id);
  assert.equal(duplicate.entry.createdAt, first.entry.createdAt);
  const second = await api('library', { key: 'factory', blueprint: book, tags: ['物流'] });
  assert.notEqual(second.entry.id, first.entry.id);
  assert.equal(second.entry.blueprints, 2);
  const list = await (await get('/api/v1/library?key=factory')).json();
  assert.equal(list.entries.length, 2);
  assert.equal(Object.hasOwn(list.entries[0], 'blueprint'), false);
  assert.equal((await (await get('/api/v1/library?q=' + encodeURIComponent('制造'))).json()).entries[0].id, first.entry.id);
  assert.equal((await (await get('/api/v1/library/' + first.entry.id)).json()).entry.blueprint, design.blueprint);
  assert.equal((await createBlueprintLibrary(directory).get(second.entry.id)).blueprint, book.trim());
  assert.equal((await api('library', { key: '../world', blueprint: book }, 400)).error.code, 'invalid_input');
  assert.equal((await api('library', { key: 'bad-data', blueprint: '0AAAAAAAA' }, 400)).error.code, 'invalid_input');
  assert.equal((await api('designs', {}, 400)).error.code, 'invalid_input');
  assert.equal((await api('blueprints/validate', { blueprint: design.blueprint }, 503)).error.code, 'validation_not_configured');
  await get('/api/v1/library/' + 'f'.repeat(64), 404);
  await get('/api/v1/designs', 405);
  assert.equal((await fetch(base + '/api/v1/library', { headers: { Origin: 'https://example.com' } })).status, 403);
});

test('AI and library endpoints use the configured deployment, track template revisions, and serve the stored PNG', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'factorio-agent-catalog-api-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const library = createBlueprintLibrary(directory);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jFpQAAAAASUVORK5CYII=', 'base64');
  const gameData = join(directory, 'data');
  const locale = join(gameData, 'base', 'locale', 'zh-CN');
  const graphics = join(gameData, 'base', 'graphics', 'icons');
  await mkdir(locale, { recursive: true });
  await mkdir(graphics, { recursive: true });
  await writeFile(join(locale, 'base.cfg'), '[item-name]\niron-plate=铁板\n');
  await writeFile(join(graphics, 'iron-plate.png'), png);
  const calls = [];
  const server = createFactorioAgentServer({
    library,
    prototypes: createPrototypeCatalog({ directory: gameData, dump: null }),
    validate: async (spec) => {
      calls.push({ validate: spec });
      return { pass: true, execution: 'server-headless', engineVersion: '2.1.25', game: spec.game };
    },
    renderThumbnail: async (blueprint) => {
      calls.push({ render: blueprint });
      return { bytes: png, width: 1, height: 1, contentType: 'image/png' };
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/v1`;
  async function request(path, method = 'GET', body) {
    return fetch(endpoint + path, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  }
  const health = await (await request('/health')).json();
  assert.deepEqual(health.capabilities, { serverValidation: true, remoteThumbnail: true });
  const prototypes = [{ kind: 'item', name: 'iron-plate' }, { kind: 'fluid', name: 'missing-fluid' }];
  const lookup = await request('/prototypes/lookup', 'POST', { prototypes });
  const { entries: [iron, ...missing] } = await lookup.json();
  assert.equal(iron.label, '铁板');
  assert.deepEqual(missing, []);
  const icon = await fetch(new URL(iron.iconUrl, endpoint));
  assert.equal(icon.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await icon.arrayBuffer()), png);
  const { blueprint } = await (await request('/designs', 'POST', compact)).json();
  const add = await request('/library', 'POST', {
    key: 'shared-assembler', blueprint, notes: '输入铁板并接电', designReasoning: '共用相邻的接料带',
    sourcePath: 'examples/compact-assembly.json', dimensions: { width: 5, height: 5 },
    flows: { inputs: [{ name: 'iron-plate', kind: 'item', perMinute: 120 }],
      outputs: [{ name: 'iron-gear-wheel', kind: 'item', perMinute: 60 }] },
  });
  assert.equal(add.status, 200);
  const { entry } = await add.json();
  assert.equal((await (await request('/library')).json()).entries[0].flows.outputs[0].perMinute, 60);
  const revision = `/library/${entry.id}`;
  assert.deepEqual(entry.completeness.missing, ['thumbnail']);
  assert.equal(calls.length, 0);
  assert.equal((await request(`${revision}/thumbnail`)).status, 404);

  const rendered = await request(`${revision}/thumbnail`, 'POST');
  assert.equal(rendered.status, 200);
  const { entry: ready } = await rendered.json();
  assert.equal(ready.completeness.ready, true);
  assert.deepEqual(calls, [{ render: blueprint }]);
  assert.equal(ready.thumbnail.blueprintSha256, ready.blueprintSha256);
  const exported = await request(`${revision}/thumbnail`);
  assert.equal(exported.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await exported.arrayBuffer()), png);
  const head = await request(`${revision}/thumbnail`, 'HEAD');
  assert.equal(Number(head.headers.get('content-length')), png.length);
  assert.equal((await head.arrayBuffer()).byteLength, 0);

  const validation = await request('/blueprints/validate', 'POST', { blueprint, game: 'space-age', host: 'ignored', script: 'ignored' });
  assert.equal(validation.status, 200);
  assert.equal((await validation.json()).engineVersion, '2.1.25');
  assert.deepEqual(calls.at(-1).validate, { blueprint, game: 'space-age' });
  const change = await request(revision, 'PATCH', { notes: '接上铁板和输出带' });
  const { entry: next } = await change.json();
  assert.equal(change.status, 200);
  assert.notEqual(next.id, ready.id);
  assert.equal(next.previousId, ready.id);
  assert.equal(next.completeness.ready, true);
  assert.equal((await (await request(revision)).json()).entry.notes, '输入铁板并接电');
  assert.equal((await request(`/library/${next.id}`, 'DELETE')).status, 204);
  assert.equal((await request(`/library/${next.id}`)).status, 404);
  assert.equal((await request(revision)).status, 200);
});
