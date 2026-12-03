import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../lib/index.mjs';
import { recipes } from '../m01-mall/recipes.mjs';
import { Builder, east, north, south, west } from '../robot-rail-start/industries/builder.mjs';
import { createAdvancedRefinery } from './advanced-refinery.mjs';
import { createCrackingStrip } from './crackers.mjs';

const label = '红带塑料工场 · 高级炼油全裂解';
const plasticPerMinute = 1800;
const plasticTop = 67;
const productY = plasticTop + 7;
const plasticGasColumn = 57;
const rawColumns = { 'crude-oil': 0, water: 4 };
const oilProducts = ['heavy-oil', 'light-oil', 'petroleum-gas'];
const rates = designRates();

function designRates() {
  const oil = recipes['advanced-oil-processing'];
  const heavy = recipes['heavy-oil-cracking'];
  const light = recipes['light-oil-cracking'];
  const plastic = recipes['plastic-bar'];
  const amount = (ingredients, material) => ingredients.find(({ name }) => name === material).amount;
  const heavyPerBatch = amount(oil.products, 'heavy-oil');
  const heavyBatches = heavyPerBatch / amount(heavy.ingredients, 'heavy-oil');
  const lightPerBatch = amount(oil.products, 'light-oil') + heavyBatches * amount(heavy.products, 'light-oil');
  const lightBatches = lightPerBatch / amount(light.ingredients, 'light-oil');
  const gasPerBatch = amount(oil.products, 'petroleum-gas') + lightBatches * amount(light.products, 'petroleum-gas');
  const waterPerBatch = amount(oil.ingredients, 'water') + heavyBatches * amount(heavy.ingredients, 'water') +
    lightBatches * amount(light.ingredients, 'water');
  const plasticBatches = plasticPerMinute / amount(plastic.products, 'plastic-bar');
  const refineryBatches = plasticBatches * amount(plastic.ingredients, 'petroleum-gas') / gasPerBatch;
  return {
    'plastic-bar': plasticPerMinute,
    'crude-oil': refineryBatches * amount(oil.ingredients, 'crude-oil'),
    water: refineryBatches * waterPerBatch,
    coal: plasticBatches * amount(plastic.ingredients, 'coal'),
  };
}

// The endpoints belong to the components and vertical headers. Only add the
// in-between entities, passing under every intervening header.
function bridgePipe(builder, left, right, y, crossings = []) {
  const changes = new Map();
  for (const x of crossings) {
    if (x <= left || x >= right) continue;
    changes.set(x - 1, west);
    changes.set(x, null);
    changes.set(x + 1, east);
  }
  for (let x = left + 1; x < right; x++) {
    if (!changes.has(x)) builder.pipe(x, y);
    else if (changes.get(x) !== null) builder.tile('pipe-to-ground', x, y, { direction: changes.get(x) });
  }
}

function addPlasticBank(builder, outputX) {
  const upperCoal = plasticTop;
  const lowerCoal = plasticTop + 14;
  const upperProduct = plasticTop + 1;
  const lowerProduct = plasticTop + 13;
  const collector = 60;
  const centers = Array.from({ length: 8 }, (_, i) => 5 + 7 * i);
  const end = centers.at(-1) + 1;
  builder.belt(0, upperCoal, east);
  builder.add('fast-splitter', 1.5, upperCoal + 1, { direction: east }, 1, 2);
  builder.belts(2, upperCoal, end, upperCoal, east);
  builder.belts(2, upperCoal + 1, 2, lowerCoal, south, east);
  builder.belts(3, lowerCoal, end, lowerCoal, east);
  builder.pipes(3, productY, plasticGasColumn, productY);

  const entries = [];
  for (const { y, direction, gasX, gasY, armY, fuel } of [
    { y: plasticTop + 4, direction: south, gasX: 1, gasY: 2, armY: plasticTop + 2, fuel: north },
    { y: plasticTop + 10, direction: north, gasX: -1, gasY: -2, armY: plasticTop + 12, fuel: south },
  ]) {
    let previous = builder.pole(1, y);
    entries.push(previous);
    for (const x of centers) {
      builder.add('chemical-plant', x + 0.5, y + 0.5, { recipe: 'plastic-bar', direction }, 3, 3);
      builder.pipe(x + gasX, y + gasY);
      for (const offset of [-1, 0]) builder.tile('fast-inserter', x + offset, armY, { direction });
      builder.tile('long-handed-inserter', x + 1, armY, { direction: fuel });
      const pole = builder.pole(x + 2, y);
      builder.wire(previous, pole);
      previous = pole;
    }
  }
  builder.wire(entries[0], entries[1]);

  builder.belts(4, upperProduct, collector, upperProduct, east, south);
  builder.belts(collector, upperProduct + 1, collector, productY - 1, south);
  builder.belts(4, lowerProduct, collector, lowerProduct, east, north);
  builder.belts(collector, lowerProduct - 1, collector, productY + 1, north);
  builder.belts(collector - 1, productY, outputX, productY, east);
  return entries[0];
}

function connectPower(builder, targets) {
  const x = 2;
  const entry = builder.pole(x, 2);
  const anchors = [entry];
  const offsets = [0, ...Array.from({ length: 8 }, (_, i) => [-i - 1, i + 1]).flat()];
  for (const target of targets) {
    const row = target.position.y - 0.5;
    const y = offsets.map((offset) => row + offset)
      .find((position) => Math.hypot(target.position.x - x - 0.5, position - row) <= 9 &&
        !builder.occupied.has(`${x},${position}`));
    if (y === undefined) throw new Error('No power connection at row ' + row);
    const anchor = builder.pole(x, y);
    builder.wire(anchor, target);
    anchors.push(anchor);
  }
  anchors.sort((a, b) => a.position.y - b.position.y);
  let last = anchors[0];
  for (const target of anchors.slice(1)) {
    while (target.position.y - last.position.y > 9) {
      let y = last.position.y + 7.5;
      while (y > last.position.y && builder.occupied.has(`${x},${y}`)) y--;
      if (y <= last.position.y) throw new Error('No space on the power line');
      const relay = builder.pole(x, y);
      builder.wire(last, relay);
      last = relay;
    }
    builder.wire(last, target);
    last = target;
  }
  builder.power(entry);
}

function makeWorkshop() {
  const builder = new Builder();
  const refinery = createAdvancedRefinery();
  const componentX = 8;
  const heavyColumn = componentX + refinery.bounds.maxX + 4;
  const productColumns = Object.fromEntries(oilProducts.map((material, index) => [material, heavyColumn + 4 * index]));
  const outputX = Math.max(62, productColumns['petroleum-gas']);
  const components = [
    builder.append(refinery, componentX, 1),
    builder.append(createCrackingStrip('heavy-oil-cracking', { machines: 5 }), componentX, 29),
    builder.append(createCrackingStrip('light-oil-cracking', { machines: 7 }), componentX, 41),
    builder.append(createCrackingStrip('light-oil-cracking', { machines: 7 }), componentX, 53),
  ];
  const power = [addPlasticBank(builder, outputX)];
  const rows = new Map([...Object.keys(rawColumns), ...oilProducts].map((material) => [material, []]));
  for (const block of components) {
    for (const port of block.ports) {
      if (port.role === 'power') {
        power.push(builder.entities[port.entityNumber - 1]);
        continue;
      }
      const [x, y] = [port.position.x - 0.5, port.position.y - 0.5];
      const material = port.fluid;
      if (!rows.has(material)) throw new Error('Unexpected pipe ' + material);
      rows.get(material).push(y);
      if (Object.hasOwn(rawColumns, material)) {
        bridgePipe(builder, rawColumns[material], x, y, Object.values(rawColumns));
      } else {
        bridgePipe(builder, x, productColumns[material], y, Object.values(productColumns));
      }
    }
  }
  const gasFeedY = plasticTop - 2;
  rows.get('petroleum-gas').push(gasFeedY);
  for (const [material, column] of [...Object.entries(rawColumns), ...Object.entries(productColumns)]) {
    const taps = rows.get(material);
    const first = Object.hasOwn(rawColumns, material) ? 0 : Math.min(...taps);
    builder.pipes(column, first, column, Math.max(...taps));
  }
  builder.pipes(plasticGasColumn, gasFeedY, productColumns['petroleum-gas'] - 1, gasFeedY);
  builder.pipe(plasticGasColumn, plasticTop - 1);
  builder.pipeTunnel(plasticGasColumn, plasticTop, plasticTop + 4);
  builder.pipes(plasticGasColumn, plasticTop + 5, plasticGasColumn, productY - 1);
  connectPower(builder, power);

  for (const [material, x, y, direction, medium, supplyPerMinute] of [
    ['crude-oil', rawColumns['crude-oil'], 0, south, 'pipe', 19200],
    ['water', rawColumns.water, 0, south, 'pipe', 26400],
    ['coal', 0, plasticTop, east, 'belt', 960],
  ]) {
    builder.port('input', medium, material, x, y, direction, rates[material]);
    builder.ports.at(-1).supplyPerMinute = supplyPerMinute;
  }
  builder.port('output', 'belt', 'plastic-bar', outputX, productY, east, rates['plastic-bar']);
  return builder.finish({ ...rates, refineries: 16, heavyCrackers: 5, lightCrackers: 14, plasticPlants: 16 });
}

const destination = process.argv[2] ?? fileURLToPath(new URL('../../out/red-belt-plastic-advanced/', import.meta.url));
await mkdir(destination, { recursive: true });
const { entities, wires, ports, bounds, ratings } = makeWorkshop();
const source = { blueprint: { entities, wires } };
const copySpacing = { x: bounds.maxX - bounds.minX + 4, y: bounds.maxY - bounds.minY + 5 };
const description = '高级炼油全裂解。北侧从左接原油和水，西侧接煤和电，东侧出满红带塑料。重油和轻油全部在厂内裂解。';
const entries = [];
for (const [suffix, title, second] of [
  ['', '', null],
  ['-east-west', ' · 东西双联', { x: copySpacing.x, y: 0 }],
  ['-north-south', ' · 南北双联', { x: 0, y: copySpacing.y }],
]) {
  const copies = [{ x: 0, y: 0 }, ...(second ? [second] : [])];
  const name = 'advanced-red-belt-plastic' + suffix;
  const design = designBlueprint({
    label: label + title, description,
    icons: [{ index: 1, signal: { name: 'plastic-bar' } }],
    blocks: copies.map((offset, i) => ({ id: String.fromCharCode(65 + i), source, offset })),
  });
  const bytes = design.blueprint + '\n';
  const file = name + '.txt';
  await writeFile(join(destination, file), bytes);
  entries.push({
    name, label: label + title, file,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    entities: design.inspection.entityCount,
    bounds: { ...bounds, maxX: bounds.maxX + (second?.x ?? 0), maxY: bounds.maxY + (second?.y ?? 0) },
    copySpacing, ratings, extendBeltPorts: true,
    ports: copies.flatMap(({ x, y }) => ports.map((port) =>
      ({ ...port, position: { x: port.position.x + x, y: port.position.y + y } }))),
  });
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
console.log(label, bounds, entities.length + ' entities');
