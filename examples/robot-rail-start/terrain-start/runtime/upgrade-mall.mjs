import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { decodeBlueprint, encodeBlueprint } from '../../../../lib/blueprint.mjs';
import { patchArchive, withNativeWorkspace, writeFixture } from '../../commission/commission-save.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  output: { type: 'string' }, report: { type: 'string' }, factorio: { type: 'string' },
  'settle-minutes': { type: 'string', default: '4' }, 'layout-only': { type: 'boolean' },
} });
if (positionals.length !== 3 || !values.output?.endsWith('.zip') || !values.report) {
  throw Error('Usage: node upgrade-mall.mjs SOURCE.zip OLD-WORLD NEW-WORLD --output SAVE.zip --report REPORT.json [--layout-only] [--settle-minutes N]');
}
const [input, previous, next] = positionals;
const source = resolve(input);
const destination = resolve(values.output);
const reportPath = resolve(values.report);
const settle = Number(values['settle-minutes']);
if (destination === reportPath || existsSync(destination) || existsSync(reportPath)) {
  throw Error('Choose new, distinct save and report paths.');
}
if (!Number.isSafeInteger(settle) || settle < 0 || settle > 45) throw Error('Use 0–45 whole game minutes to settle.');
const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const world = dir => decodeBlueprint(read(join(dir, 'world-geometry.txt'))).blueprint;
const before = world(previous), after = world(next);
const plan = json(join(next, 'world-plan.json'));
const oldPlan = json(join(previous, 'world-plan.json'));
const demand = json(join(next, 'demand-chain.json'));
const area = plan.areas.find(row => row.id === 'mall-bulk');
const serviceAreas = plan.areas.filter(row => row.id === 'mall-bulk' || row.id === 'mall-catalog');
if (!area || oldPlan.seed !== plan.seed || JSON.stringify(oldPlan.areas) !== JSON.stringify(plan.areas)) {
  throw Error('Expected both layout plans for the same surveyed starter and workshop boundaries.');
}
const allowed = new Set(['fast-transport-belt','fast-underground-belt','fast-splitter','assembling-machine-1','assembling-machine-2','electric-furnace',
  'assembling-machine-3','fast-inserter','long-handed-inserter','bulk-inserter','steel-chest','requester-chest',
  'passive-provider-chest','substation','decider-combinator','roboport']);
const key = row => `${row.name}@${row.position.x},${row.position.y}`;
const body = ({ entity_number, ...row }) => JSON.stringify(row);
const configuration = entities => new Set(entities.map(body));
const difference = (entities, target) => entities.filter(row => !target.has(body(row)));
const remove = difference(before.entities, configuration(after.entities));
const add = difference(after.entities, configuration(before.entities));
const removeKeys = new Set(remove.map(key));
const allowedAt = ({ name, position: { x, y } }) => allowed.has(name) && serviceAreas.some(({ pad }) =>
  x >= pad.left - 6 && x <= pad.right + 6 && y >= pad.top - 6 && y <= pad.bottom + 6);
const outside = [...remove, ...add].filter(row => !allowedAt(row));
if (outside.length) throw Error('Mall upgrade includes changes outside the scope: ' + JSON.stringify(outside.slice(0, 12)));
const addKeys = new Set(add.map(key));
const point = row => ({ name: row.name, position: row.position });
function wires(blueprint) {
  const byId = new Map(blueprint.entities.map(row => [row.entity_number, row]));
  return new Map((blueprint.wires ?? []).map(([a, fromConnector, b, toConnector]) => {
    const from = point(byId.get(a)), to = point(byId.get(b));
    const id = [`${key(from)}#${fromConnector}`, `${key(to)}#${toConnector}`].sort().join('/');
    return [id, { from, to, fromConnector, toConnector }];
  }));
}
const oldWires = wires(before), newWires = wires(after);
const cutWires = [...oldWires].filter(([id, row]) => !newWires.has(id) && !removeKeys.has(key(row.from)) && !removeKeys.has(key(row.to)))
  .map(([, row]) => row);
const connectWires = [...newWires].filter(([id, row]) => !oldWires.has(id) || addKeys.has(key(row.from)) || addKeys.has(key(row.to)))
  .map(([, row]) => row);
const anchor = area.factoryOrigin;
const asset = { id: 'Mall upgrade', position: anchor, origin: { x: 0, y: 0 },
  clearCollisions: { natural: true, naturalPadding: 0.5 },
  blueprint: encodeBlueprint({ blueprint: { item: 'blueprint', version: after.version, entities: add.map((row, index) => ({ ...row,
    entity_number: index + 1, position: { x: row.position.x - anchor.x, y: row.position.y - anchor.y } })) } }) };
const initialHash = hash(source);
const modules = [['construction','../../native/build-world.lua'], ['fleet','../../commission/fleet-launch.lua'],
  ['dispatch','./dispatch.lua']];
const bootstrap = modules.map(([name,file]) => `local ${name} = (function()\n${read(new URL(file, import.meta.url))}\nend)()\n`).join('') +
  read(new URL('./upgrade-mall.lua', import.meta.url));
withNativeWorkspace({ factorio: values.factorio }, ({ scratch, saves, proofs, run }) => {
  const archive = join(saves, basename(destination));
  const original = join(scratch, 'original.lua');
  writeFileSync(join(scratch, 'bootstrap.lua'), bootstrap);
  copyFileSync(source, archive);
  if (hash(archive) !== initialHash) throw Error('The starter changed during copying.');
  patchArchive(archive, 'Attach', original, scratch, writeFixture(scratch, 'upgrade', { asset, remove: remove.map(point), add: add.map(point),
    cutWires, connectWires, bulkPad: area.pad, recovery: { x: anchor.x + 2, y: anchor.y - 6 }, demand,
    layoutOnly: values['layout-only'] }));
  run(['--test-save', archive, '--test-arg', 'inspect', '--test-ticks', '60'], 'Read start tick and verify existing mall');
  const initial = json(join(proofs, 'mall-upgrade-inspect.json'));
  run(['--load-game', archive, '--until-tick', String(initial.tick + settle * 3600 + 1)], 'Apply mall layout and dedicated freight');
  const result = json(join(proofs, 'mall-upgrade.json'));
  mkdirSync(dirname(reportPath), { recursive: true });
  if (!result.pass || result.tick !== initial.tick) {
    writeFileSync(reportPath, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    throw Error(result.error ?? 'The upgrade never applied at the expected tick.');
  }
  patchArchive(archive, 'Restore', original, scratch);
  run(['--benchmark', archive, '--benchmark-ticks', '10'], 'Stock Freeplay reopen');
  if (hash(source) !== initialHash) throw Error('Original save changed');
  const report = { ...result, inputSha256: initialHash, saveSha256: hash(archive),
    mapBlueprintSha256: plan.blueprintSha256, settledGameMinutes: settle };
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(archive, destination, constants.COPYFILE_EXCL);
  console.log(JSON.stringify({ pass: true, destination, reportPath, trains: result.traffic.trains, placed: result.placed }));
});
