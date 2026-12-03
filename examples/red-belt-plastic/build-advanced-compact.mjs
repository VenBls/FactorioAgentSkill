import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../lib/index.mjs';
import { recipes } from '../m01-mall/recipes.mjs';
import { Builder, east, north, south, west } from '../robot-rail-start/industries/builder.mjs';

const label = '红带塑料工场 · 全裂解紧凑版';
const width = 54;
const height = 56;
const copySpacing = { x: width + 4, y: height + 5 };
const gasColumn = 5;
const waterColumn = 3;
const heavyColumn = 53;
const lightColumn = 30;
const refineryLightColumn = 49;
const plasticOutputRow = 49;

const oil = recipes['advanced-oil-processing'];
const heavyCracking = recipes['heavy-oil-cracking'];
const lightCracking = recipes['light-oil-cracking'];
const plastic = recipes['plastic-bar'];
const amount = (list, name) => list.find((entry) => entry.name === name).amount;
const heavyBatches = amount(oil.products, 'heavy-oil') / amount(heavyCracking.ingredients, 'heavy-oil');
const totalLight = amount(oil.products, 'light-oil') + heavyBatches * amount(heavyCracking.products, 'light-oil');
const lightBatches = totalLight / amount(lightCracking.ingredients, 'light-oil');
const totalGas = amount(oil.products, 'petroleum-gas') + lightBatches * amount(lightCracking.products, 'petroleum-gas');
const totalWater = amount(oil.ingredients, 'water') + heavyBatches * amount(heavyCracking.ingredients, 'water') +
  lightBatches * amount(lightCracking.ingredients, 'water');
const target = 1800;
const plasticBatches = target / amount(plastic.products, 'plastic-bar');
const oilBatches = plasticBatches * amount(plastic.ingredients, 'petroleum-gas') / totalGas;
const rates = {
  'crude-oil': oilBatches * amount(oil.ingredients, 'crude-oil'),
  water: oilBatches * totalWater,
  coal: plasticBatches * amount(plastic.ingredients, 'coal'),
  'plastic-bar': target,
};

function eastPipeTunnel(builder, first, last, y) {
  builder.tile('pipe-to-ground', first, y, { direction: west });
  builder.tile('pipe-to-ground', last, y, { direction: east });
}

function powerRow(builder, previous, x, y) {
  const pole = builder.pole(x, y);
  builder.wire(previous, pole);
  return pole;
}

function addRefineries(builder, upperPower, lowerPower) {
  // The opposed rows share three product headers. Their X offset separates the
  // interleaved vertical mouths that pass through the other fluid headers.
  builder.pipe(1, 0);
  eastPipeTunnel(builder, 2, 4, 0);
  builder.pipes(5, 0, 43, 0);
  builder.pipes(4, 2, 45, 2);
  builder.pipes(6, 10, heavyColumn - 1, 10);
  builder.pipes(8, 12, refineryLightColumn - 1, 12);
  builder.pipes(gasColumn + 1, 14, 45, 14);
  eastPipeTunnel(builder, 4, 6, 22);
  builder.pipes(7, 22, 42, 22);
  builder.pipe(1, 24);
  eastPipeTunnel(builder, 2, 6, 24);
  builder.pipes(7, 24, 44, 24);

  for (let i = 0; i < 8; i++) {
    const top = 9 + 5 * i;
    const bottom = top - 1;
    builder.add('oil-refinery', top + 0.5, 6.5, { direction: south, recipe: 'advanced-oil-processing' }, 5, 5);
    builder.pipeTunnel(top - 1, 1, 3);
    builder.pipe(top + 1, 3);
    builder.pipe(top + 2, 9);
    builder.pipeTunnel(top, 9, 11);
    builder.pipeTunnel(top - 2, 9, 13);
    upperPower = powerRow(builder, upperPower, top, 3);

    builder.add('oil-refinery', bottom + 0.5, 18.5, { direction: north, recipe: 'advanced-oil-processing' }, 5, 5);
    builder.pipeTunnel(bottom - 2, 11, 15);
    builder.pipeTunnel(bottom, 13, 15);
    builder.pipe(bottom + 2, 15);
    builder.pipe(bottom - 1, 21);
    builder.pipeTunnel(bottom + 1, 21, 23);
    lowerPower = powerRow(builder, lowerPower, bottom, 21);
  }
}

function addCrackers(builder, upperPower, lowerPower) {
  // Seven light crackers above and seven below both discharge into row 35.
  // The five heavy crackers beside them feed the short light-oil header.
  eastPipeTunnel(builder, 4, 6, 28);
  builder.pipes(7, 28, lightColumn - 2, 28);
  eastPipeTunnel(builder, lightColumn - 1, lightColumn + 1, 28);
  builder.pipes(lightColumn + 2, 28, 45, 28);
  builder.pipes(9, 30, lightColumn - 1, 30);
  builder.pipes(35, 30, heavyColumn - 1, 30);
  builder.pipes(gasColumn + 1, 35, 27, 35);
  builder.pipes(lightColumn + 1, 35, 45, 35);
  builder.pipes(7, 40, lightColumn - 1, 40);
  eastPipeTunnel(builder, 4, 6, 42);
  builder.pipes(7, 42, 27, 42);
  for (let i = 0; i < 7; i++) {
    const x = 8 + 3 * i;
    builder.add('chemical-plant', x + 0.5, 33.5, { direction: north, recipe: 'light-oil-cracking' }, 3, 3);
    builder.pipeTunnel(x - 1, 29, 31);
    builder.pipe(x + 1, 31);
    upperPower = powerRow(builder, upperPower, x, 31);

    builder.add('chemical-plant', x + 0.5, 37.5, { direction: south, recipe: 'light-oil-cracking' }, 3, 3);
    builder.pipe(x - 1, 39);
    builder.pipeTunnel(x + 1, 39, 41);
    lowerPower = powerRow(builder, lowerPower, x, 39);
  }
  for (let i = 0; i < 5; i++) {
    const x = 34 + 3 * i;
    builder.add('chemical-plant', x + 0.5, 33.5, { direction: north, recipe: 'heavy-oil-cracking' }, 3, 3);
    builder.pipeTunnel(x - 1, 29, 31);
    builder.pipe(x + 1, 31);
    upperPower = powerRow(builder, upperPower, x, 31);
  }
}

function addPlastic(builder, upperPower, lowerPower) {
  const coalTop = 43;
  const coalBottom = 55;
  const outputTop = 44;
  const outputBottom = 54;
  const collector = 41;
  builder.belt(0, coalTop, east);
  builder.add('fast-splitter', 1.5, coalTop + 1, { direction: east }, 1, 2);
  builder.belts(2, coalTop, 37, coalTop, east);
  builder.belts(2, coalTop + 1, 2, coalBottom, south, east);
  builder.belts(3, coalBottom, 37, coalBottom, east);
  builder.pipes(gasColumn + 1, plasticOutputRow, 37, plasticOutputRow);

  for (const row of [
    { center: 47, direction: south, arm: 45, coalPickup: north, firstPole: upperPower },
    { center: 51, direction: north, arm: 53, coalPickup: south, firstPole: lowerPower },
  ]) {
    let previous = row.firstPole;
    for (let i = 0; i < 8; i++) {
      const x = 8 + 4 * i;
      builder.add('chemical-plant', x + 0.5, row.center + 0.5, { direction: row.direction, recipe: 'plastic-bar' }, 3, 3);
      builder.tile('fast-inserter', x - 1, row.arm, { direction: row.direction });
      builder.tile('fast-inserter', x, row.arm, { direction: row.direction });
      builder.tile('long-handed-inserter', x + 1, row.arm, { direction: row.coalPickup });
      const pole = builder.pole(x + 2, row.center);
      builder.wire(previous, pole);
      previous = pole;
    }
  }
  builder.belts(7, outputTop, collector, outputTop, east, south);
  builder.belts(collector, outputTop + 1, collector, plasticOutputRow - 1, south);
  builder.belts(7, outputBottom, collector, outputBottom, east, north);
  builder.belts(collector, outputBottom - 1, collector, plasticOutputRow + 1, north);
  builder.belts(collector - 1, plasticOutputRow, width - 1, plasticOutputRow, east);
}

function makeWorkshop() {
  const builder = new Builder();
  builder.pipes(0, 0, 0, 24);
  builder.pipes(waterColumn, 0, waterColumn, 42);
  builder.pipes(heavyColumn, 10, heavyColumn, 30);
  builder.pipes(refineryLightColumn, 12, refineryLightColumn, 26);
  builder.pipes(lightColumn, 26, lightColumn, 40);
  builder.pipes(lightColumn + 1, 26, refineryLightColumn - 1, 26);
  builder.pipes(gasColumn, 14, gasColumn, 41);
  builder.pipeTunnel(gasColumn, 42, 46);
  builder.pipes(gasColumn, 47, gasColumn, plasticOutputRow);

  const entry = builder.pole(1, 3);
  const middle = powerRow(builder, entry, 1, 12);
  const lowerRefinery = powerRow(builder, middle, 1, 21);
  const beforeCracking = powerRow(builder, lowerRefinery, 1, 26);
  const upperCracking = powerRow(builder, beforeCracking, 1, 31);
  const lowerCracking = powerRow(builder, upperCracking, 1, 39);
  const upperPlastic = powerRow(builder, lowerCracking, 1, 47);
  const lowerPlastic = powerRow(builder, upperPlastic, 1, 51);
  const upperPlasticRelay = powerRow(builder, upperPlastic, 6, 47);
  const lowerPlasticRelay = powerRow(builder, lowerPlastic, 6, 51);

  addRefineries(builder, entry, lowerRefinery);
  addCrackers(builder, upperCracking, lowerCracking);
  addPlastic(builder, upperPlasticRelay, lowerPlasticRelay);

  builder.power(entry);
  for (const [item, medium, x, y, direction, supply] of [
    ['crude-oil', 'pipe', 0, 0, south, 19200],
    ['water', 'pipe', waterColumn, 0, south, 26400],
    ['coal', 'belt', 0, 43, east, 960],
  ]) {
    builder.port('input', medium, item, x, y, direction, rates[item]);
    builder.ports.at(-1).supplyPerMinute = supply;
  }
  builder.port('output', 'belt', 'plastic-bar', width - 1, plasticOutputRow, east, target);
  const workshop = builder.finish({ ...rates, refineries: 16, heavyCrackers: 5, lightCrackers: 14, plasticPlants: 16 });
  if (workshop.bounds.minX !== 0 || workshop.bounds.minY !== 0 || workshop.bounds.maxX !== width || workshop.bounds.maxY !== height) {
    throw new Error('Workshop does not match its declared footprint');
  }
  return workshop;
}

const destination = process.argv[2] ?? fileURLToPath(new URL('../../out/red-belt-plastic-advanced-compact/', import.meta.url));
await mkdir(destination, { recursive: true });
const { entities, wires, ports, bounds, ratings } = makeWorkshop();
const source = { blueprint: { entities, wires } };
const description = '北侧从左接原油和水，西侧接煤和电，东侧出一条满载塑料红带。重油和轻油全部在厂内裂解。';
const entries = [];
for (const [suffix, title, second] of [
  ['', '', null],
  ['-east-west', ' · 东西双联', { x: copySpacing.x, y: 0 }],
  ['-north-south', ' · 南北双联', { x: 0, y: copySpacing.y }],
]) {
  const copies = [{ x: 0, y: 0 }, ...(second ? [second] : [])];
  const name = 'advanced-red-belt-plastic-compact' + suffix;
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
console.log(label, width + ' × ' + height, entities.length + ' entities');
