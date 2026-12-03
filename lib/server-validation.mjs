import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { decodeBlueprint, encodeBlueprint } from './blueprint.mjs';

const luaControl = new URL('../native/native-factorio-control.lua', import.meta.url);
const maxExchangeBytes = 512 * 1024;
const maxFixtureEntries = 20_000;
const maxCoordinate = 960;

function operationalError(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

function blueprintInput(value) {
  const text = typeof value === 'string' ? value.trim() : undefined;
  if (text && Buffer.byteLength(text) > maxExchangeBytes) throw new TypeError('Blueprint input exceeds 512 KiB');
  let document;
  try { document = decodeBlueprint(value); }
  catch { throw new TypeError('Provide a Factorio blueprint exchange string or blueprint JSON'); }
  const { blueprint } = document;
  const entities = blueprint?.entities ?? [];
  const tiles = blueprint?.tiles ?? [];
  if (!blueprint || !Array.isArray(entities) || !Array.isArray(tiles) ||
      entities.length + tiles.length === 0 || entities.length + tiles.length > maxFixtureEntries) {
    throw new TypeError('Provide one single blueprint with 1–20,000 entities and tiles in total. Validate book pages separately.');
  }
  function entries(rows, includeDirection) {
    return rows.map(({ name, position, direction } = {}) => {
      if (typeof name !== 'string' || !name || Buffer.byteLength(name) > 126 ||
          !Number.isFinite(position?.x) || !Number.isFinite(position?.y) ||
          Math.abs(position.x) > maxCoordinate || Math.abs(position.y) > maxCoordinate ||
          (includeDirection && direction !== undefined && (!Number.isInteger(direction) || direction < 0 || direction > 15))) {
        throw new TypeError('Invalid placement entry. Positions must be within 960 tiles of the blueprint origin.');
      }
      return { name, position: { x: position.x, y: position.y }, ...(includeDirection && { direction }) };
    });
  }
  const source = text && /^0[A-Za-z0-9+/]+={0,2}$/.test(text) ? text : encodeBlueprint(document);
  if (Buffer.byteLength(source) > maxExchangeBytes) throw new TypeError('Blueprint exchange exceeds 512 KiB');
  return { source, entities: entries(entities, true), tiles: entries(tiles, false) };
}

function minBounds(rows) {
  if (!rows.length) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  for (const { position } of rows) {
    minX = Math.min(minX, position.x);
    minY = Math.min(minY, position.y);
  }
  return { minX, minY };
}

function luaString(text) {
  let separator = '';
  while (text.includes(']' + separator + ']')) separator += '=';
  return '[' + separator + '[' + text + ']' + separator + ']';
}

function shellString(text) {
  return "'" + text.replaceAll("'", "'\\''") + "'";
}

function scriptFiles(source, entities, tiles, game, control) {
  const spec = { entities, tiles, entityBounds: minBounds(entities), tileBounds: minBounds(tiles), command: 'validate' };
  const fixture = 'return {blueprint=' + luaString(source) + ',spec=' + luaString(JSON.stringify(spec)) + '}\n';
  const mods = ['base', 'quality', 'elevated-rails', 'recycler', 'space-age']
    .map((name) => ({ name, enabled: name === 'base' || game === 'space-age' }));
  return [
    ['scenarios/codex-blueprint/control.lua', control],
    ['scenarios/codex-blueprint/fixture.lua', fixture],
    ['mods/mod-list.json', JSON.stringify({ mods })],
  ];
}

function scriptFor(runtime, files, game, timeoutSeconds, versionTimeout) {
  const script = [
    'set -eu',
    'umask 077',
    'runtime=' + shellString(runtime),
    'engine="$runtime/bin/x64/factorio"',
    'test -x "$engine"',
    ...(game === 'space-age' ? ['test -r "$runtime/data/space-age/info.json"'] : []),
    'scratch=$(mktemp -d /tmp/factorio-agent-validation.XXXXXXXXXX)',
    'trap \'rm -rf -- "$scratch"\' EXIT',
    'trap \'exit 143\' HUP INT TERM',
    'mkdir -p "$scratch/scenarios/codex-blueprint" "$scratch/mods"',
    'printf \'[path]\\nread-data=%s/data\\nwrite-data=%s\\n\' "$runtime" "$scratch" > "$scratch/config.ini"',
  ];
  for (const [path, text] of files) {
    const base64 = Buffer.from(text).toString('base64').match(/.{1,76}/g).join('\n');
    script.push(`base64 -d > "$scratch/${path}" <<'FACTORIO_AGENT_FIXTURE'`, base64, 'FACTORIO_AGENT_FIXTURE');
  }
  script.push(
    'cd "$scratch"',
    'timeout -k 2 ' + versionTimeout + ' "$engine" --version > version.log',
    'grep -Eq \'^Version:.*[ ,]headless([ ,)]|$)\' version.log',
    'status=0',
    'timeout -k 2 ' + timeoutSeconds + ' "$engine" --config "$scratch/config.ini" --mod-directory "$scratch/mods" --test-scenario codex-blueprint --test-ticks 240 > engine.log 2>&1 || status=$?',
    'if [ "$status" -eq 124 ] || [ "$status" -eq 137 ]; then exit 124; fi',
    'test -s script-output/native-result.json',
    'sed -n \'1p\' version.log',
    'printf \'%s\\n\' "$status"',
    'cat script-output/native-result.json',
    '',
  );
  return script.join('\n');
}

function runWorker(executable, args, input, timeout) {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, args, { encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') reject(error);
    });
    child.stdin.end(input);
  });
}

function readEvidence(stdout, source, game) {
  const [versionLine, exitLine, ...body] = stdout.replaceAll('\r\n', '\n').split('\n');
  const version = versionLine.match(/^Version:\s+(\d+\.\d+\.\d+)(?:\s+\(([^)]+)\))?/);
  let report;
  try { report = JSON.parse(body.join('\n')); } catch { /* A complete evidence record is required. */ }
  if (!version || !/\bheadless\b/i.test(version[2] ?? '') || !/^\d+$/.test(exitLine ?? '') || typeof report?.pass !== 'boolean' ||
      (Number(exitLine) === 0) !== report.pass) {
    throw operationalError(502, 'invalid_engine_report', 'The headless server did not return a complete placement report');
  }
  const enginePass = report.pass;
  const pass = enginePass && ['geometryAligned', 'directionsAligned'].every((key) => !Object.hasOwn(report, key) || report[key] === true);
  return {
    ...report, pass, enginePass, engineVersion: version[1], engineBuild: version[2], game, execution: 'server-headless',
    blueprintSha256: createHash('sha256').update(source).digest('hex'),
  };
}

export function createServerValidator({ env = process.env, run = runWorker } = {}) {
  const ssh = env.FACTORIO_VALIDATION_SSH;
  const container = env.FACTORIO_VALIDATION_CONTAINER;
  const runtime = env.FACTORIO_VALIDATION_RUNTIME || ((ssh || container) && '/runtime');
  const timeoutOption = env.FACTORIO_VALIDATION_TIMEOUT_SECONDS ?? '30';
  const timeoutSeconds = Number(timeoutOption);
  const versionTimeout = Math.min(timeoutSeconds, 20);
  const configured = Boolean(runtime);
  let running = false;
  return Object.assign(async function validate({ blueprint, game = 'base' } = {}) {
    if (game !== 'base' && game !== 'space-age') throw new TypeError('Use game base or space-age');
    const { source, entities, tiles } = blueprintInput(blueprint);
    if (!configured) throw operationalError(503, 'validation_unconfigured', 'Configure an official Factorio headless validation server first');
    if (!runtime.startsWith('/') || /[\u0000-\u001F]/u.test(runtime) ||
        !/^\d{1,3}$/.test(timeoutOption) || timeoutSeconds < 5 || timeoutSeconds > 180 ||
        (ssh && !/^(?:[a-zA-Z0-9_.-]+@)?[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(ssh)) ||
        (container && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(container))) {
      throw operationalError(503, 'validation_configuration', 'The headless validation server settings are invalid');
    }
    if (running) throw operationalError(429, 'validation_busy', 'The headless server is processing another blueprint');
    running = true;
    try {
      const control = await readFile(luaControl, 'utf8');
      const script = scriptFor(runtime, scriptFiles(source, entities, tiles, game, control), game, timeoutSeconds, versionTimeout);
      const command = container ? ['docker', 'exec', '-i', container, '/bin/sh', '-s'] : ['/bin/sh', '-s'];
      const args = ssh ? [
        '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'StrictHostKeyChecking=yes', '--', ssh, ...command,
      ] : command.slice(1);
      let stdout;
      try { stdout = await run(ssh ? 'ssh' : command[0], args, script, (timeoutSeconds + versionTimeout + 15) * 1000); }
      catch (error) {
        if (error.killed || error.code === 124) {
          throw operationalError(504, 'validation_timeout', 'The headless server did not finish before the validation deadline');
        }
        throw operationalError(502, 'validation_unavailable', 'The headless server did not run the isolated validation job');
      }
      return readEvidence(stdout, source, game);
    } finally {
      running = false;
    }
  }, { configured });
}
