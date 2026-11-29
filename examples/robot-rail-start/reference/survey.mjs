import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  seed: { type: 'string', default: '2662405899' },
  output: { type: 'string', default: 'out/robot-rail-start/survey/script-output/nauvis-survey.json' },
  factorio: { type: 'string' },
} });
const seed = Number(values.seed);
if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Expected a uint32 Factorio seed.');
const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ??
  'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const data = resolve(dirname(executable), '..', '..', 'data');
if (!existsSync(executable) || !existsSync(data)) throw new Error('Factorio installation not found.');
const parent = realpathSync(tmpdir());
const prefix = 'factorio-nauvis-survey-';
const scratch = mkdtempSync(join(parent, prefix));
const name = 'nauvis-survey';
const output = resolve(values.output);
try {
  const config = join(scratch, 'config.ini');
  const formatPath = (value) => value.replaceAll('\\', '/');
  const saves = join(scratch, 'saves');
  const mods = join(scratch, 'mods');
  const mapgen = join(scratch, 'map-settings.json');
  mkdirSync(saves);
  mkdirSync(mods);
  writeFileSync(config, '[path]\nread-data=' + formatPath(data) + '\nwrite-data=' + formatPath(scratch) + '\n');
  writeFileSync(mapgen, JSON.stringify({ peaceful_mode: true }));
  writeFileSync(join(mods, 'mod-list.json'), JSON.stringify({
    mods: ['base', 'quality', 'elevated-rails', 'recycler', 'space-age'].map((name) => ({ name, enabled: true })),
  }));

  function run(args, label) {
    const result = spawnSync(executable, ['--config', config, '--mod-directory', mods, ...args], {
      cwd: scratch, windowsHide: true, encoding: 'utf8', timeout: 180_000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(label + ' failed:\n' + (result.stdout + result.stderr).trim().split(/\r?\n/).slice(-15).join('\n'));
  }
  run(['--create', join(saves, name + '.zip'), '--map-gen-settings', mapgen, '--map-gen-seed', String(seed)], 'Terrain generation');
  run(['--map2scenario', name], 'Survey scenario extraction');
  copyFileSync(fileURLToPath(new URL('survey.lua', import.meta.url)), join(scratch, 'scenarios', name, 'control.lua'));
  run(['--test-scenario', name, '--test-ticks', '10'], 'Native terrain survey');
  const report = join(scratch, 'script-output', 'nauvis-survey.json');
  const result = JSON.parse(readFileSync(report, 'utf8'));
  if (!result.pass || !result.peaceful || result.seed !== seed) throw new Error('Native survey did not verify the selected map.');
  mkdirSync(dirname(output), { recursive: true });
  copyFileSync(report, output);
  console.log('Native survey for seed ' + seed + ' saved at ' + output);
} finally {
  const checked = realpathSync(scratch);
  if (dirname(checked) !== parent || !basename(checked).startsWith(prefix)) throw new Error('Unexpected survey work directory.');
  rmSync(checked, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
