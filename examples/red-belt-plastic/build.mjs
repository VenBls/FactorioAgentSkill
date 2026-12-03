import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../lib/index.mjs';
import { recipes } from '../m01-mall/recipes.mjs';
import { Builder, east, north, south } from '../robot-rail-start/industries/builder.mjs';

const label = '红带塑料工场 · 原油与煤';
const refineriesByRow = [
  { y: 4, direction: south, count: 9 },
  { y: 11, direction: north, count: 9 },
  { y: 17, direction: south, count: 8 },
  { y: 24, direction: north, count: 8 },
];
const plantsPerRow = 8;
const coalRow = 28;
const lowerCoalRow = 42;
const plasticRows = [29, 41];
const chemicalGasRow = 35;
const gasColumn = 57;
const collector = 60;
const outputX = 62;
const width = outputX + 1;
const height = lowerCoalRow + 1;
const copySpacing = { x: width + 4, y: height + 5 };
const plasticPerMinute = 1800;
const plasticRecipe = recipes['plastic-bar'];
const oilRecipe = recipes['basic-oil-processing'];
const coalPerBatch = plasticRecipe.ingredients.find(({ name }) => name === 'coal').amount;
const gasPerBatch = plasticRecipe.ingredients.find(({ name }) => name === 'petroleum-gas').amount;
const plasticPerBatch = plasticRecipe.products[0].amount;
const crudePerGas = oilRecipe.ingredients[0].amount / oilRecipe.products[0].amount;
const coalPerMinute = plasticPerMinute / plasticPerBatch * coalPerBatch;
const crudePerMinute = plasticPerMinute / plasticPerBatch * gasPerBatch * crudePerGas;

function makeWorkshop() {
  const builder = new Builder();
  const power = new Map();
  const addPowerLine = (y, columns) => {
    const entry = builder.pole(1, y);
    power.set(y, entry);
    let last = entry;
    for (const x of columns) {
      const next = builder.pole(x, y);
      builder.wire(last, next);
      last = next;
    }
  };

  builder.pipes(0, 0, 0, 27);
  for (const header of [1, 14, 27]) builder.pipes(1, header, 54, header);
  for (const header of [7, 20]) builder.pipes(3, header, gasColumn - 1, header);
  builder.pipes(gasColumn, 7, gasColumn, 27);
  builder.pipeTunnel(gasColumn, 28, 32);
  builder.pipes(gasColumn, 33, gasColumn, chemicalGasRow);
  builder.pipes(3, chemicalGasRow, gasColumn - 1, chemicalGasRow);

  for (const { y, count, direction } of refineriesByRow) {
    const centers = Array.from({ length: count }, (_, i) => 5 + 6 * i);
    for (const x of centers) {
      builder.add('oil-refinery', x + 0.5, y + 0.5, { recipe: 'basic-oil-processing', direction }, 5, 5);
      if (direction === north) builder.pipe(x + 2, y - 3);
    }
    addPowerLine(y, centers.map((x) => x + 3));
  }

  // The coal splitter powers both long-inserter feed rows. The product belts
  // begin east of the coal crossover and remain physically separate.
  builder.belt(0, coalRow, east);
  builder.add('fast-splitter', 1.5, coalRow + 1, { direction: east }, 1, 2);
  const centers = Array.from({ length: plantsPerRow }, (_, i) => 5 + 7 * i);
  const lastCenter = centers.at(-1);
  builder.belts(2, coalRow, lastCenter + 1, coalRow, east);
  builder.belts(2, coalRow + 1, 2, lowerCoalRow, south, east);
  builder.belts(3, lowerCoalRow, lastCenter + 1, lowerCoalRow, east);

  for (const { y, arms, direction, pickup, coalPickup, gasX, gasY } of [
    { y: 32, arms: 30, direction: south, pickup: south, coalPickup: north, gasX: 1, gasY: 2 },
    { y: 38, arms: 40, direction: north, pickup: north, coalPickup: south, gasX: -1, gasY: -2 },
  ]) {
    for (const x of centers) {
      builder.add('chemical-plant', x + 0.5, y + 0.5, { recipe: 'plastic-bar', direction }, 3, 3);
      builder.pipe(x + gasX, y + gasY);
      builder.tile('fast-inserter', x - 1, arms, { direction: pickup });
      builder.tile('fast-inserter', x, arms, { direction: pickup });
      builder.tile('long-handed-inserter', x + 1, arms, { direction: coalPickup });
    }
    addPowerLine(y, centers.map((x) => x + 2));
  }
  const powerLines = [...power.values()];
  for (let i = 1; i < powerLines.length; i++) builder.wire(powerLines[i - 1], powerLines[i]);
  builder.power(powerLines[0]);

  // The two separate banks enter a straight product belt from opposite sides.
  builder.belts(4, plasticRows[0], collector, plasticRows[0], east, south);
  builder.belts(collector, plasticRows[0] + 1, collector, chemicalGasRow - 1, south);
  builder.belts(4, plasticRows[1], collector, plasticRows[1], east, north);
  builder.belts(collector, plasticRows[1] - 1, collector, chemicalGasRow + 1, north);
  builder.belts(collector - 1, chemicalGasRow, outputX, chemicalGasRow, east);

  builder.port('input', 'pipe', 'crude-oil', 0, 0, south, crudePerMinute);
  builder.ports.at(-1).supplyPerMinute = 42000;
  builder.port('input', 'belt', 'coal', 0, coalRow, east, coalPerMinute);
  builder.ports.at(-1).supplyPerMinute = 960;
  builder.port('output', 'belt', 'plastic-bar', outputX, chemicalGasRow, east, plasticPerMinute);
  return builder.finish({
    plasticPerMinute,
    crudePerMinute,
    coalPerMinute,
    refineries: refineriesByRow.reduce((sum, { count }) => sum + count, 0),
    chemicalPlants: 2 * plantsPerRow,
  });
}

const destination = process.argv[2] ?? fileURLToPath(new URL('../../out/red-belt-plastic/', import.meta.url));
await mkdir(destination, { recursive: true });
const workshop = makeWorkshop();
const { entities, wires, ports, ratings } = workshop;
const source = { blueprint: { entities, wires } };
const description = '西北接原油管，西侧接煤，东侧出一条满载塑料红带。基础炼油只用原油，接西侧中型电杆。';
const entries = [];
for (const [name, title, copies] of [
  ['red-belt-plastic', '', [{ x: 0, y: 0 }]],
  ['red-belt-plastic-east-west', ' · 东西双联', [{ x: 0, y: 0 }, { x: copySpacing.x, y: 0 }]],
  ['red-belt-plastic-north-south', ' · 南北双联', [{ x: 0, y: 0 }, { x: 0, y: copySpacing.y }]],
]) {
  const design = designBlueprint({
    label: label + title,
    description,
    icons: [{ index: 1, signal: { name: 'plastic-bar' } }],
    blocks: copies.map((offset, i) => ({ id: String.fromCharCode(65 + i), source, offset })),
  });
  const bytes = design.blueprint + '\n';
  const file = name + '.txt';
  await writeFile(join(destination, file), bytes);
  entries.push({
    name,
    label: label + title,
    file,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    entities: design.inspection.entityCount,
    bounds: { minX: 0, minY: 0, maxX: width + copies.at(-1).x, maxY: height + copies.at(-1).y },
    copySpacing,
    ratings,
    extendBeltPorts: true,
    ports: copies.flatMap(({ x, y }) => ports.map((port) =>
      ({ ...port, position: { x: port.position.x + x, y: port.position.y + y } }))),
  });
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
console.log(label, width + ' × ' + height, entries[0].entities + ' entities');
