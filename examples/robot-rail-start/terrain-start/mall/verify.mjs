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
  warmup: { type: 'string', default: '12' }, minutes: { type: 'string', default: '10' },
} });
const destination = resolve(values.dir);
const read = (stem) => readFileSync(join(destination, stem), 'utf8');
const blueprint = read('M03-hybrid-mall.txt');
const spec = JSON.parse(read('M03-hybrid-mall.json'));
if (createHash('sha256').update(blueprint).digest('hex') !== spec.blueprintSha256) throw new Error('Mall blueprint and manifest do not match');
const warmup = Number(values.warmup);
const minutes = Number(values.minutes);
if (![warmup, minutes].every(value => Number.isSafeInteger(value) && value > 0 && value <= 180)) throw new Error('Use one to 180 game minutes');
const researched = buildMallPlan().researched;
const report = withNativeWorkspace({ factorio: values.factorio }, ({ scratch, proofs, run }) => {
  const scenario = join(scratch, 'scenarios', 'hybrid-mall');
  mkdirSync(scenario, { recursive: true });
  copyFileSync(fileURLToPath(new URL('./verify.lua', import.meta.url)), join(scenario, 'control.lua'));
  copyFileSync(fileURLToPath(new URL('./verify-demand.lua', import.meta.url)), join(scenario, 'verify-demand.lua'));
  const fixture = writeFixture(scenario, 'verify', { blueprint: blueprint.trim(), spec, researched, warmup, minutes });
  copyFileSync(fixture, join(scenario, 'fixture.lua'));
  const path = join(proofs, 'hybrid.json');
  try {
    run(['--test-scenario', 'hybrid-mall', '--test-ticks', String((warmup + minutes) * 3600 + 120)], 'Hybrid mall native delivery');
  } catch (error) {
    if (!existsSync(path)) throw error;
  }
  return JSON.parse(readFileSync(path, 'utf8'));
});
writeFileSync(join(destination, 'M03-hybrid-mall-native.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ pass: report.pass, error: report.error, outputs: report.outputs?.map(({ item, perMinute }) => [item, perMinute]),
  lanePairs: report.buses?.map(bus => bus.correct), samePower: report.singlePowerNetwork, checks: report.checks }));
if (!report.pass) process.exitCode = 1;
