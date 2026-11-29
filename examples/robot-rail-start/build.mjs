import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { designBlueprint } from '../../lib/index.mjs';
import { items } from '../m01-mall/recipes.mjs';
import { createPowerPlan } from './power.mjs';
import { createRouter } from './routing.mjs';
import { createStarterSitePlan, translatePoint } from './site-plan.mjs';
import { createCitySitePlan } from './city-sites.mjs';
import { createNaturalSourcePlan } from './sources-plan.mjs';

const { values } = parseArgs({ options: {
  survey: { type: 'string', default: 'out/robot-rail-start/survey/script-output/nauvis-survey.json' },
  output: { type: 'string' },
  'four-track': { type: 'boolean', default: false },
} });
const destination = resolve(values.output ?? (values['four-track'] ? 'out/robot-rail-start/four-track' : 'out/robot-rail-start/world'));
await mkdir(destination, { recursive: true });
const survey = JSON.parse(await readFile(values.survey, 'utf8'));
const site = values['four-track'] ? createCitySitePlan() : createStarterSitePlan();
const natural = createNaturalSourcePlan(survey, site);
const workshops = site.works.map(({ layout }) => layout);
const components = [{ entities: site.rail.entities, wires: [] }, ...workshops, ...natural.layouts];
const router = createRouter(components.flatMap(({ entities }) => entities));
const passages = [];
const failures = [];
const linkOrder = [...site.paths, ...natural.links].sort((a, b) => {
  const kind = Number(a.source.medium === 'belt') - Number(b.source.medium === 'belt');
  if (kind) return kind;
  const distance = ({ source, destination }) =>
    Math.abs(source.position.x - destination.position.x) + Math.abs(source.position.y - destination.position.y);
  return distance(a) - distance(b);
});
router.protectEndpoints(linkOrder);
for (const passage of linkOrder) {
  const from = passage.source, to = passage.destination;
  const title = passage.train ?? (from.item ?? from.fluid);
  try {
    const route = { title, source: from, destination: to, ...router.route(from, to) };
    passages.push(route);
    console.log(`${passages.length + failures.length}/${linkOrder.length} ${title} · ${route.stages} route stages`);
  } catch (error) {
    failures.push({ title, source: from, destination: to, error: error.message });
    console.log(error.message);
  }
}
await writeFile(join(destination, 'material-links.json'), JSON.stringify({ passages, failures }, null, 2) + '\n');
if (failures.length) throw new Error(`${failures.length} of ${linkOrder.length} production links are blocked. See material-links.json.`);
components.push({ entities: router.entities, wires: [] });

function flatten(components) {
  const entities = [];
  const wires = [];
  for (const layout of components) {
    const mapping = new Map();
    for (const source of layout.entities) {
      const entity_number = entities.length + 1;
      if (source.entity_number != null) mapping.set(source.entity_number, entity_number);
      entities.push({ ...source, entity_number });
    }
    for (const [a, ac, b, bc] of layout.wires ?? []) {
      if (!mapping.has(a) || !mapping.has(b)) throw new Error('Wire references an unavailable entity');
      wires.push([mapping.get(a), ac, mapping.get(b), bc]);
    }
  }
  return { entities, wires };
}

const mall = site.works.find(({ id }) => id === 'mall').layout;
const powerPlant = site.works.find(({ id }) => id === 'steam-power').layout;
const suppliedAt = powerPlant.ports.find(({ role }) => role === 'power').position;
const combined = flatten(components);
const power = createPowerPlan(combined.entities, combined.wires, [suppliedAt], router.occupied);
const blueprint = designBlueprint({
  label: values['four-track'] ? '机器人铁路开局 · 四轨环岛' : '机器人铁路开局 · 整体部署',
  description: values['four-track']
    ? '每向两股主路、四向环岛、煤炭加油与四车厢站场。'
    : '新地星铁路环线、四车厢候车站、机器人超市、输料和供电。',
  entities: power.entities,
  wires: power.wires,
});
const exchange = blueprint.blueprint + '\n';
await writeFile(join(destination, 'world-geometry.txt'), exchange);

const stock = [...workshops.flatMap(({ startup }) => startup ?? []), ...(site.service?.fuelStocks ?? [])];
const fluids = [];
for (const dock of site.rail.stops) {
  const material = dock.item ?? dock.fluid;
  if (dock.district === 'mall' && dock.item) {
    for (const position of dock.buffers) {
      stock.push({ position, name: 'steel-chest', item: material, count: (items[material]?.stackSize ?? 100) * 4 });
    }
  }
  if (dock.fluid && dock.district === 'mall') {
    for (const position of dock.buffers) {
      fluids.push({ position, name: 'storage-tank', fluid: material, amount: 8000, temperature: material === 'water' ? 15 : 25 });
    }
  }
  if (dock.district === 'steam-power' && dock.item === 'coal' || dock.label === '木材|输出') {
    for (const position of dock.buffers) {
      stock.push({ position, name: 'steel-chest', item: material, count: (items[material]?.stackSize ?? 100) * 8 });
    }
  }
}
for (const output of mall.outputs) {
  stock.push({
    position: translatePoint(output.position, mall.origin, mall.turns),
    name: 'passive-provider-chest',
    item: output.item,
    count: output.stackSize * output.defaultStacks,
  });
}
for (const position of mall.roboports) {
  stock.push({ name: 'roboport', position, item: 'logistic-robot', count: 60, inventory: 'roboport_robot' });
  stock.push({ name: 'roboport', position, item: 'construction-robot', count: 12, inventory: 'roboport_robot' });
}

function vacantNear(position, occupied) {
  const x = Math.floor(position.x), y = Math.floor(position.y);
  for (let radius = 0; radius <= 12; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        if (!occupied.has((x + dx) + ',' + (y + dy))) return { x: x + dx + 0.5, y: y + dy + 0.5 };
      }
    }
  }
  throw new Error('No clear starting position next to the mall');
}

const armor = vacantNear(site.spawn, power.occupiedTiles);
power.occupiedTiles.add(Math.floor(armor.x) + ',' + Math.floor(armor.y));
const spawn = vacantNear({ x: armor.x, y: armor.y + 2 }, power.occupiedTiles);
const clearing = new Map();
for (const { position } of [...power.entities, { position: armor }, { position: spawn }]) {
  const x = Math.floor(position.x / 16) * 16;
  const y = Math.floor(position.y / 16) * 16;
  clearing.set(x + ',' + y, { left_top: { x: x - 3, y: y - 3 }, right_bottom: { x: x + 19, y: y + 19 } });
}
const fixture = {
  seed: survey.seed,
  spawn,
  armor: { position: armor },
  disableCrashsite: true,
  skipIntro: true,
  researched: site.researched,
  clearNatural: [...clearing.values()],
  tags: [
    { text: '传说机械装甲与建设机器人', position: armor },
    ...site.works.map(({ label, layout }) => ({ text: label, position: layout.origin })),
    ...(site.city?.grid.flat().map(({ origin }, index) => ({ text: '四轨环岛 ' + (index + 1), position: origin })) ?? []),
    ...(site.service ? [
      { text: '候车场 · ' + site.service.capacity.waitingTrains + ' 个泊位', position: site.service.parking[0].station.position },
      { text: '煤炭加油区', position: site.service.stops.find(({ kind }) => kind === 'fueling').station.position },
    ] : []),
  ],
  blueprints: [{
    id: 'nauvis-robot-rail-start',
    path: 'world-geometry.txt',
    origin: { x: 0, y: 0 },
    position: { x: 0, y: 0 },
    foundation: 'landfill',
  }],
  stock,
  fluids,
  railAudit: site.rail.stops,
  ...(site.fleet ? { fleet: site.fleet } : {}),
  powerAudit: [{ position: suppliedAt, name: 'medium-electric-pole', requireGeneration: true }],
  powerAuditTicks: 3600,
  expectedPowerNetworks: 1,
  expectedWorkingWaterSources: 2,
  logisticsAudit: {
    roboports: mall.roboports,
    pickup: mall.outputs.filter(({ pickup }) => pickup).map((output) => ({
      item: output.item, position: translatePoint(output.position, mall.origin, mall.turns),
    })),
  },
};
await writeFile(join(destination, 'fixture.json'), JSON.stringify(fixture, null, 2) + '\n');
const report = {
  seed: survey.seed,
  blueprintSha256: createHash('sha256').update(exchange).digest('hex'),
  entities: power.entities.length,
  stops: site.rail.stops,
  workshops: site.works.map(({ id, label, layout }) => ({
    id, label, origin: layout.origin, direction: layout.turns * 4, ratings: layout.ratings, ports: layout.ports,
  })),
  naturalTerrain: natural.terrain,
  ...(site.city ? {
    roads: site.city.lanes,
    roundabouts: site.city.grid.flat().map(({ origin, ports }) => ({ origin, ports })),
    service: site.service.capacity,
    fleet: site.fleet,
  } : {}),
  power: { networks: power.networksAfter, addedPoles: power.addedPoles, maxDegree: power.maximumCopperDegree },
  spawn,
  armor,
};
await writeFile(join(destination, 'site-manifest.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`${power.entities.length} entities, ${report.stops.length} stops, ${report.workshops.length} powered workshops.`);
