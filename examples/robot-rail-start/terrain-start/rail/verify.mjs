import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { withNativeWorkspace, writeFixture } from '../../commission/commission-save.mjs';
import { createTerrainRail } from './network.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  report: { type: 'string' }, factorio: { type: 'string' }, synthetic: { type: 'boolean' },
  'keep-workdir': { type: 'boolean' },
} });
if ((values.synthetic ? positionals.length > 0 : positionals.length !== 1) || !values.report) {
  throw new Error('Usage: node verify.mjs RAIL.json --report FILE [--factorio PATH], or --synthetic --report FILE');
}
const synthetic = () => createTerrainRail({
  survey: { bounds: { left: -582, top: -240, right: 710, bottom: 402 },
    waterRows: Array.from({ length: 642 }, () => '.'.repeat(1292)), cliffs: [], ores: {} },
  districts: [
    { id: 'iron', origin: { x: -301, y: -95 }, turns: 0, stops: [{ label: 'test-iron-load', mode: 'load', item: 'iron-ore' }] },
    { id: 'factory', origin: { x: 511, y: 181 }, turns: 2, stops: [
      { label: 'test-iron-unload', mode: 'unload', item: 'iron-ore' },
      { label: 'test-plate-load', mode: 'load', item: 'iron-plate' },
    ] },
  ],
});
const input = values.synthetic ? null : readFileSync(resolve(positionals[0]), 'utf8');
const plan = input === null ? synthetic() : JSON.parse(input);
const { entities, stations, wires, power } = plan;
const rails = ['straight-rail', 'curved-rail-a', 'curved-rail-b', 'half-diagonal-rail'];
const fixture = {
  entities: [...entities].sort((a, b) => Number(rails.includes(b.name)) - Number(rails.includes(a.name))),
  stations, wires, power, shortSignalApproaches: plan.shortSignalApproaches,
};
const report = withNativeWorkspace({ factorio: values.factorio, keepWorkdir: values['keep-workdir'] }, ({ scratch, proofs, run }) => {
  const name = 'terrain-rail-proof';
  const scenario = join(scratch, 'scenarios', name);
  mkdirSync(scenario, { recursive: true });
  copyFileSync(new URL('./verify.lua', import.meta.url), join(scenario, 'control.lua'));
  copyFileSync(writeFixture(scenario, 'verify', fixture), join(scenario, 'fixture.lua'));
  const proof = join(proofs, 'terrain-rail.json');
  try {
    run(['--test-scenario', name, '--test-ticks', '121000'], 'Native double-track proof');
  } catch (error) {
    if (!existsSync(proof)) throw error;
  }
  return JSON.parse(readFileSync(proof, 'utf8'));
});
const output = resolve(values.report);
mkdirSync(dirname(output), { recursive: true });
const sourcePlanSha256 = input === null ? undefined : createHash('sha256').update(input).digest('hex');
writeFileSync(output, JSON.stringify({ ...report, sourcePlanSha256, planned: plan.audit }, null, 2) + '\n');
console.log(JSON.stringify({ report: output, ...report }));
if (!report.pass) process.exitCode = 1;
