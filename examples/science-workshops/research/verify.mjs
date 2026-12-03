import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const artifactRoot = resolve(process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops/research/', import.meta.url)));
const executable = resolve(process.env.FACTORIO_EXE ?? 'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const gameData = resolve(dirname(executable), '..', '..', 'data');
const manifest = JSON.parse(readFileSync(join(artifactRoot, 'research.json'), 'utf8'));
const bytes = readFileSync(join(artifactRoot, 'research.txt'));
const hash = createHash('sha256').update(bytes).digest('hex');
if (hash !== manifest.blueprintSha256) throw new Error('Research layout does not match its manifest.');

const warmup = 4 * 3600;
const duration = 6 * 3600;
const parent = realpathSync(tmpdir());
const prefix = 'factorio-seven-pack-';
const scratch = mkdtempSync(join(parent, prefix));
const reportName = 'research-native.json';

function quoteLua(value) {
  let delimiter = '';
  while (value.includes(']' + delimiter + ']')) delimiter += '=';
  return '[' + delimiter + '[' + value + ']' + delimiter + ']';
}

try {
  const scenario = join(scratch, 'scenarios', 'research');
  const mods = join(scratch, 'mods');
  mkdirSync(scenario, { recursive: true });
  mkdirSync(mods);
  const config = join(scratch, 'config.ini');
  writeFileSync(config, `[path]\nread-data=${gameData.replaceAll('\\', '/')}\nwrite-data=${scratch.replaceAll('\\', '/')}\n`);
  const enabledMods = ['base', 'quality', 'elevated-rails', 'recycler', 'space-age'];
  writeFileSync(join(mods, 'mod-list.json'), JSON.stringify({ mods: enabledMods.map((name) => ({ name, enabled: true })) }));
  copyFileSync(fileURLToPath(new URL('./verify.lua', import.meta.url)), join(scenario, 'control.lua'));
  const fixture = { ...manifest, warmup, duration, exchange: bytes.toString('utf8').trim() };
  writeFileSync(join(scenario, 'fixture.lua'), 'return ' + quoteLua(JSON.stringify(fixture)) + '\n');
  const run = spawnSync(executable, ['--config', config, '--mod-directory', mods, '--test-scenario', 'research',
    '--test-ticks', String(warmup + duration + 120)], { cwd: scratch, windowsHide: true, timeout: 120_000, encoding: 'utf8' });
  if (run.error) throw run.error;
  const reportPath = join(scratch, 'script-output', reportName);
  if (!existsSync(reportPath)) {
    throw new Error('No native research report (exit ' + run.status + ').\n' + (run.stdout + run.stderr).trim().split(/\r?\n/).slice(-20).join('\n'));
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const output = JSON.stringify(report, null, 2) + '\n';
  writeFileSync(join(artifactRoot, reportName), output);
  process.stdout.write(output);
  if (run.status !== 0 || !report.pass) process.exitCode = 1;
} finally {
  const path = realpathSync(scratch);
  if (dirname(path) !== parent || !basename(path).startsWith(prefix)) throw new Error('Unexpected test directory.');
  rmSync(path, { recursive: true, force: true, maxRetries: 3 });
}
