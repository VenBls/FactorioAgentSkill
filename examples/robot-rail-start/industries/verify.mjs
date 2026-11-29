import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  game: { type: 'string', default: 'base' }, factorio: { type: 'string' }, dir: { type: 'string' },
  warmup: { type: 'string', default: '20' }, minutes: { type: 'string', default: '6' },
} });
if (!['base', 'space-age'].includes(values.game)) throw new Error('Choose base or space-age.');
const destination = resolve(values.dir ?? fileURLToPath(new URL('../../../out/robot-rail-start/industries/', import.meta.url)));
const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ?? 'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const data = resolve(dirname(executable), '..', '..', 'data');

const { entries } = JSON.parse(readFileSync(join(destination, 'interfaces.json'), 'utf8'));
const selected = positionals.length ? positionals : entries.map(({ name }) => name);
const prefix = 'factorio-rail-industries-';
const scratchParent = realpathSync(tmpdir());
const scratch = mkdtempSync(join(scratchParent, prefix));
const report = 'industry-throughput.json';

function quoteLua(string) {
  let equals = '';
  while (string.includes(']' + equals + ']')) equals += '=';
  return '[' + equals + '[' + string + ']' + equals + ']';
}

try {
  const fixtures = selected.map((name) => {
    const spec = entries.find((entry) => entry.name === name);
    if (!spec) throw new Error(`Unknown industry ${name}`);
    const bytes = readFileSync(join(destination, spec.file));
    if (createHash('sha256').update(bytes).digest('hex') !== spec.sha256) throw new Error(`${name} blueprint hash mismatch.`);
    return { ...spec, exchange: bytes.toString('utf8').trim() };
  });
  const warmup = Math.round(Number(values.warmup) * 3600);
  const duration = Math.round(Number(values.minutes) * 3600);
  if (!Number.isSafeInteger(warmup) || warmup < 3600 || !Number.isSafeInteger(duration) || duration < 3600) {
    throw new Error('Native tests need at least one minute of warm-up and measurement.');
  }
  const scenario = join(scratch, 'scenarios', 'industry');
  const mods = join(scratch, 'mods');
  mkdirSync(scenario, { recursive: true });
  mkdirSync(mods);
  const config = join(scratch, 'config.ini');
  writeFileSync(config, `[path]\nread-data=${data.replaceAll('\\', '/')}\nwrite-data=${scratch.replaceAll('\\', '/')}\n`);
  writeFileSync(join(mods, 'mod-list.json'), JSON.stringify({ mods: ['base', 'quality', 'elevated-rails', 'recycler', 'space-age']
    .map((name) => ({ name, enabled: name === 'base' || values.game === 'space-age' })) }));
  copyFileSync(fileURLToPath(new URL('./verify.lua', import.meta.url)), join(scenario, 'control.lua'));
  writeFileSync(join(scenario, 'fixture.lua'), `return ${quoteLua(JSON.stringify({ fixtures, warmup, duration }))}\n`);
  const tested = spawnSync(executable, ['--config', config, '--mod-directory', mods, '--test-scenario', 'industry',
    '--test-ticks', String(warmup + duration + 120)], { cwd: scratch, timeout: 120000, windowsHide: true, encoding: 'utf8' });
  if (tested.error) throw tested.error;
  const output = join(scratch, 'script-output', report);
  if (!existsSync(output)) throw new Error(`No native report (exit ${tested.status}).\n${(tested.stdout + tested.stderr).trim().split(/\r?\n/).slice(-18).join('\n')}`);
  const result = JSON.parse(readFileSync(output, 'utf8'));
  const suffix = [values.game === 'base' ? null : values.game, ...positionals].filter(Boolean).join('-');
  const outputName = suffix ? `industry-throughput-${suffix}.json` : report;
  writeFileSync(join(destination, outputName), JSON.stringify(result, null, 2) + '\n');
  for (const entry of result.entries) {
    const delivered = entry.outputs?.map((item) => `${item.name}=${item.actualPerMinute.toFixed(2)}/min`).join(', ');
    console.log(entry.name, entry.error ?? delivered ?? `${entry.powerMW.toFixed(2)} MW`, entry.pass ? 'PASS' : 'FAIL');
  }
  if (tested.status !== 0 || !result.pass) process.exitCode = 1;
} finally {
  const path = realpathSync(scratch);
  if (dirname(path) !== scratchParent || !basename(path).startsWith(prefix)) throw new Error('Unexpected temporary directory.');
  rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
