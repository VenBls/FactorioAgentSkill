import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { recipes } from '../../m01-mall/recipes.mjs';
import { createCrackingStrip } from '../../red-belt-plastic/crackers.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';

const name = 'solid-fuel';
const label = '红带固体燃料 · 高级炼油';
const target = 1800;
const lightRecipe = 'solid-fuel-from-light-oil';
const gasRecipe = 'solid-fuel-from-petroleum-gas';
const oil = recipes['advanced-oil-processing'];
const crack = recipes['heavy-oil-cracking'];
const amount = (values, material) => values.find(({ name }) => name === material).amount;
const heavyBatches = amount(oil.products, 'heavy-oil') / amount(crack.ingredients, 'heavy-oil');
const lightFromBatch = amount(oil.products, 'light-oil') + heavyBatches * amount(crack.products, 'light-oil');
const gasFromBatch = amount(oil.products, 'petroleum-gas');
const fuelFromBatch = lightFromBatch / amount(recipes[lightRecipe].ingredients, 'light-oil') +
  gasFromBatch / amount(recipes[gasRecipe].ingredients, 'petroleum-gas');
const waterForBatch = amount(oil.ingredients, 'water') + heavyBatches * amount(crack.ingredients, 'water');
const batchesPerMinute = target / fuelFromBatch;
const rates = {
  'crude-oil': batchesPerMinute * amount(oil.ingredients, 'crude-oil'),
  water: batchesPerMinute * waterForBatch,
  'solid-fuel': target,
};

function across(b, x, endX, y) {
  b.tile('pipe-to-ground', x, y, { direction: west });
  b.tile('pipe-to-ground', endX, y, { direction: east });
}

function addPole(b, previous, x, y) {
  const pole = b.pole(x, y);
  b.wire(previous, pole);
  return pole;
}

function refineries(b, topPower, bottomPower) {
  // The two opposed rows discharge into shared heavy, light and gas headers.
  b.pipe(1, 0);
  across(b, 2, 4, 0);
  b.pipes(5, 0, 48, 0);
  b.pipes(4, 2, 50, 2);
  b.pipes(6, 10, 52, 10);
  b.pipes(8, 12, 48, 12);
  b.pipes(6, 14, 47, 14);
  across(b, 4, 6, 22);
  b.pipes(7, 22, 42, 22);
  b.pipe(1, 24);
  across(b, 2, 6, 24);
  b.pipes(7, 24, 44, 24);

  for (let i = 0; i < 9; i++) {
    const x = 9 + 5 * i;
    b.add('oil-refinery', x + .5, 6.5, { direction: south, recipe: 'advanced-oil-processing' }, 5, 5);
    b.pipeTunnel(x - 1, 1, 3);
    b.pipe(x + 1, 3);
    b.pipe(x + 2, 9);
    b.pipeTunnel(x, 9, 11);
    b.pipeTunnel(x - 2, 9, 13);
    topPower = addPole(b, topPower, x, 3);
  }
  for (let i = 0; i < 8; i++) {
    const x = 8 + 5 * i;
    b.add('oil-refinery', x + .5, 18.5, { direction: north, recipe: 'advanced-oil-processing' }, 5, 5);
    b.pipeTunnel(x - 2, 11, 15);
    b.pipeTunnel(x, 13, 15);
    b.pipe(x + 2, 15);
    b.pipe(x - 1, 21);
    b.pipeTunnel(x + 1, 21, 23);
    bottomPower = addPole(b, bottomPower, x, 21);
  }
}

function connectFluidStages(b, crackingPower) {
  const strip = b.append(createCrackingStrip('heavy-oil-cracking', { machines: 5 }), 8, 26);
  const pole = b.entities[strip.ports.find(({ role }) => role === 'power').entityNumber - 1];
  b.wire(crackingPower, pole);

  // The cracker water crosses the refinery petroleum-gas trunk.
  across(b, 4, 6, 26);
  b.pipe(7, 26);
  b.pipes(5, 14, 5, 34);

  b.pipes(53, 10, 53, 28);
  b.pipes(31, 28, 47, 28);
  across(b, 48, 50, 28);
  b.pipes(51, 28, 52, 28);
  b.pipes(49, 12, 49, 35);
  b.pipes(31, 35, 48, 35);

  // Keep refinery gas and the light oil from heavy cracking separate until
  // they have both been converted to the same solid product.
  b.pipeTunnel(37, 36, 38);
  b.pipes(37, 39, 37, 42);
  b.pipes(4, 42, 36, 42);
  b.pipes(1, 34, 4, 34);
  b.pipes(1, 35, 1, 49);
  b.pipes(2, 49, 54, 49);
  b.pipeTunnel(54, 45, 48);
  b.pipes(54, 42, 54, 44);
  b.pipes(39, 42, 53, 42);
}

function addFuelRows(b, topStart, bottomStart) {
  const groups = [
    { count: 11, first: 5, recipe: lightRecipe },
    { count: 5, first: 40, recipe: gasRecipe },
  ];
  for (const [y, direction, armY, start] of [[40, south, 38, topStart], [44, north, 46, bottomStart]]) {
    let previousPole = start;
    for (const { count, first, recipe } of groups) {
      for (let i = 0; i < count; i++) {
        const x = first + 3 * i;
        b.add('chemical-plant', x + .5, y + .5, { direction, recipe }, 3, 3);
        b.tile('fast-inserter', x, armY, { direction });
        if (x !== 52) previousPole = addPole(b, previousPole, x + 1, armY);
      }
    }
  }
  const collector = 55;
  b.belts(5, 37, 47, 37, east);
  b.beltTunnelEast(48, 54, 37);
  b.belt(collector, 37, south);
  b.belts(collector, 38, collector, 41, south, east);
  b.belts(5, 47, 47, 47, east);
  b.beltTunnelEast(48, 54, 47);
  b.belt(collector, 47, north);
  b.belts(collector, 46, collector, 42, north, east);
  // The last two plants in each row feed the opposite output lane so that
  // each lane can draw on both rows without a half-belt bottleneck.
  b.belts(49, 37, 53, 37, east, south);
  b.belts(53, 38, 54, 38, east);
  b.belts(49, 47, 53, 47, east, north);
  b.belts(53, 46, 54, 46, east);
  b.add('fast-splitter', 56.5, 42, { direction: east }, 1, 2);
  b.belts(57, 42, 58, 42, east);
}

export function createSolidFuelCell() {
  const b = new Builder();
  b.pipes(0, 0, 0, 24);
  b.pipes(3, 0, 3, 26);
  const power = b.pole(1, 3);
  const middle = addPole(b, power, 1, 12);
  const lowerRefinery = addPole(b, middle, 1, 21);
  const beforeCracking = addPole(b, lowerRefinery, 1, 26);
  const crackingPower = addPole(b, beforeCracking, 2, 31);
  const topFuel = addPole(b, crackingPower, 3, 38);
  const bottomFuel = addPole(b, topFuel, 3, 46);
  refineries(b, power, lowerRefinery);
  connectFluidStages(b, crackingPower);
  addFuelRows(b, topFuel, bottomFuel);
  b.port('input', 'pipe', 'crude-oil', 0, 0, south, rates['crude-oil']);
  b.ports.at(-1).supplyPerMinute = 20400;
  b.port('input', 'pipe', 'water', 3, 0, south, rates.water);
  b.ports.at(-1).supplyPerMinute = 14400;
  b.power(power);
  b.port('output', 'belt', 'solid-fuel', 58, 42, east, target);
  return b.finish({ ...rates, refineries: 17, heavyCrackers: 5, lightFuelPlants: 22, gasFuelPlants: 10 });
}

async function writeStandalone(destination) {
  await mkdir(destination, { recursive: true });
  const { bounds, ports, entities, wires, ratings } = createSolidFuelCell();
  const source = { blueprint: { entities, wires } };
  const copySpacing = { x: bounds.maxX - bounds.minX + 4, y: bounds.maxY - bounds.minY + 5 };
  const description = '北侧从左接原油和水，接西侧电杆，东侧出一满红带固体燃料。重油全裂解为轻油，轻油和石油气各自在厂内制成固体燃料。';
  const entries = [];
  for (const [suffix, title, next] of [
    ['', '', null],
    ['-east-west', ' · 东西双联', { x: copySpacing.x, y: 0 }],
    ['-north-south', ' · 南北双联', { x: 0, y: copySpacing.y }],
  ]) {
    const copies = [{ x: 0, y: 0 }, ...(next ? [next] : [])];
    const design = designBlueprint({
      label: label + title, description,
      icons: [{ index: 1, signal: { name: 'solid-fuel' } }],
      blocks: copies.map((offset, index) => ({ id: String.fromCharCode(65 + index), source, offset })),
    });
    const file = name + suffix + '.txt';
    const bytes = design.blueprint + '\n';
    await writeFile(join(destination, file), bytes);
    entries.push({
      name: name + suffix, label: label + title, file,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      entities: design.inspection.entityCount,
      bounds: { ...bounds, maxX: bounds.maxX + (next?.x ?? 0), maxY: bounds.maxY + (next?.y ?? 0) },
      copySpacing, ratings, extendBeltPorts: true,
      ports: copies.flatMap(({ x, y }) => ports.map((port) => ({
        ...port, position: { x: port.position.x + x, y: port.position.y + y },
      }))),
    });
  }
  await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
  console.log(label, bounds.maxX + ' × ' + bounds.maxY, entities.length + ' entities');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await writeStandalone(process.argv[2] ?? fileURLToPath(new URL('../../../out/fuel-chemistry/solid/', import.meta.url)));
}
