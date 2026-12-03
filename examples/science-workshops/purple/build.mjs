import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { createGreenCell } from '../../processing-cells/green.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';
import { createChemistry, createOilRefining } from '../../robot-rail-start/industries/chemistry.mjs';
import { recipes } from '../../m01-mall/recipes.mjs';

const finalRecipe = 'production-science-pack';
const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops/purple/', import.meta.url));
const name = 'purple-science';
const label = '紫瓶工场 · 原油到生产科技包';
const machine = 'assembling-machine-2';
const basicInputs = ['iron-plate', 'copper-plate', 'steel-plate', 'stone', 'stone-brick', 'coal', 'crude-oil'];
const solidInputs = basicInputs.slice(0, -1);
const beltCapacity = 1800;
const nominalFluidSupply = 14400;

function expandFlow(material, amount, consumed, produced) {
  if (basicInputs.includes(material)) {
    consumed[material] = (consumed[material] ?? 0) + amount;
    return;
  }
  const formula = recipes[material === 'petroleum-gas' ? 'basic-oil-processing' : material];
  produced[material] = (produced[material] ?? 0) + amount;
  const batches = amount / formula.products.find(({ name }) => name === material).amount;
  for (const ingredient of formula.ingredients) expandFlow(ingredient.name, batches * ingredient.amount, consumed, produced);
}

const materialPerPack = {};
const fabricationPerPack = {};
expandFlow(finalRecipe, 1, materialPerPack, fabricationPerPack);
const portSupplies = Object.fromEntries(basicInputs.map((item) => [item, item === 'crude-oil' ? nominalFluidSupply : beltCapacity]));
const capacity = Math.min(...basicInputs.map((item) => portSupplies[item] / materialPerPack[item]));
const inputRates = Object.fromEntries(basicInputs.map((item) => [item, materialPerPack[item] * capacity]));

const builder = new Builder();
const tracks = [...solidInputs, 'plastic-bar', 'electronic-circuit', 'copper-cable', 'advanced-circuit',
  'iron-stick', 'rail', 'electric-furnace', 'productivity-module'].map((item, index) => ({
  item, x: 2 + 4 * index, joins: new Set(), start: solidInputs.includes(item) ? 0 : Infinity, end: -1,
}));
const trackByItem = new Map(tracks.map((track) => [track.item, track]));
const left = tracks.at(-1).x + 7;
const roots = [];
const stageMachines = {};
const unusedMergeOutlets = [];

function joinAt(track, y) {
  if (track.joins.has(y)) throw new Error(`Two connections on ${track.item} at row ${y}.`);
  track.joins.add(y);
  builder.add('fast-splitter', track.x + 1, y + 0.5, { direction: south }, 2, 1);
}

function tunnelWest(fromX, toX, y) {
  builder.tile('fast-underground-belt', fromX, y, { direction: west, type: 'input' });
  builder.tile('fast-underground-belt', toX, y, { direction: west, type: 'output' });
}

function branch(item, y) {
  const track = trackByItem.get(item);
  joinAt(track, y - 1);
  track.end = Math.max(track.end, y - 1);
  let x = track.x + 1;
  for (const cross of tracks.filter(({ x }) => x > track.x)) {
    builder.belts(x, y, cross.x - 2, y, east);
    builder.beltTunnelEast(cross.x - 1, cross.x + 1, y);
    x = cross.x + 2;
  }
  builder.belts(x, y, left - 1, y, east);
}

function merge(item, y) {
  const track = trackByItem.get(item);
  joinAt(track, y + 1);
  track.start = Math.min(track.start, y + 1);
  unusedMergeOutlets.push({ x: track.x + 1, y: y + 2, item });
  let x = left - 1;
  for (const cross of tracks.filter(({ x }) => x > track.x).reverse()) {
    builder.belts(x, y, cross.x + 2, y, west);
    tunnelWest(cross.x + 1, cross.x - 1, y);
    x = cross.x - 2;
  }
  builder.belts(x, y, track.x + 1, y, west, south);
}

function addStage(name, y, ingredients, count, { output = true, insertion = 1, extraction = 1 } = {}) {
  const inputYs = [y + 1, y + 7, y + 8];
  const outputY = y + 11;
  const lastX = left + 4 + 6 * (count - 1);
  stageMachines[name] = (stageMachines[name] ?? 0) + count;
  for (const [index, item] of ingredients.entries()) {
    branch(item, inputYs[index]);
    builder.belts(left, inputYs[index], lastX + 1, inputYs[index], east);
  }
  builder.belts(lastX, outputY, left, outputY, west);
  if (output) merge(name, outputY);
  let previous = builder.pole(left, y + 4);
  roots.push(previous);
  for (let index = 0; index < count; index++) {
    const x = left + 4 + 6 * index;
    builder.add(machine, x + .5, y + 4.5, { recipe: name }, 3, 3);
    for (let offset = 0; offset < insertion; offset++) builder.tile('fast-inserter', x + offset, y + 2, { direction: north });
    if (ingredients.length > 1) builder.tile('fast-inserter', x, y + 6, { direction: south });
    if (ingredients.length > 2) builder.tile('long-handed-inserter', x + 1, y + 6, { direction: south });
    for (let row = 4; row > 4 - extraction; row--) builder.tile('fast-inserter', x - 2, y + row, { direction: east });
    builder.belts(x - 3, y + 4 - extraction + 1, x - 3, y + 5, south);
    if (index % 2) {
      builder.beltTunnel(x - 3, y + 6, y + 12);
      builder.belt(x - 3, y + 13, east);
      builder.belt(x - 2, y + 13, north);
      builder.belt(x - 2, y + 12, north);
    } else {
      builder.beltTunnel(x - 3, y + 6, y + 9);
      builder.belt(x - 3, y + 10, south);
    }
    const pole = builder.pole(x + 2, y + 4);
    builder.wire(previous, pole);
    previous = pole;
  }
  return outputY;
}

const refinery = builder.append(createOilRefining({ refineries: 13, advanced: false }), left, 1);
const plastic = builder.append(createChemistry('plastic-bar', { machines: 6 }), left, 26);
stageMachines['basic-oil-processing'] = 13;
stageMachines['plastic-bar'] = 6;
for (const stage of [refinery, plastic]) roots.push(builder.entities[stage.ports.find(({ role }) => role === 'power').entityNumber - 1]);

const crude = refinery.ports.find(({ role, fluid }) => role === 'input' && fluid === 'crude-oil');
const crudeY = crude.position.y - .5;
builder.pipes(left - 3, 0, left - 3, crudeY);
builder.pipes(left - 2, crudeY, left - 1, crudeY);
builder.port('input', 'pipe', 'crude-oil', left - 3, 0, south, inputRates['crude-oil']);
const gas = refinery.ports.find(({ fluid }) => fluid === 'petroleum-gas');
const gasY = gas.position.y - .5;
const refineryEnd = gas.position.x - .5;
const plasticEnd = left + 8 * stageMachines['plastic-bar'] + 3;
const plasticGasY = plastic.ports.find(({ fluid }) => fluid === 'petroleum-gas').position.y - .5;
const returnColumn = refineryEnd + 2;
builder.pipes(refineryEnd + 1, gasY, returnColumn, gasY);
builder.pipes(returnColumn, gasY + 1, returnColumn, plasticGasY);
builder.pipes(plasticEnd + 1, plasticGasY, returnColumn - 1, plasticGasY);

branch('coal', plastic.ports.find(({ item }) => item === 'coal').position.y - .5);
const plasticOut = plastic.ports.find(({ item }) => item === 'plastic-bar');
const plasticY = plasticOut.position.y - .5;
builder.belt(plasticEnd + 1, plasticY, south);
builder.belts(plasticEnd + 1, plasticY + 1, plasticEnd + 1, plasticY + 2, south, west);
builder.belts(plasticEnd, plasticY + 2, left, plasticY + 2, west);
merge('plastic-bar', plasticY + 2);

let stageY = 46;
for (let index = 0; index < 5; index++) {
  const green = builder.append(createGreenCell(), left, stageY);
  const ports = Object.fromEntries(green.ports.map((port) => [port.role, port]));
  roots.push(builder.entities[ports.power.entityNumber - 1]);
  branch('copper-plate', ports.copper.position.y - .5);
  branch('iron-plate', ports.iron.position.y - .5);
  merge('electronic-circuit', ports.output.position.y - .5);
  stageY += 12;
}
stageMachines['electronic-circuit'] = 10;
stageMachines['copper-cable'] = 15;
addStage('copper-cable', stageY, ['copper-plate'], 8, { insertion: 2, extraction: 2 });
stageY += 15;
for (const count of [15, 15, 15]) {
  addStage('advanced-circuit', stageY, ['copper-cable', 'electronic-circuit', 'plastic-bar'], count, { insertion: 2 });
  stageY += 15;
}
for (const [recipe, ingredients, count, arms] of [
  ['iron-stick', ['iron-plate'], 3, { insertion: 2, extraction: 2 }],
  ['rail', ['stone', 'iron-stick', 'steel-plate'], 7, { insertion: 2, extraction: 2 }],
  ['electric-furnace', ['stone-brick', 'advanced-circuit', 'steel-plate'], 5, {}],
  ['productivity-module', ['advanced-circuit', 'electronic-circuit'], 12, {}],
]) {
  addStage(recipe, stageY, ingredients, count, arms);
  stageY += 15;
}
const exitRow = addStage(finalRecipe, stageY, ['rail', 'productivity-module', 'electric-furnace'], 16, { output: false, insertion: 2 });
builder.belts(left - 1, exitRow, 0, exitRow, west);
builder.port('output', 'belt', finalRecipe, 0, exitRow, west, capacity);

for (const track of tracks) {
  if (track.start >= track.end) throw new Error(`Incomplete ${track.item} distribution.`);
  for (let row = track.start; row <= track.end; row++) {
    if (!track.joins.has(row)) builder.belt(track.x, row, south);
  }
  if (solidInputs.includes(track.item)) builder.port('input', 'belt', track.item, track.x, 0, south, inputRates[track.item]);
}

const powerColumn = left - 2;
const relays = [builder.pole(powerColumn, 2)];
const free = (x, y) => !builder.occupied.has(`${x},${y}`);
for (const { x, y, item } of unusedMergeOutlets) {
  if (!free(x, y)) throw new Error(`${item} can leak from its unused splitter output at ${x},${y}.`);
}
while (relays.at(-1).position.y < stageY + 5) {
  const last = relays.at(-1);
  let row = last.position.y + 7.5;
  while (!free(powerColumn, row)) row--;
  const pole = builder.pole(powerColumn, row);
  builder.wire(last, pole);
  relays.push(pole);
}
for (const pole of roots) {
  const relay = relays.reduce((closest, next) => Math.abs(next.position.y - pole.position.y) < Math.abs(closest.position.y - pole.position.y) ? next : closest);
  builder.wire(relay, pole);
}
builder.power(relays[0]);
const workshop = builder.finish({ targetPerMinute: capacity, materialPerPack, fabricationPerPack, machines: stageMachines });
const { bounds, ratings, ports, entities, wires } = workshop;
const pitch = { x: bounds.maxX - bounds.minX + 4, y: bounds.maxY - bounds.minY + 10 };
const materials = { 'iron-plate': '铁板', 'copper-plate': '铜板', 'steel-plate': '钢材', stone: '石矿', 'stone-brick': '石砖', coal: '煤炭',
  'crude-oil': '原油', [finalRecipe]: '紫瓶' };
const description = [
  '北侧各接一条独立红带，原油走独立管道。各中间品在厂内制作，西侧取紫瓶。',
  ...ports.toSorted((a, b) => a.position.y - b.position.y || a.position.x - b.position.x).map(({ item, fluid, role, position, rate }) => {
    const material = item ?? fluid;
    return `${role === 'input' ? '进' : role === 'output' ? '出' : '接电'} ${materials[material] ?? ''} (${position.x}, ${position.y})${rate ? ` ${rate.toFixed(2)}/分钟` : ''}`;
  }),
].join('\n');
const source = { blueprint: { entities, wires } };
const variants = [
  { suffix: '', title: '', offsets: [{ x: 0, y: 0 }] },
  { suffix: '-east-west', title: ' · 东西双联', offsets: [{ x: 0, y: 0 }, { x: pitch.x, y: 0 }] },
  { suffix: '-north-south', title: ' · 南北双联', offsets: [{ x: 0, y: 0 }, { x: 0, y: pitch.y }] },
];

await mkdir(destination, { recursive: true });
const entries = [];
for (const { suffix, title, offsets } of variants) {
  const { blueprint, inspection } = designBlueprint({
    label: label + title, description,
    blocks: offsets.map((offset, index) => ({ id: String.fromCharCode(65 + index), source, offset })),
    icons: [{ index: 1, signal: { name: finalRecipe } }],
    ...(offsets.length === 1 ? { metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false } } : {}),
  });
  const file = name + suffix + '.txt';
  const data = blueprint + '\n';
  await writeFile(join(destination, file), data);
  entries.push({
    name: name + suffix, label: label + title, file,
    sha256: createHash('sha256').update(data).digest('hex'),
    entities: inspection.entityCount,
    bounds: { ...bounds, maxX: bounds.maxX + offsets.at(-1).x, maxY: bounds.maxY + offsets.at(-1).y },
    pitch, ratings, portSupplies, extendBeltPorts: true,
    ports: offsets.flatMap(({ x, y }, module) => ports.map((port) => ({
      ...port, module: String.fromCharCode(65 + module),
      position: { x: port.position.x + x, y: port.position.y + y },
    }))),
  });
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
console.log(`${label}: ${entities.length} 实体，${bounds.maxX - bounds.minX}×${bounds.maxY - bounds.minY}，${capacity.toFixed(3)}/分钟`);
