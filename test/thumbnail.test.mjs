import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { decodeBlueprint, encodeBlueprint } from '../lib/blueprint.mjs';
import { createThumbnailRenderer, inspectThumbnail } from '../lib/thumbnail.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jFpQAAAAASUVORK5CYII=', 'base64');
const tooWide = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAA8EAAAABCAYAAAD+SKwpAAAAGklEQVR4nO3BAQEAAACCIP+vbkhAAQAAwIkBDwUAAY8vWPAAAAAASUVORK5CYII=', 'base64');
const page = { blueprint: { item: 'blueprint', label: 'test belt', entities: [
  { entity_number: 1, name: 'transport-belt', position: { x: 0.5, y: 0.5 } },
] } };

test('calls an FBSR-style remote HTTP renderer and reads its PNG', async (t) => {
  let request;
  const host = createServer(async (incoming, outgoing) => {
    const parts = [];
    for await (const part of incoming) parts.push(part);
    request = { url: incoming.url, method: incoming.method, headers: incoming.headers,
      payload: JSON.parse(Buffer.concat(parts)) };
    outgoing.writeHead(200, { 'Content-Type': 'image/png' });
    outgoing.end(png);
  });
  host.listen(0, '127.0.0.1');
  await once(host, 'listening');
  t.after(() => new Promise((resolve) => host.close(resolve)));

  const render = createThumbnailRenderer({ endpoint: `http://127.0.0.1:${host.address().port}/blueprint`, token: 'fixture-token' });
  const book = { blueprint_book: { item: 'blueprint-book', active_index: 9, blueprints: [
    { index: 0, blueprint: { item: 'blueprint', label: 'first page' } },
    { index: 9, ...page },
  ] } };
  const result = await render(encodeBlueprint(book));
  assert.equal(request.url, '/blueprint');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.authorization, 'Bearer fixture-token');
  assert.equal(request.headers.accept, 'image/png');
  assert.equal(request.payload['return-single-image'], true);
  assert.deepEqual(decodeBlueprint(request.payload.blueprint), page);
  assert.deepEqual(result, { bytes: png, width: 1, height: 1, contentType: 'image/png' });
});

test('rejects unexpected renderer responses and bounds uploaded PNG metadata', async () => {
  assert.equal(createThumbnailRenderer({ endpoint: '' }), null);
  assert.throws(() => createThumbnailRenderer({ endpoint: 'file:///renderer' }), TypeError);
  const oversized = Buffer.from(png);
  oversized.writeUInt32BE(16_385, 16);
  assert.throws(() => inspectThumbnail(oversized), { code: 'renderer_response' });
  assert.throws(() => inspectThumbnail(png.subarray(0, png.length - 1)), { code: 'renderer_response' });

  const render = createThumbnailRenderer({ endpoint: 'https://render.example/blueprint', fetchImpl: async (_url, options) => {
    assert.equal(options.redirect, 'error');
    return new Response(png, { headers: { 'Content-Type': 'image/jpeg' } });
  } });
  await assert.rejects(render(page), { code: 'renderer_response' });
  await assert.rejects(render({ upgrade_planner: { item: 'upgrade-planner' } }), { code: 'renderer_input' });
});

test('requires new thumbnails to fit the requested 960 pixel edges', async () => {
  assert.deepEqual(inspectThumbnail(tooWide), { width: 961, height: 1, contentType: 'image/png' });
  const render = createThumbnailRenderer({ endpoint: 'https://render.example/blueprint', fetchImpl: async () =>
    new Response(tooWide, { headers: { 'Content-Type': 'image/png' } }) });
  await assert.rejects(render(page), { code: 'renderer_response', message: /961×1.*960 px/ });
});
