import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';
import { createChemistry, createOilRefining } from '../../robot-rail-start/industries/chemistry.mjs';

const label = '蓝瓶专精工场 · 铁铜钢、煤、原油和水';
const sectionPitch = 180;
const sectionCount = 4;
const outputColumn = 200;
const powerColumn = 33;
const fluidColumns = { crude: 22, water: 26 };
const solidFeed = [
  { name: 'iron-plate', x: 2, branch: 58, demand: 1680 },
  { name: 'copper-plate', x: 7, branch: 64, demand: 1800 },
  { name: 'steel-plate', x: 12, branch: 70, demand: 240 },
  { name: 'coal', x: 17, branch: 25, demand: 360 },
];
const localMaterials = [
  'iron-plate', 'copper-plate', 'steel-plate',
  'green-wire', 'red-wire', 'electronic-circuit', 'advanced-circuit', 'iron-gear-wheel',
  'pipe', 'engine-unit', 'sulfur', 'plastic-bar',
];
const stages = [
  { recipe: 'copper-cable', count: 4, product: 'green-wire', near: ['copper-plate', 2], outputArms: 2 },
  { recipe: 'electronic-circuit', count: 3, product: 'electronic-circuit', near: ['green-wire', 3], lower: ['iron-plate', 2] },
  { recipe: 'copper-cable', count: 3, product: 'red-wire', near: ['copper-plate', 2], outputArms: 2 },
  { recipe: 'advanced-circuit', count: 14, product: 'advanced-circuit', near: ['red-wire', 1], far: 'electronic-circuit', lower: ['plastic-bar', 1] },
  { recipe: 'iron-gear-wheel', count: 2, product: 'iron-gear-wheel', near: ['iron-plate', 2], outputArms: 2 },
  { recipe: 'pipe', count: 2, product: 'pipe', near: ['iron-plate', 2], outputArms: 2 },
  { recipe: 'engine-unit', count: 15, product: 'engine-unit', near: ['iron-gear-wheel', 1], far: 'steel-plate', lower: ['pipe', 1] },
  { recipe: 'chemical-science-pack', count: 18, near: ['advanced-circuit', 1], far: 'sulfur', lower: ['engine-unit', 1] },
];

function horizontal(builder, first, last, y, crossings, endDirection) {
  const sign = Math.sign(last - first);
  const direction = sign > 0 ? east : west;
  const barriers = new Map();
  for (const crossing of crossings) {
    const [left, right] = Array.isArray(crossing) ? crossing : [crossing, crossing];
    const enter = sign > 0 ? left - 1 : right + 1;
    const leave = sign > 0 ? right + 1 : left - 1;
    if (sign * (enter - first) > 0 && sign * (last - leave) >= 0) barriers.set(enter, leave);
  }
  for (let x = first; sign * (last - x) >= 0; x += sign) {
    if (barriers.has(x)) {
      builder.tile('fast-underground-belt', x, y, { direction, type: 'input' });
      const exit = barriers.get(x);
      builder.tile('fast-underground-belt', exit, y, { direction, type: 'output' });
      x = exit;
    } else {
      builder.belt(x, y, x === last ? endDirection ?? direction : direction);
    }
  }
}

function eastPipe(builder, first, last, y, crossing) {
  builder.pipes(first, y, crossing - 2, y);
  builder.tile('pipe-to-ground', crossing - 1, y, { direction: west });
  builder.tile('pipe-to-ground', crossing + 1, y, { direction: east });
  builder.pipes(crossing + 2, y, last, y);
}

function getPort(component, material) {
  const port = component.ports.find(({ role, item, fluid }) => (material === 'power' && role === 'power') || material === (item ?? fluid));
  if (!port) throw new Error('Missing component port for ' + material);
  return { x: port.position.x - 0.5, y: port.position.y - 0.5, entityNumber: port.entityNumber };
}

function tap(builder, x, y) {
  builder.add('fast-splitter', x + 1, y - 0.5, { direction: south }, 2, 1);
}

function addPowerSpur(builder, backbone, target) {
  const y = target.position.y - 0.5;
  let x = powerColumn;
  let previous = backbone.get(y);
  if (!previous) {
    previous = builder.pole(x, y);
    backbone.set(y, previous);
  }
  while (target.position.x - previous.position.x > 9) {
    let next = x + 8;
    while (next > x && builder.occupied.has(`${next},${y}`)) next--;
    if (next === x) throw new Error('No clear power relay at row ' + y);
    const relay = builder.pole(next, y);
    builder.wire(previous, relay);
    previous = relay;
    x = next;
  }
  builder.wire(previous, target);
}

function addChemistry(builder, powerTargets, top, buses) {
  const refinery = builder.append(createOilRefining({ refineries: 5, advanced: false }), 41, top);
  const plastic = builder.append(createChemistry('plastic-bar', { machines: 2 }), 100, top + 8);
  const sulfur = builder.append(createChemistry('sulfur', { machines: 1 }), 100, top + 30);
  for (const block of [refinery, plastic, sulfur]) {
    powerTargets.push(builder.entities[getPort(block, 'power').entityNumber - 1]);
  }

  const crude = getPort(refinery, 'crude-oil');
  const gas = getPort(refinery, 'petroleum-gas');
  const plasticGas = getPort(plastic, 'petroleum-gas');
  const sulfurGas = getPort(sulfur, 'petroleum-gas');
  const water = getPort(sulfur, 'water');
  const coal = getPort(plastic, 'coal');
  const gasColumn = 89;
  const gasGap = top + solidFeed.at(-1).branch;
  eastPipe(builder, fluidColumns.crude + 1, crude.x - 1, crude.y, fluidColumns.water);
  builder.pipes(gas.x + 1, gas.y, gasColumn - 1, gas.y);
  builder.pipes(gasColumn, gas.y, gasColumn, gasGap - 2);
  builder.pipeTunnel(gasColumn, gasGap - 1, water.y + 1);
  builder.pipes(gasColumn, water.y + 2, gasColumn, sulfurGas.y);
  builder.pipes(gasColumn + 1, plasticGas.y, plasticGas.x - 1, plasticGas.y);
  builder.pipes(gasColumn + 1, sulfurGas.y, sulfurGas.x - 1, sulfurGas.y);
  builder.pipes(fluidColumns.water + 1, water.y, water.x - 1, water.y);

  const coalFeed = solidFeed.at(-1);
  tap(builder, coalFeed.x, gasGap);
  horizontal(builder, coalFeed.x + 1, 96, gasGap, Object.values(fluidColumns), north);
  builder.belts(96, gasGap - 1, 96, coal.y, north, east);
  builder.belts(97, coal.y, coal.x - 1, coal.y, east);

  for (const [block, item, row] of [[sulfur, 'sulfur', 46], [plastic, 'plastic-bar', 50]]) {
    const exit = getPort(block, item);
    const turn = exit.x + 2;
    builder.belt(exit.x + 1, exit.y, east);
    builder.belts(turn, exit.y, turn, top + row - 1, south);
    horizontal(builder, turn, buses.get(item).x + 1, top + row, []);
    buses.get(item).first = top + row - 1;
  }
}

function feedSection(builder, top, buses) {
  const allColumns = [...solidFeed.map(({ x }) => x), ...Object.values(fluidColumns), ...[...buses.values()].map(({ x }) => x)];
  for (const { name, x, branch } of solidFeed.slice(0, -1)) {
    const row = top + branch;
    tap(builder, x, row);
    horizontal(builder, x + 1, 31, row, allColumns, north);
    builder.belt(31, row - 1, north);
    // A single lane of yellow belt caps each branch at 7.5 items/s.
    for (let column = 30; column <= 32; column++) {
      builder.tile('transport-belt', column, row - 2, { direction: east });
    }
    const bus = buses.get(name);
    horizontal(builder, 33, bus.x - 1, row - 2, allColumns);
    builder.belt(bus.x, row - 2, south);
    bus.first = row - 1;
  }
}

function addStage(builder, powerTargets, buses, stage, base) {
  const first = 101;
  const last = first + 5 * (stage.count - 1) + 2;
  const { near, far, lower, product, recipe } = stage;
  let previous;
  for (let number = 0; number < stage.count; number++) {
    const x = first + 5 * number;
    builder.add('assembling-machine-2', x + 1.5, base + 4.5, { recipe }, 3, 3);
    for (let arm = 0; arm < near[1]; arm++) {
      builder.tile('fast-inserter', x + arm, base + 2, { direction: north });
    }
    if (far) builder.tile('long-handed-inserter', x + 2, base + 2, { direction: north });
    for (let arm = 0; arm < (stage.outputArms ?? 1); arm++) {
      builder.tile('fast-inserter', x + arm, base + 6, { direction: north });
    }
    if (lower) {
      for (let arm = 0; arm < lower[1]; arm++) {
        builder.tile('long-handed-inserter', x + 2 - arm, base + 6, { direction: south });
      }
    }
    const pole = builder.pole(x - 1, base + 4);
    if (previous) builder.wire(previous, pole);
    else powerTargets.push(pole);
    previous = pole;
  }
  const inputs = [[near[0], base + 1], [far, base], [lower?.[0], base + 8]].filter(([name]) => name);
  const crossings = (row) => [...buses.values()].map(({ x, branches }) => branches.has(row + 1) ? [x, x + 1] : x);
  for (const [name, row] of inputs) buses.get(name).branches.add(row);
  for (const [name, row] of inputs) {
    const bus = buses.get(name);
    horizontal(builder, bus.x + 1, last, row, crossings(row));
  }
  if (product) {
    const bus = buses.get(product);
    bus.first = base + 6;
    horizontal(builder, last, bus.x + 1, base + 7, crossings(base + 7));
  } else {
    horizontal(builder, first, outputColumn - 1, base + 7, []);
  }
}

function fillBuses(builder, buses) {
  for (const [item, { x, first, branches }] of buses) {
    const last = Math.max(...branches);
    if (!(first < last)) throw new Error('Missing producer or consumer for ' + item);
    for (let y = first; y < last; y++) {
      if (branches.has(y + 1)) tap(builder, x, y + 1);
      else builder.belt(x, y, south);
    }
  }
}

function workshop() {
  const builder = new Builder();
  const backbone = new Map([[0, builder.pole(powerColumn, 0)]]);
  const powerTargets = [];
  for (let index = 0; index < sectionCount; index++) {
    const top = index * sectionPitch;
    const buses = new Map(localMaterials.map((name, i) => [name, { x: 41 + i * 4, branches: new Set() }]));
    addChemistry(builder, powerTargets, top, buses);
    feedSection(builder, top, buses);
    for (const [stageIndex, stage] of stages.entries()) addStage(builder, powerTargets, buses, stage, top + 76 + stageIndex * 12);
    fillBuses(builder, buses);
  }
  const lastTop = (sectionCount - 1) * sectionPitch;
  for (const { name, x, branch, demand } of solidFeed) {
    for (let y = 0; y < lastTop + branch - 1; y++) {
      if (!builder.occupied.has(`${x},${y}`)) builder.belt(x, y, south);
    }
    builder.port('input', 'belt', name, x, 0, south, demand);
  }
  for (const [material, x, last, demand] of [
    ['crude-oil', fluidColumns.crude, 19, 20000],
    ['water', fluidColumns.water, 30, 1800],
  ]) {
    for (let y = 0; y <= lastTop + last; y++) {
      const position = y % sectionPitch;
      if (position === sectionPitch - 2) builder.add('pump', x + 0.5, y + 1, { direction: south }, 1, 2);
      else if (position !== sectionPitch - 1) builder.pipe(x, y);
    }
    builder.port('input', 'pipe', material, x, 0, south, demand);
  }
  for (let index = 1; index < sectionCount; index++) {
    const y = index * sectionPitch - 2;
    const relay = builder.pole(29, y);
    builder.wire(relay, builder.pole(24, y));
    powerTargets.push(relay);
  }
  for (const target of powerTargets) addPowerSpur(builder, backbone, target);
  const outputY = lastTop + 170;
  builder.belts(outputColumn, 166, outputColumn, outputY, south);
  builder.port('output', 'belt', 'chemical-science-pack', outputColumn, outputY, south, 240);
  builder.power(backbone.get(0));
  const ordered = [...backbone.entries()].sort(([a], [b]) => a - b);
  for (let i = 1; i < ordered.length; i++) {
    let [y, previous] = ordered[i - 1];
    const [nextY, target] = ordered[i];
    while (nextY - y > 8) {
      let next = y + 8;
      while (next > y && builder.occupied.has(`${powerColumn},${next}`)) next--;
      if (next === y) throw new Error('No clear backbone power relay at row ' + y);
      const relay = builder.pole(powerColumn, next);
      builder.wire(previous, relay);
      previous = relay;
      y = next;
    }
    builder.wire(previous, target);
  }
  return builder.finish({ productPerMinute: 240, feedItemsPerMinute: 1800 });
}

const output = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops/blue/', import.meta.url));
await mkdir(output, { recursive: true });
const { entities, wires, ports, bounds, ratings } = workshop();
const pitch = { x: bounds.maxX + 5, y: bounds.maxY + 5 };
const description = '北侧从左到右接铁板、铜板、钢材、煤炭、原油、水和电。南侧出蓝瓶 240/分钟。厂内制塑料、硫磺、内燃机和电路。';
const file = 'blue-science.txt';
const design = designBlueprint({
  label, description, icons: [{ index: 1, signal: { name: 'chemical-science-pack' } }],
  metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false },
  blocks: [{ id: 'blue', source: { blueprint: { entities, wires } } }],
});
const bytes = design.blueprint + '\n';
const entry = {
  name: 'blue-science', label, file, sha256: createHash('sha256').update(bytes).digest('hex'),
  entities: entities.length, bounds, pitch, ratings, ports, extendBeltPorts: true,
};
await writeFile(join(output, file), bytes);
const replicas = [
  { ...entry, name: 'blue-science-east-copy', anchor: { x: pitch.x, y: 0 } },
  { ...entry, name: 'blue-science-south-copy', anchor: { x: 0, y: pitch.y } },
];
await writeFile(join(output, 'interfaces.json'), JSON.stringify({ entries: [entry, ...replicas] }, null, 2) + '\n');
console.log(label, bounds, entities.length, 'entities');
