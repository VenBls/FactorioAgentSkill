import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { withNativeWorkspace, writeFixture } from '../../commission/commission-save.mjs';
import { planFreight } from '../freight.mjs';

const { values } = parseArgs({ options: { report: { type: 'string' }, factorio: { type: 'string' } } });
if (!values.report) throw new Error('Usage: node verify-freight-cycle.mjs --report FILE [--factorio PATH]');
const output = resolve(values.report);
if (existsSync(output)) throw new Error('Choose a new --report path');

const quarterTurn = [
  ['curved-rail-a', 3, 0, 6], ['curved-rail-b', 8, 2, 6], ['curved-rail-b', 12, 6, 0],
  ['curved-rail-a', 14, 11, 0], ['straight-rail', 14, 14, 0],
];
const sideRails = [
  ...Array.from({ length: 51 }, (_, index) => ['straight-rail', -50 + index * 2, -64, 4]),
  ...quarterTurn.map(([name, x, y, direction]) => [name, x + 50, y - 64, direction]),
];
const rails = new Map();
for (let side = 0; side < 4; side++) {
  for (const [name, x, y, heading] of sideRails) {
    const [dx, dy] = [[x, y], [-y, x], [-x, -y], [y, -x]][side];
    const position = { x: dx + 1, y: dy + 1 };
    const direction = (heading + side * 4) % (name === 'straight-rail' ? 8 : 16);
    rails.set(`${name}:${position.x}:${position.y}:${direction}`, { name, position, direction });
  }
}
const names = ['cargo', 'fluid', 'cargo-restricted', 'reservation', 'same-name-stops'];
const cases = withNativeWorkspace({ factorio: values.factorio }, ({ scratch, proofs, run }) => {
  const scenarioName = 'dispatch-cycle-proof';
  const scenario = join(scratch, 'scenarios', scenarioName);
  mkdirSync(scenario, { recursive: true });
  copyFileSync(new URL('./verify-freight-cycle.lua', import.meta.url), join(scenario, 'control.lua'));
  copyFileSync(new URL('./dispatch.lua', import.meta.url), join(scenario, 'dispatch.lua'));
  copyFileSync(new URL('../../native/build-world.lua', import.meta.url), join(scenario, 'construction.lua'));
  writeFileSync(join(scenario, 'rail_start_fixture.lua'), 'return "{}"\n');
  return names.map((name) => {
    const material = name === 'fluid' ? { fluid: 'crude-oil' } : { item: 'stone' };
    const rate = name === 'cargo-restricted' ? 158 : 1_800;
    const plan = planFreight([
      { ...material, mode: 'load', label: 'Source', wagons: 4, rate },
      { ...material, mode: 'unload', label: 'Target', district: 'test', wagons: 4, rate },
    ]);
    const [route] = plan.trains;
    if (material.item && name !== 'cargo-restricted') {
      route.cargoSlots = Array(route.wagonCount).fill(40);
      route.batch = route.capacity;
    }
    const fixture = { name, rails: [...rails.values()], plan };
    copyFileSync(writeFixture(scenario, 'probe', fixture), join(scenario, 'fixture.lua'));
    const proof = join(proofs, name + '.json');
    try {
      run(['--test-scenario', scenarioName, '--test-ticks', '12000'], 'Native freight cycle proof for ' + name);
    } catch (error) {
      if (!existsSync(proof)) throw error;
    }
    return JSON.parse(readFileSync(proof, 'utf8'));
  });
});
const pass = cases.every((row) => row.pass);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify({ pass, cases }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ pass, output, cases: cases.map(({ name, pass, error }) => ({ name, pass, error })) }));
if (!pass) process.exitCode = 1;
