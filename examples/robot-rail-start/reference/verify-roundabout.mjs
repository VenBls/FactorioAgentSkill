import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { designBlueprint } from '../../../lib/index.mjs';
import { createRoundabout } from '../roundabout.mjs';

const profile = 'factorio-agent-roundabout';
const prefix = `${profile}-`;
const { values } = parseArgs({ options: { factorio: { type: 'string' }, report: { type: 'string' } } });
const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ?? 'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const dataDirectory = resolve(dirname(executable), '..', '..', 'data');
if (!existsSync(executable) || !existsSync(dataDirectory)) throw new Error('Set FACTORIO_EXE to the Factorio executable');

const { entities, ports, bounds } = createRoundabout();
const directions = { 0: [0, -1], 4: [1, 0], 8: [0, 1], 12: [-1, 0] };
const fixtureEntities = [...entities];
const stops = {};
for (const [side, { incoming, outgoing }] of Object.entries(ports)) {
  stops[side] = [];
  for (const [key, tracks] of Object.entries({ incoming, outgoing })) {
    for (const [index, port] of tracks.entries()) {
      const [x, y] = directions[port.direction];
      const multiplier = key === 'incoming' ? -1 : 1;
      const offset = (distance) => ({ x: port.position.x + multiplier * x * distance, y: port.position.y + multiplier * y * distance });
      for (let distance = 2; distance <= 98; distance += 2) {
        fixtureEntities.push({ name: 'straight-rail', position: offset(distance), direction: port.direction % 8 });
      }
      if (key === 'outgoing') {
        const { x: px, y: py } = offset(70);
        const position = { x: px - 2 * y, y: py + 2 * x };
        const station = `roundabout-verify-${side}-${index + 1}`;
        fixtureEntities.push({ name: 'train-stop', position, direction: port.direction, station });
        stops[side].push({ position, station });
      }
    }
  }
}
const moduleBlueprint = designBlueprint({ label: '四路四轨环岛', entities }).blueprint;
const fixtureBlueprint = designBlueprint({ label: '环岛四向原生行车验证', entities: fixtureEntities }).blueprint;
const sha256 = createHash('sha256').update(moduleBlueprint + '\n').digest('hex');
const signals = entities.filter(({ name }) => name === 'rail-signal' || name === 'rail-chain-signal');
const config = { sha256, ports, bounds, stops, signals, moduleEntities: entities.length, fixtureEntities: fixtureEntities.length };

function quoteLua(value) {
  let equals = '=';
  while (value.includes(`]${equals}]`)) equals += '=';
  return `[${equals}[${value}]${equals}]`;
}

const parent = realpathSync(tmpdir());
const work = mkdtempSync(join(parent, prefix));
try {
  const modsDirectory = join(work, 'mods');
  const scenarioDirectory = join(work, 'scenarios', profile);
  mkdirSync(modsDirectory, { recursive: true });
  mkdirSync(scenarioDirectory, { recursive: true });
  const slash = (path) => path.replaceAll('\\', '/');
  const settings = join(work, 'config.ini');
  writeFileSync(settings, `[path]\nread-data=${slash(dataDirectory)}\nwrite-data=${slash(work)}\n`);
  const mods = ['base', 'space-age', 'elevated-rails', 'quality', 'recycler'].map((name) => ({ name, enabled: true }));
  writeFileSync(join(modsDirectory, 'mod-list.json'), JSON.stringify({ mods }));
  copyFileSync(new URL('./verify-roundabout.lua', import.meta.url), join(scenarioDirectory, 'control.lua'));
  writeFileSync(join(scenarioDirectory, 'fixture.lua'), `return { blueprint=${quoteLua(fixtureBlueprint)}, config=${quoteLua(JSON.stringify(config))} }\n`);
  const run = spawnSync(executable, ['--config', settings, '--mod-directory', modsDirectory, '--test-scenario', profile,
    '--test-ticks', '470000'], { cwd: work, windowsHide: true, encoding: 'utf8', timeout: 120_000 });
  if (run.error) throw run.error;
  const path = join(work, 'script-output', 'roundabout.json');
  if (!existsSync(path)) throw new Error(`Native test produced no report (exit ${run.status})\n${(run.stderr + run.stdout).trim().split(/\r?\n/).slice(-22).join('\n')}`);
  const report = JSON.parse(readFileSync(path, 'utf8'));
  const output = `${JSON.stringify(report, null, 2)}\n`;
  if (values.report) {
    const destination = resolve(values.report);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, output);
  }
  process.stdout.write(output);
  if (!report.pass || run.status !== 0) process.exitCode = 1;
} finally {
  const resolved = realpathSync(work);
  if (dirname(resolved) !== parent || !basename(resolved).startsWith(prefix)) throw new Error('Unexpected roundabout fixture directory');
  rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
