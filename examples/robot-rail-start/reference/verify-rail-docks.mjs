import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const name = 'factorio-agent-rail-docks';
const prefix = `${name}-`;
const { values } = parseArgs({ options: {
  factorio: { type: 'string' }, report: { type: 'string' }, 'track-pitch': { type: 'string', default: '12' },
} });
const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ?? 'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const dataDirectory = resolve(dirname(executable), '..', '..', 'data');
if (!existsSync(executable) || !existsSync(dataDirectory)) throw new Error('Set FACTORIO_EXE to the Factorio executable');

function quoteLua(value) {
  let equals = '=';
  while (value.includes(`]${equals}]`)) equals += '=';
  return `[${equals}[${value}]${equals}]`;
}

const parent = realpathSync(tmpdir());
const work = mkdtempSync(join(parent, prefix));
try {
  const generator = new URL('../rails-smoke.mjs', import.meta.url);
  const assets = join(work, 'assets');
  const generated = spawnSync(process.execPath, [fileURLToPath(generator), assets, values['track-pitch']],
    { cwd: work, encoding: 'utf8', windowsHide: true });
  if (generated.status !== 0) throw new Error(generated.error?.message ?? generated.stderr);
  const blueprint = readFileSync(join(assets, 'tracks.txt'), 'utf8');
  const fixture = JSON.parse(readFileSync(join(assets, 'fixture.json'), 'utf8'));
  const config = { stops: fixture.railAudit, sha256: createHash('sha256').update(blueprint).digest('hex') };

  const modsDirectory = join(work, 'mods');
  const scenarioDirectory = join(work, 'scenarios', name);
  mkdirSync(modsDirectory, { recursive: true });
  mkdirSync(scenarioDirectory, { recursive: true });
  const slash = (path) => path.replaceAll('\\', '/');
  const settings = join(work, 'config.ini');
  writeFileSync(settings, `[path]\nread-data=${slash(dataDirectory)}\nwrite-data=${slash(work)}\n`);
  const mods = ['base', 'space-age', 'elevated-rails', 'quality', 'recycler'].map((mod) => ({ name: mod, enabled: true }));
  writeFileSync(join(modsDirectory, 'mod-list.json'), JSON.stringify({ mods }));
  copyFileSync(new URL('./verify-rail-docks.lua', import.meta.url), join(scenarioDirectory, 'control.lua'));
  writeFileSync(join(scenarioDirectory, 'fixture.lua'), `return { blueprint=${quoteLua(blueprint.trim())}, config=${quoteLua(JSON.stringify(config))} }\n`);
  const run = spawnSync(executable, ['--config', settings, '--mod-directory', modsDirectory, '--test-scenario', name,
    '--test-ticks', '16200'], { cwd: work, windowsHide: true, encoding: 'utf8', timeout: 170_000 });
  if (run.error) throw run.error;
  const path = join(work, 'script-output', 'rail-docks.json');
  if (!existsSync(path)) throw new Error(`Native test produced no results (exit ${run.status})\n${(run.stderr + run.stdout).trim().split(/\r?\n/).slice(-22).join('\n')}`);
  const report = readFileSync(path, 'utf8');
  if (values.report) {
    const destination = resolve(values.report);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, `${JSON.stringify(JSON.parse(report), null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify(JSON.parse(report), null, 2)}\n`);
  if (!JSON.parse(report).pass || run.status !== 0) process.exitCode = 1;
} finally {
  const resolved = realpathSync(work);
  if (dirname(resolved) !== parent || !basename(resolved).startsWith(prefix)) throw new Error('Unexpected railway fixture directory');
  rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
