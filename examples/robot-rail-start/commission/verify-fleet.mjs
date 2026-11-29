import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string' }, mode: { type: 'string', default: 'observe' }, ticks: { type: 'string', default: '43200' },
  batch: { type: 'string', default: '3' }, spacing: { type: 'string', default: '180' },
  'check-refuel': { type: 'boolean' }, 'compact-loaders': { type: 'string' }, 'reserve-coal': { type: 'string' },
  'as-is': { type: 'boolean' },
  factorio: { type: 'string' }, help: { type: 'boolean' },
} });

const usage = 'Usage: node examples/robot-rail-start/commission/verify-fleet.mjs SAVE.zip --out REPORT.json [--mode inspect|observe] [--as-is] [--ticks 43200] [--batch 3] [--spacing 180] [--check-refuel] [--compact-loaders SITE-MANIFEST.json] [--reserve-coal COUNT] [--factorio factorio.exe]';
if (values.help) { console.log(usage); process.exit(0); }
if (positionals.length !== 1 || !values.out || !['inspect', 'observe'].includes(values.mode)) throw new Error(usage);
const [ticks, batch, spacing] = [values.ticks, values.batch, values.spacing].map(Number);
if (![ticks, batch, spacing].every(n => Number.isSafeInteger(n) && n > 0) || ticks > 240_000 || batch > 45 || spacing >= ticks) {
  throw new Error('Use positive integer ticks, batch and spacing, with ticks ≤ 240000, batch ≤ 45 and spacing < ticks');
}
const coal = values['reserve-coal'] === undefined ? undefined : Number(values['reserve-coal']);
if (coal !== undefined && (!Number.isSafeInteger(coal) || coal <= 0 || !values['compact-loaders'])) {
  throw new Error('--reserve-coal needs a positive count and --compact-loaders');
}
const docks = values['compact-loaders'] && JSON.parse(readFileSync(resolve(values['compact-loaders']), 'utf8')).stops;
if (values['as-is'] && (docks || values['check-refuel'])) throw new Error('--as-is permits only observation of an already automatic save');

const output = resolve(values.out);
mkdirSync(dirname(output), { recursive: true });
const scratch = mkdtempSync(join(dirname(output), 'fleet-run-'));
const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ?? 'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const native = name => fileURLToPath(new URL('../native/' + name, import.meta.url));
const here = name => fileURLToPath(new URL(name, import.meta.url));
const config = join(scratch, 'config.ini');
const mods = join(scratch, 'mods');
const archive = join(scratch, 'monitor-save.zip');
const fixture = join(scratch, 'monitor-fixture.lua');
const bootstrap = join(scratch, 'monitor-bootstrap.lua');
const pathText = path => path.replaceAll('\\', '/');

mkdirSync(mods);
const gameData = resolve(dirname(executable), '..', '..', 'data');
writeFileSync(config, `[path]\nread-data=${pathText(gameData)}\nwrite-data=${pathText(scratch)}\n`);
writeFileSync(join(mods, 'mod-list.json'), JSON.stringify({ mods:
  ['base', 'quality', 'elevated-rails', 'recycler', 'space-age'].map(name => ({ name, enabled: true })) }));
copyFileSync(resolve(positionals[0]), archive);
const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
writeFileSync(fixture, 'return [=[' + JSON.stringify({ mode: values.mode, sha256, ticks, batch, spacing, expectedTrains: 45,
  checkRefuel: values['check-refuel'] ?? false, docks, reserveCoal: coal, asIs: values['as-is'] }) + ']=]');
const luaModule = (name, filename) => `local ${name}=(function()\n${readFileSync(here(filename), 'utf8')}\nend)()\n`;
writeFileSync(bootstrap, luaModule('fleet', 'fleet-launch.lua') + luaModule('loading', 'fleet-loading.lua') + readFileSync(here('fleet-observe.lua'), 'utf8'));

const runOptions = { cwd: scratch, encoding: 'utf8', windowsHide: true, timeout: 600_000 };
const patch = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', native('patch-save.ps1'),
  '-Archive', archive, '-Mode', 'Attach', '-OriginalControl', join(scratch, 'original-control.lua'), '-Bootstrap', bootstrap, '-Fixture', fixture], runOptions);
if (patch.status !== 0) throw patch.error ?? new Error(patch.stderr || patch.stdout);
const simulation = spawnSync(executable, ['--config', config, '--mod-directory', mods, '--disable-audio', '--test-save', archive,
  '--test-ticks', String(values.mode === 'inspect' ? 60 : ticks + 60)], runOptions);
const rawReport = join(scratch, 'script-output', 'fleet-observation.json');
if (!existsSync(rawReport)) throw simulation.error ?? new Error(simulation.stderr || simulation.stdout || 'Native observation returned no report');
const result = JSON.parse(readFileSync(rawReport, 'utf8'));
writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ pass: result.pass, mode: values.mode, inputSha256: sha256, output, scratch,
  tick: result.initialTick, initial: result.initial && { trains: result.initial.count, automatic: result.initial.automatic },
  final: result.final && { trains: result.final.count, automatic: result.final.automatic, ...result.final.totals }, error: result.error }));
if (!result.pass) process.exitCode = 1;
