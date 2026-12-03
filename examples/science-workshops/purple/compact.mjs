import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { createGreenCell } from '../../processing-cells/green.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';
import { recipes } from '../../m01-mall/recipes.mjs';

const name = 'purple-science';
const label = '紫瓶工场 · 紧凑红带版';
const finalRecipe = 'production-science-pack';
const assembler = 'assembling-machine-2';
const solidInputs = ['iron-plate', 'copper-plate', 'steel-plate', 'stone', 'stone-brick', 'coal'];
const basicInputs = [...solidInputs, 'crude-oil'];
const portSupplies = Object.fromEntries(basicInputs.map((item) => [item, item === 'crude-oil' ? 14400 : 1800]));
const materialPerPack = {};
const fabricationPerPack = {};

function account(material, quantity) {
  if (basicInputs.includes(material)) {
    materialPerPack[material] = (materialPerPack[material] ?? 0) + quantity;
    return;
  }
  const recipe = recipes[material === 'petroleum-gas' ? 'basic-oil-processing' : material];
  const batches = quantity / recipe.products.find(({ name }) => name === material).amount;
  fabricationPerPack[material] = (fabricationPerPack[material] ?? 0) + quantity;
  for (const { name, amount } of recipe.ingredients) account(name, batches * amount);
}
account(finalRecipe, 1);
const target = Math.min(...basicInputs.map((item) => portSupplies[item] / materialPerPack[item]));
const rate = (item) => target * materialPerPack[item];

const b = new Builder();
const columns = [
  ['iron-plate'], ['copper-plate', 'rail'], ['steel-plate'], ['stone'], ['stone-brick', 'electric-furnace'],
  ['coal', 'plastic-bar'], ['copper-cable'], ['electronic-circuit'], ['advanced-circuit'], ['iron-stick'], ['productivity-module'],
].map((items, index) => ({ items, x: 2 + 3 * index }));
const tracks = columns.flatMap(({ items, x }) => items.map((item) => ({
  item, x, splitters: new Set(), first: solidInputs.includes(item) ? 0 : Infinity, last: -1,
})));
const left = columns.at(-1).x + 7;
const roots = [];
const unusedMergeOutlets = [];
const machines = {};
const inlet = (item) => tracks.find((track) => track.item === item);

function splitter(track, y) {
  if (track.splitters.has(y)) throw new Error(`Two connections on ${track.item} at y=${y}.`);
  track.splitters.add(y);
  b.add('fast-splitter', track.x + 1, y + .5, { direction: south }, 2, 1);
}

function tributary(item, y) {
  const track = inlet(item);
  splitter(track, y - 1);
  track.last = Math.max(track.last, y - 1);
  let x = track.x + 1;
  for (const { x: crossing } of columns.filter(({ x }) => x > track.x)) {
    if (x < crossing - 1) b.belts(x, y, crossing - 2, y, east);
    b.beltTunnelEast(crossing - 1, crossing + 1, y);
    x = crossing + 2;
  }
  b.belts(x, y, left - 1, y, east);
}

function returnToBus(item, y) {
  const track = inlet(item);
  splitter(track, y + 1);
  track.first = Math.min(track.first, y + 1);
  unusedMergeOutlets.push({ x: track.x + 1, y: y + 2, item });
  let x = left - 1;
  for (const { x: crossing } of columns.filter(({ x }) => x > track.x).reverse()) {
    if (x > crossing + 1) b.belts(x, y, crossing + 2, y, west);
    b.tile('fast-underground-belt', crossing + 1, y, { direction: west, type: 'input' });
    b.tile('fast-underground-belt', crossing - 1, y, { direction: west, type: 'output' });
    x = crossing - 2;
  }
  b.belts(x, y, track.x + 1, y, west, south);
}

function arm(x, y, direction, long = false) {
  b.tile(long ? 'long-handed-inserter' : 'fast-inserter', x, y, { direction });
}

function addAssemblers(recipe, y, count, build) {
  machines[recipe] = (machines[recipe] ?? 0) + count;
  let previous = b.pole(left + 1, y + 4);
  roots.push(previous);
  for (let i = 0; i < count; i++) {
    const x = left + 4 + 4 * i;
    b.add(assembler, x + .5, y + 4.5, { recipe }, 3, 3);
    const pole = b.pole(x + 2, y + 4);
    b.wire(previous, pole);
    previous = pole;
    build(x, i);
  }
}

function strip(recipe, y, ingredients, count, { mirror = false, output = true, extraArms = false } = {}) {
  const row = (relative) => y + (mirror ? 8 - relative : relative);
  const above = mirror ? south : north;
  const below = mirror ? north : south;
  const right = left + 4 * count + 1;
  const [fast, far, third] = ingredients;
  tributary(fast, row(1));
  b.belts(left, row(1), right, row(1), east);
  if (far) {
    tributary(far, row(0));
    b.belts(left, row(0), right, row(0), east);
  }
  if (third) {
    if (mirror) tributary(third, row(8));
    else {
      tributary(third, y + 10);
      b.belts(left, y + 10, left, y + 9, north);
    }
    b.belts(left, row(8), right, row(8), east);
  }
  const outY = row(7);
  b.belts(left, outY, right, outY, west);
  if (output) returnToBus(recipe, outY);
  addAssemblers(recipe, y, count, (x) => {
    arm(x, row(2), above);
    if (extraArms) arm(x + 1, row(2), above);
    if (far) arm(x - 1, row(2), above, true);
    if (third) arm(x + 1, row(6), below, true);
    arm(x, row(6), above);
    if (extraArms) arm(x - 1, row(6), above);
  });
  return outY;
}

function addOil() {
  const crudeX = left - 3;
  const first = left + 4;
  const last = first + 36;
  const gasEnd = last + 5;
  b.pipes(crudeX, 0, crudeX, 15);
  b.pipes(crudeX + 1, 1, last - 1, 1);
  b.pipes(crudeX + 1, 15, last - 5, 15);
  b.pipes(first - 2, 8, gasEnd, 8);
  b.pipes(gasEnd, 9, gasEnd, 17);
  b.pipes(left, 17, gasEnd - 1, 17);
  b.port('input', 'pipe', 'crude-oil', crudeX, 0, south, rate('crude-oil'));
  machines['basic-oil-processing'] = 13;
  for (const [count, y, direction, gasRow, shift] of [[7, 4, south, 7, -2], [6, 12, north, 9, 2]]) {
    let previous = b.pole(left, y);
    roots.push(previous);
    for (let index = 0; index < count; index++) {
      const x = first + 6 * index;
      b.add('oil-refinery', x + .5, y + .5, { recipe: 'basic-oil-processing', direction }, 5, 5);
      b.pipe(x + shift, gasRow);
      const pole = b.pole(x + 3, y);
      b.wire(previous, pole);
      previous = pole;
    }
  }

  machines['plastic-bar'] = 6;
  let previous = b.pole(left, 20);
  roots.push(previous);
  for (let index = 0; index < machines['plastic-bar']; index++) {
    const x = first + 4 * index;
    b.add('chemical-plant', x + .5, 20.5, { recipe: 'plastic-bar' }, 3, 3);
    b.pipe(x - 1, 18);
    arm(x - 1, 22, north);
    arm(x, 22, north);
    arm(x + 1, 22, south, true);
    const pole = b.pole(x + 2, 20);
    b.wire(previous, pole);
    previous = pole;
  }
  const coalEnd = first + 21;
  const returnX = coalEnd + 2;
  tributary('coal', 24);
  b.belts(left, 24, coalEnd, 24, east);
  b.belts(first - 1, 23, returnX, 23, east, south);
  b.belts(returnX, 24, returnX, 26, south, west);
  b.belts(returnX - 1, 26, left, 26, west);
  returnToBus('plastic-bar', 26);
}

function addCable(y) {
  const count = 10;
  const right = left + 4 * count + 1;
  tributary('copper-plate', y + 3);
  b.belts(left, y + 3, left, y + 2, north);
  b.belts(left, y + 1, right, y + 1, east);
  for (const row of [y, y + 7]) {
    b.belts(left, row, right, row, west);
    returnToBus('copper-cable', row);
  }
  addAssemblers('copper-cable', y, count, (x, index) => {
    arm(x, y + 2, north);
    if (index % 2 === 0) {
      arm(x - 1, y + 2, south, true);
      arm(x + 1, y + 2, south, true);
    } else {
      arm(x - 1, y + 6, north);
      arm(x + 1, y + 6, north);
    }
  });
}

addOil();
let y = 29;
for (let index = 0; index < 5; index++) {
  const cut = b.append(createGreenCell(), left, y);
  const ports = Object.fromEntries(cut.ports.map((port) => [port.role, port]));
  roots.push(b.entities[ports.power.entityNumber - 1]);
  tributary('copper-plate', ports.copper.position.y - .5);
  tributary('iron-plate', ports.iron.position.y - .5);
  returnToBus('electronic-circuit', ports.output.position.y - .5);
  y += 11;
}
machines['electronic-circuit'] = 10;
machines['copper-cable'] = 15;
addCable(y);
y += 10;
for (const count of [15, 15, 15]) {
  strip('advanced-circuit', y, ['copper-cable', 'electronic-circuit', 'plastic-bar'], count);
  y += 12;
}
strip('iron-stick', y, ['iron-plate'], 3, { extraArms: true });
y += 11;
strip('rail', y, ['stone', 'iron-stick', 'steel-plate'], 4, { extraArms: true });
y += 12;
strip('rail', y, ['stone', 'steel-plate', 'iron-stick'], 4, { mirror: true, extraArms: true });
y += 10;
strip('electric-furnace', y, ['stone-brick', 'advanced-circuit', 'steel-plate'], 5);
y += 12;
strip('productivity-module', y, ['electronic-circuit', 'advanced-circuit'], 12);
y += 11;
const exit = strip(finalRecipe, y, ['rail', 'productivity-module', 'electric-furnace'], 15, { output: false, extraArms: true });
let outX = left - 1;
for (const { x } of tracks.filter(({ first, last }) => first <= exit && exit <= last).toReversed()) {
  if (outX > x + 1) b.belts(outX, exit, x + 2, exit, west);
  b.tile('fast-underground-belt', x + 1, exit, { direction: west, type: 'input' });
  b.tile('fast-underground-belt', x - 1, exit, { direction: west, type: 'output' });
  outX = x - 2;
}
b.belts(outX, exit, 0, exit, west);
b.port('output', 'belt', finalRecipe, 0, exit, west, target);

for (const track of tracks) {
  if (track.first >= track.last) throw new Error(`Incomplete ${track.item} bus.`);
  for (let row = track.first; row <= track.last; row++) {
    if (!track.splitters.has(row)) b.belt(track.x, row, south);
  }
  if (solidInputs.includes(track.item)) b.port('input', 'belt', track.item, track.x, 0, south, rate(track.item));
}
for (const { x, y, item } of unusedMergeOutlets) {
  if (b.occupied.has(`${x},${y}`)) throw new Error(`${item} spills onto another belt at ${x},${y}.`);
}

const powerX = left - 2;
const relays = [b.pole(powerX, 2)];
while (relays.at(-1).position.y < y + 4) {
  const last = relays.at(-1);
  let row = last.position.y + 7.5;
  while (b.occupied.has(`${powerX},${row}`)) row--;
  const next = b.pole(powerX, row);
  b.wire(last, next);
  relays.push(next);
}
for (const root of roots) {
  const nearest = relays.reduce((best, candidate) => Math.hypot(candidate.position.x - root.position.x, candidate.position.y - root.position.y) <
    Math.hypot(best.position.x - root.position.x, best.position.y - root.position.y) ? candidate : best);
  b.wire(nearest, root);
}
b.power(relays[0]);

const { bounds, ports, entities, wires } = b.finish();
const pitch = { x: bounds.maxX - bounds.minX + 4, y: bounds.maxY - bounds.minY + 10 };
const ratings = { targetPerMinute: target, materialPerPack, fabricationPerPack, machines };
const source = { blueprint: { entities, wires } };
const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops-compact/purple/', import.meta.url));
const variants = [
  { suffix: '', title: '', offsets: [{ x: 0, y: 0 }] },
  { suffix: '-east-west', title: ' · 东西双联', offsets: [{ x: 0, y: 0 }, { x: pitch.x, y: 0 }] },
  { suffix: '-north-south', title: ' · 南北双联', offsets: [{ x: 0, y: 0 }, { x: 0, y: pitch.y }] },
];
const names = { 'iron-plate': '铁板', 'copper-plate': '铜板', 'steel-plate': '钢材', stone: '石矿', 'stone-brick': '石砖',
  coal: '煤炭', 'crude-oil': '原油', [finalRecipe]: '紫瓶' };
const description = [
  '北侧接六条独立原料红带及原油管，西侧出紫瓶。普通品质组装机 II。炼油单元只接原油。',
  ...ports.toSorted((a, b) => a.position.y - b.position.y || a.position.x - b.position.x).map(({ item, fluid, role, position, rate }) =>
    `${role === 'input' ? '进' : role === 'output' ? '出' : '接电'} ${names[item ?? fluid] ?? ''} (${position.x}, ${position.y})${rate ? ` ${rate.toFixed(2)}/分钟` : ''}`),
].join('\n');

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
    name: name + suffix, label: label + title, file, sha256: createHash('sha256').update(data).digest('hex'),
    entities: inspection.entityCount,
    bounds: { ...bounds, maxX: bounds.maxX + offsets.at(-1).x, maxY: bounds.maxY + offsets.at(-1).y },
    pitch, ratings, portSupplies, extendBeltPorts: true,
    ports: offsets.flatMap(({ x, y }, module) => ports.map((port) => ({
      ...port, module: String.fromCharCode(65 + module), position: { x: port.position.x + x, y: port.position.y + y },
    }))),
  });
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
console.log(`${label}: ${entities.length} 实体，${bounds.maxX - bounds.minX}×${bounds.maxY - bounds.minY}，${target.toFixed(3)}/分钟`);
