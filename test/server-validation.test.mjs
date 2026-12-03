import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { encodeBlueprint } from '../lib/blueprint.mjs';
import { createServerValidator } from '../lib/server-validation.mjs';

const document = {
  blueprint: {
    item: 'blueprint',
    label: 'Server validation fixture ]] $(ignored)',
    entities: [{ entity_number: 1, name: 'transport-belt', position: { x: 0.5, y: 0.5 }, direction: 4 }],
  },
};
const blueprint = encodeBlueprint(document);
const version = 'Version: 2.1.25 (build 99999, linux64, headless)';
const reply = (pass) => version + '\n' + (pass ? 0 : 1) + '\n' + JSON.stringify({ pass, stage: 'placement', builtEntities: pass ? 1 : 0 });

test('server validation sends fixed isolated files over SSH and binds evidence to the exchange string', async () => {
  const env = {
    FACTORIO_VALIDATION_SSH: 'validator@192.0.2.1',
    FACTORIO_VALIDATION_CONTAINER: 'factorio-test',
  };
  const validate = createServerValidator({ env, run: async (command, args, stdin) => {
    assert.equal(command, 'ssh');
    assert.deepEqual(args.slice(-7), ['validator@192.0.2.1', 'docker', 'exec', '-i', 'factorio-test', '/bin/sh', '-s']);
    assert.ok(args.includes('StrictHostKeyChecking=yes'));
    assert.match(stdin, /mktemp -d \/tmp\/factorio-agent-validation/);
    assert.match(stdin, /--test-scenario codex-blueprint/);
    assert.doesNotMatch(stdin, /--start-server|--rcon|--load-game|\$\(ignored\)/);
    const fixtures = [...stdin.matchAll(/base64 -d > "\$scratch\/([^"]+)" <<'FACTORIO_AGENT_FIXTURE'\n([\s\S]+?)\nFACTORIO_AGENT_FIXTURE/g)];
    const files = new Map(fixtures.map(([, name, bytes]) => [name, Buffer.from(bytes, 'base64').toString('utf8')]));
    assert.match(files.get('scenarios/codex-blueprint/control.lua'), /script\.finish_test/);
    assert.ok(files.get('scenarios/codex-blueprint/fixture.lua').includes(blueprint));
    assert.match(files.get('scenarios/codex-blueprint/fixture.lua'), /"command":"validate"/);
    assert.ok(JSON.parse(files.get('mods/mod-list.json')).mods.every(({ enabled }) => enabled));
    return reply(true).replaceAll('\n', '\r\n');
  } });
  assert.equal(validate.configured, true);
  const result = await validate({ blueprint: ' ' + blueprint + '\n', game: 'space-age' });
  assert.equal(result.pass, true);
  assert.equal(result.execution, 'server-headless');
  assert.equal(result.engineVersion, '2.1.25');
  assert.equal(result.game, 'space-age');
  assert.equal(result.blueprintSha256, createHash('sha256').update(blueprint).digest('hex'));
});

test('an engine rejection is negative validation evidence', async () => {
  const validate = createServerValidator({
    env: { FACTORIO_VALIDATION_RUNTIME: '/srv/factorio' }, run: async () => reply(false),
  });
  const result = await validate({ blueprint: document });
  assert.equal(result.pass, false);
  assert.equal(result.game, 'base');
});

test('count success with a geometry or direction mismatch is a failed validation', async () => {
  for (const key of ['geometryAligned', 'directionsAligned']) {
    const validate = createServerValidator({
      env: { FACTORIO_VALIDATION_RUNTIME: '/srv/factorio' },
      run: async () => version + '\n0\n' + JSON.stringify({ pass: true, builtEntities: 1, [key]: false }),
    });
    const result = await validate({ blueprint });
    assert.equal(result.pass, false);
    assert.equal(result.enginePass, true);
    assert.equal(result[key], false);
  }
});

test('colocated Docker validation does not require SSH', async () => {
  const validate = createServerValidator({
    env: { FACTORIO_VALIDATION_CONTAINER: 'factorio-test', FACTORIO_VALIDATION_TIMEOUT_SECONDS: '60' },
    run: async (command, args, stdin, timeout) => {
      assert.equal(command, 'docker');
      assert.deepEqual(args, ['exec', '-i', 'factorio-test', '/bin/sh', '-s']);
      assert.match(stdin, /^runtime='\/runtime'$/m);
      assert.match(stdin, /timeout -k 2 60 "\$engine" --config/);
      assert.equal(timeout, 95_000);
      return reply(true);
    },
  });
  assert.equal((await validate({ blueprint })).pass, true);
});

test('input limits and unconfigured servers prevent a child launch', async () => {
  const validate = createServerValidator({ env: {}, run: () => assert.fail('unexpected child launch') });
  assert.equal(validate.configured, false);
  await assert.rejects(validate({ blueprint }), { statusCode: 503, code: 'validation_unconfigured' });
  await assert.rejects(validate({ blueprint: { blueprint_book: { blueprints: [] } } }), TypeError);
  await assert.rejects(validate({ blueprint, game: 'user-mods' }), TypeError);
  const distant = structuredClone(document);
  distant.blueprint.entities[0].position.x = 1_000_000;
  await assert.rejects(validate({ blueprint: distant }), { name: 'TypeError', message: /960 tiles/ });
});

test('busy worker rejects overlapping jobs and releases after a timeout', async () => {
  const active = Promise.withResolvers();
  const ready = Promise.withResolvers();
  let attempt = 0;
  const validate = createServerValidator({
    env: { FACTORIO_VALIDATION_RUNTIME: '/srv/factorio' },
    run: async () => {
      if (++attempt === 1) {
        ready.resolve();
        return active.promise;
      }
      return reply(true);
    },
  });
  const pending = validate({ blueprint });
  await ready.promise;
  await assert.rejects(validate({ blueprint }), { statusCode: 429, code: 'validation_busy' });
  const failed = assert.rejects(pending, { statusCode: 504, code: 'validation_timeout' });
  active.reject(Object.assign(new Error('deadline'), { code: 124 }));
  await failed;
  assert.equal((await validate({ blueprint })).pass, true);
});

test('a client build or a truncated report provides no server evidence', async () => {
  const validate = createServerValidator({
    env: { FACTORIO_VALIDATION_RUNTIME: '/srv/factorio' },
    run: async () => reply(true).replace('linux64, headless', 'win64, steam'),
  });
  await assert.rejects(validate({ blueprint }), { statusCode: 502, code: 'invalid_engine_report' });
});
