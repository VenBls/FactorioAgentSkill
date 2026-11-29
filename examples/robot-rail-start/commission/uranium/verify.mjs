import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  dir: { type: 'string', default: 'out/robot-rail-start/uranium' }, factorio: { type: 'string' },
  game: { type: 'string', default: 'space-age' }, minutes: { type: 'string', default: '200' },
} });
if (positionals.length > 1 || !['space-age', 'base'].includes(values.game)) {
  throw new Error('Usage: node verify.mjs [single|wide|tall] [--dir DIRECTORY] [--game base|space-age] [--minutes 200]');
}
const variant = positionals[0] ?? 'single';
if (!['single', 'wide', 'tall'].includes(variant)) throw new Error('Choose single, wide or tall');
const minutes = Number(values.minutes);
if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 500) throw new Error('Choose an integer game duration from 1 to 500 minutes');
const directory = resolve(values.dir);
const stem = variant === 'single' ? 'U01-uranium' : `U01-uranium-${variant}`;
const spec = JSON.parse(readFileSync(join(directory, stem + '.json'), 'utf8'));
const bytes = readFileSync(join(directory, stem + '.txt'));
if (createHash('sha256').update(bytes).digest('hex') !== spec.blueprintSha256) throw new Error('Blueprint and manifest hashes differ');

const fx = resolve(values.factorio ?? process.env.FACTORIO_EXE ?? 'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const scratch = mkdtempSync(join(tmpdir(), 'factorio-uranium-'));
const scenario = join(scratch, 'scenarios', 'uranium');
const mods = join(scratch, 'mods');
mkdirSync(scenario, { recursive: true });
mkdirSync(mods);
const config = join(scratch, 'config.ini');
const asConfigPath = (value) => value.replaceAll('\\', '/');
writeFileSync(config, `[path]\nread-data=${asConfigPath(resolve(dirname(fx), '..', '..', 'data'))}\nwrite-data=${asConfigPath(scratch)}\n`);
writeFileSync(join(mods, 'mod-list.json'), JSON.stringify({ mods: ['base', 'quality', 'elevated-rails', 'recycler', 'space-age']
  .map(name => ({ name, enabled: name === 'base' || values.game === 'space-age' })) }));
copyFileSync(fileURLToPath(new URL('./verify.lua', import.meta.url)), join(scenario, 'control.lua'));
const data = JSON.stringify({ spec, exchange: bytes.toString('utf8').trim(), ticks: minutes * 3600 });
let fence = '=';
while (data.includes(`]${fence}]`)) fence += '=';
writeFileSync(join(scenario, 'fixture.lua'), `return [${fence}[${data}]${fence}]\n`);
const processResult = spawnSync(fx, ['--config', config, '--mod-directory', mods, '--disable-audio', '--test-scenario', 'uranium',
  '--test-ticks', String(minutes * 3600 + 120)], { cwd: scratch, windowsHide: true, timeout: 600_000, encoding: 'utf8' });
const native = join(scratch, 'script-output', 'uranium-native.json');
if (!existsSync(native)) {
  throw processResult.error ?? new Error(`No native result in ${scratch}\n${(processResult.stdout + processResult.stderr).trim().split(/\r?\n/).slice(-16).join('\n')}`);
}
const report = JSON.parse(readFileSync(native, 'utf8'));
const output = join(directory, `${stem}-${values.game}-native.json`);
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ output, scratch, pass: report.pass, error: report.error, placed: report.placedEntities,
  stages: Array.isArray(report.cells) && report.cells.map(cell => ({ pass: cell.pass, error: cell.error, firstKovarex: cell.firstKovarexMinute, rods: cell.stableRods })) }));
if (!report.pass || processResult.status !== 0) process.exitCode = 1;
