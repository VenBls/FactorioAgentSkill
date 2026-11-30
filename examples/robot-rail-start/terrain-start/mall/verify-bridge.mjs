import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { decodeBlueprint, designBlueprint } from '../../../../lib/index.mjs';
import { withNativeWorkspace, writeFixture } from '../../commission/commission-save.mjs';
import { mallLayout, transformLayout, translatePoint } from '../../site-plan.mjs';
import { combineLayouts } from '../workshops.mjs';
import { terrainMask } from '../workshop-sites.mjs';
import { addCatalogIronTap, planCatalogBridge, prepareHybridCatalog } from './bridge.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string' }, factorio: { type: 'string' }, minutes: { type: 'string', default: '36' },
  terrain: { type: 'string' }, geometry: { type: 'string' },
} });
if (positionals.length !== 1 || !values.out) {
  throw new Error('Usage: node verify-bridge.mjs WORKSHOP-PLACEMENT.json --out REPORT.json [--terrain SURVEY.json] [--geometry WORLD.txt]');
}
const minutes = Number(values.minutes);
if (!Number.isSafeInteger(minutes) || minutes < 22 || minutes > 60) throw new Error('Choose 22 to 60 game minutes');
const choices = JSON.parse(readFileSync(positionals[0], 'utf8'));
const path = name => fileURLToPath(new URL(name, import.meta.url));
const blueprintText = readFileSync(path('./M03-hybrid-mall.txt'), 'utf8');
const manifest = JSON.parse(readFileSync(path('./M03-hybrid-mall.json'), 'utf8'));
if (manifest.blueprintSha256 !== createHash('sha256').update(blueprintText).digest('hex')) throw new Error('Hybrid geometry changed');
const hybrid = addCatalogIronTap({ ...decodeBlueprint(blueprintText).blueprint, ...manifest }, { gear: true });
const catalog = prepareHybridCatalog(mallLayout(), hybrid.outputs);
const bulkPlacement = choices.workshops.find(row => row.id === 'mall-bulk');
const catalogPlacement = choices.workshops.find(row => row.id === 'mall-catalog');
const place = (component, { factoryOrigin, turns }) => transformLayout(component, factoryOrigin, turns);
const mark = ({ factoryOrigin, turns }, position) => translatePoint(position, factoryOrigin, turns);
const ports = (source, placement, medium) => source.map(row => ({
  ...row, medium, position: mark(placement, row.position), direction: ((row.direction ?? 4) + placement.turns * 4) % 16,
}));
const shops = [place(hybrid, bulkPlacement), place(catalog, catalogPlacement)];
const survey = values.terrain ? JSON.parse(readFileSync(values.terrain, 'utf8')) : null;
const terrain = survey ? terrainMask(survey) : { isAvailable: () => true };
const geometry = values.geometry ? decodeBlueprint(readFileSync(values.geometry, 'utf8')).blueprint.entities
  : shops.flatMap(row => row.entities);
const bridge = planCatalogBridge(hybrid, catalog, bulkPlacement, catalogPlacement, geometry, terrain);
const combined = combineLayouts([...shops, bridge]);
const blueprint = designBlueprint({ ...combined, label: 'M03 + M02 原生物流桥验证' }).blueprint;
const bodyRows = catalog.machineAnchors.filter(({ item }) => ['iron-gear-wheel', 'pipe', 'engine-unit', 'locomotive', 'train-stop'].includes(item));
const data = {
  blueprint, entities: combined.entities.length, minutes, reach: bridge.reach, researched: catalog.plan.researched,
  placementBridge: { seed: survey?.seed, roboports: bridge.roboports, power: bridge.power, spans: bridge.spans },
  placements: { bulkPlacement, catalogPlacement }, power: [mark(bulkPlacement, hybrid.power),
    mark(catalogPlacement, catalog.power), ...(bridge.power ? [bridge.power] : [])],
  inputs: ports(hybrid.solidInputs, bulkPlacement, 'belt'),
  fluids: ports(catalog.fluidInputs, catalogPlacement, 'pipe'),
  provider: mark(bulkPlacement, hybrid.catalogIronTap),
  dedicatedGear: mark(bulkPlacement, hybrid.catalogGearTap),
  requester: mark(catalogPlacement, catalog.sharedIronRequester),
  catalogDuplicatesRemoved: catalog.catalogDuplicatesRemoved,
  sharedEngineFeed: catalog.sharedEngineFeed,
  highOutputs: hybrid.outputs.filter(({ pickup }) => pickup).map(({ item, stock }) => ({ item, stock: mark(bulkPlacement, stock) })),
  targets: bodyRows.map(row => ({ ...row, position: mark(catalogPlacement, row.position) })),
};
const report = withNativeWorkspace({ factorio: values.factorio }, ({ scratch, proofs, run }) => {
  const scenario = join(scratch, 'scenarios', 'hybrid-catalog');
  mkdirSync(scenario, { recursive: true });
  copyFileSync(path('./verify-bridge.lua'), join(scenario, 'control.lua'));
  copyFileSync(path('./verify-demand.lua'), join(scenario, 'verify-demand.lua'));
  copyFileSync(writeFixture(scenario, 'verify', data), join(scenario, 'fixture.lua'));
  const result = join(proofs, 'catalog-bridge.json');
  try {
    run(['--test-scenario', 'hybrid-catalog', '--test-ticks', String(minutes * 3600 + 120)], 'Hybrid catalog native transfer');
  } catch (error) {
    if (!existsSync(result)) throw error;
  }
  return JSON.parse(readFileSync(result, 'utf8'));
});
const output = resolve(values.out);
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ output, pass: report.pass, error: report.error, reach: report.reach,
  items: report.items, network: report.singleNetwork, robots: report.robots }));
if (!report.pass) process.exitCode = 1;
