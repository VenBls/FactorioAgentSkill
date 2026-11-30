import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { withNativeWorkspace, writeFixture } from '../../commission/commission-save.mjs';
import { buildMallPlan } from '../../mall/plan.mjs';

const { values } = parseArgs({ options: {
  dir: { type: 'string', default: 'out/robot-rail-start/terrain-start/mall' },
  factorio: { type: 'string' },
  warmup: { type: 'string' }, minutes: { type: 'string' }, replay: { type: 'string' },
  steady: { type: 'boolean' },
} });
if (values.steady && values.replay) throw new Error('Use --steady with continuous belt supply');
const destination = resolve(values.dir);
const read = (stem) => readFileSync(join(destination, stem), 'utf8');
const blueprint = read('M03-hybrid-mall.txt');
const spec = JSON.parse(read('M03-hybrid-mall.json'));
if (createHash('sha256').update(blueprint).digest('hex') !== spec.blueprintSha256) throw new Error('Mall blueprint and manifest do not match');
const replay = values.replay ? JSON.parse(readFileSync(resolve(values.replay), 'utf8')).observation : undefined;
if (values.replay && !Array.isArray(replay?.trains)) throw new Error('Expected a complete terrain replay report');
let arrivals;
if (replay) {
  const inputs = new Set(spec.solidInputs.map(({ item }) => item));
  const deliveries = replay.trains.filter(({ destination, material }) => destination?.startsWith('超市|') && inputs.has(material))
    .flatMap(({ material, events }) => events
      .filter(({ role, departTick }) => role === 'destination' && Number.isSafeInteger(departTick))
      .map(({ arriveTick, arriveCargo, cargoGone }) => ({ material, arriveTick, count: arriveCargo - cargoGone })))
    .filter(({ arriveTick, count }) => Number.isSafeInteger(arriveTick) && arriveTick >= 0 && Number.isSafeInteger(count) && count > 0)
    .sort((a, b) => a.arriveTick - b.arriveTick);
  if (!deliveries.length) throw new Error('Replay has no completed mall unloading events');
  arrivals = {};
  for (const { material, arriveTick, count } of deliveries) {
    (arrivals[material] ??= []).push([arriveTick, count]);
  }
}
const warmup = Number(values.warmup ?? replay?.warmupGameMinutes ?? (values.steady ? 15 : 12));
const minutes = Number(values.minutes ?? replay?.measuredGameMinutes ?? (values.steady ? 45 : 10));
if (![warmup, minutes].every(value => Number.isSafeInteger(value) && value > 0 && value <= 180)) throw new Error('Use one to 180 game minutes');
const researched = buildMallPlan().researched;
const report = withNativeWorkspace({ factorio: values.factorio }, ({ scratch, proofs, run }) => {
  const scenario = join(scratch, 'scenarios', 'hybrid-mall');
  mkdirSync(scenario, { recursive: true });
  copyFileSync(fileURLToPath(new URL('./verify.lua', import.meta.url)), join(scenario, 'control.lua'));
  copyFileSync(fileURLToPath(new URL('./verify-demand.lua', import.meta.url)), join(scenario, 'verify-demand.lua'));
  const fixture = writeFixture(scenario, 'verify', { blueprint: blueprint.trim(), spec, researched, warmup, minutes, arrivals,
    steady: values.steady });
  copyFileSync(fixture, join(scenario, 'fixture.lua'));
  const path = join(proofs, 'hybrid.json');
  try {
    run(['--test-scenario', 'hybrid-mall', '--test-ticks', String((warmup + minutes) * 3600 + 120)], 'Hybrid mall native delivery');
  } catch (error) {
    if (!existsSync(path)) throw error;
  }
  return JSON.parse(readFileSync(path, 'utf8'));
});
const reportName = values.steady ? 'M03-steady-native.json' : replay ? 'M03-hybrid-mall-replay.json' : 'M03-hybrid-mall-native.json';
writeFileSync(join(destination, reportName), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ pass: report.pass, error: report.error, outputs: report.outputs?.map(({ item, perMinute }) => [item, perMinute]),
  lanePairs: report.buses?.map(bus => bus.correct), samePower: report.singlePowerNetwork, checks: report.checks }));
if (!report.pass) process.exitCode = 1;
