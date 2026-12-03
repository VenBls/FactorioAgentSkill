import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { recipes } from '../../m01-mall/recipes.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';

const target = 1800;
const label = '红带炸药工场 · 原油全裂解、厂内制硫';
const gasColumn = 5;
const waterColumn = 3;
const heavyColumn = 43;
const lightColumn = 26;
const refineryLightColumn = 39;
const coalY = 56;
const productY = 71;
const collectorX = 58;
const outletX = 61;

const oil = recipes['advanced-oil-processing'];
const heavy = recipes['heavy-oil-cracking'];
const light = recipes['light-oil-cracking'];
const sulfur = recipes.sulfur;
const explosive = recipes.explosives;
const amount = (list, name) => list.find((entry) => entry.name === name).amount;
const heavyBatches = amount(oil.products, 'heavy-oil') / amount(heavy.ingredients, 'heavy-oil');
const lightBatches = (amount(oil.products, 'light-oil') + heavyBatches * amount(heavy.products, 'light-oil')) /
  amount(light.ingredients, 'light-oil');
const gasPerOilBatch = amount(oil.products, 'petroleum-gas') + lightBatches * amount(light.products, 'petroleum-gas');
const waterPerOilBatch = amount(oil.ingredients, 'water') + heavyBatches * amount(heavy.ingredients, 'water') +
  lightBatches * amount(light.ingredients, 'water');
const explosiveBatches = target / amount(explosive.products, 'explosives');
const sulfurBatches = explosiveBatches * amount(explosive.ingredients, 'sulfur') / amount(sulfur.products, 'sulfur');
const oilBatches = sulfurBatches * amount(sulfur.ingredients, 'petroleum-gas') / gasPerOilBatch;
const rates = {
  'crude-oil': oilBatches * amount(oil.ingredients, 'crude-oil'),
  water: oilBatches * waterPerOilBatch + sulfurBatches * amount(sulfur.ingredients, 'water') +
    explosiveBatches * amount(explosive.ingredients, 'water'),
  coal: explosiveBatches * amount(explosive.ingredients, 'coal'),
  explosives: target,
};

function eastPipeTunnel(builder, first, last, y) {
  builder.tile('pipe-to-ground', first, y, { direction: west });
  builder.tile('pipe-to-ground', last, y, { direction: east });
}

function poleAfter(builder, previous, x, y) {
  const pole = builder.pole(x, y);
  builder.wire(previous, pole);
  return pole;
}

function addRefineries(builder, topPole, bottomPole) {
  // Offset opposed rows interleave three products over three independent headers.
  builder.pipe(1, 0);
  eastPipeTunnel(builder, 2, 4, 0);
  builder.pipes(5, 0, 33, 0);
  builder.pipes(4, 2, 35, 2);
  builder.pipes(6, 10, heavyColumn - 1, 10);
  builder.pipes(8, 12, refineryLightColumn - 1, 12);
  builder.pipes(gasColumn + 1, 14, 35, 14);
  eastPipeTunnel(builder, 4, 6, 22);
  builder.pipes(7, 22, 32, 22);
  builder.pipe(1, 24);
  eastPipeTunnel(builder, 2, 6, 24);
  builder.pipes(7, 24, 34, 24);

  for (let i = 0; i < 6; i++) {
    const top = 9 + 5 * i;
    const bottom = top - 1;
    builder.add('oil-refinery', top + 0.5, 6.5, { direction: south, recipe: oil.id }, 5, 5);
    builder.pipeTunnel(top - 1, 1, 3);
    builder.pipe(top + 1, 3);
    builder.pipe(top + 2, 9);
    builder.pipeTunnel(top, 9, 11);
    builder.pipeTunnel(top - 2, 9, 13);
    topPole = poleAfter(builder, topPole, top, 3);

    builder.add('oil-refinery', bottom + 0.5, 18.5, { direction: north, recipe: oil.id }, 5, 5);
    builder.pipeTunnel(bottom - 2, 11, 15);
    builder.pipeTunnel(bottom, 13, 15);
    builder.pipe(bottom + 2, 15);
    builder.pipe(bottom - 1, 21);
    builder.pipeTunnel(bottom + 1, 21, 23);
    bottomPole = poleAfter(builder, bottomPole, bottom, 21);
  }
}

function addCrackers(builder, topPole, bottomPole) {
  eastPipeTunnel(builder, 4, 6, 28);
  builder.pipes(7, 28, lightColumn - 2, 28);
  eastPipeTunnel(builder, lightColumn - 1, lightColumn + 1, 28);
  builder.pipes(lightColumn + 2, 28, 39, 28);
  builder.pipes(9, 30, lightColumn - 1, 30);
  builder.pipes(32, 30, heavyColumn - 1, 30);
  builder.pipes(gasColumn + 1, 35, 24, 35);
  builder.pipes(lightColumn + 1, 35, 39, 35);
  builder.pipes(7, 40, lightColumn - 1, 40);
  eastPipeTunnel(builder, 4, 6, 42);
  builder.pipes(7, 42, 24, 42);
  for (let i = 0; i < 6; i++) {
    const x = 8 + 3 * i;
    builder.add('chemical-plant', x + 0.5, 33.5, { direction: north, recipe: light.id }, 3, 3);
    builder.pipeTunnel(x - 1, 29, 31);
    builder.pipe(x + 1, 31);
    topPole = poleAfter(builder, topPole, x, 31);

    builder.add('chemical-plant', x + 0.5, 37.5, { direction: south, recipe: light.id }, 3, 3);
    builder.pipe(x - 1, 39);
    builder.pipeTunnel(x + 1, 39, 41);
    bottomPole = poleAfter(builder, bottomPole, x, 39);
  }
  for (let i = 0; i < 4; i++) {
    const x = 31 + 3 * i;
    builder.add('chemical-plant', x + 0.5, 33.5, { direction: north, recipe: heavy.id }, 3, 3);
    builder.pipeTunnel(x - 1, 29, 31);
    builder.pipe(x + 1, 31);
    topPole = poleAfter(builder, topPole, x, 31);
  }
}

function addSulfur(builder, power) {
  eastPipeTunnel(builder, 4, 6, 45);
  builder.pipes(7, 45, 31, 45);
  builder.pipes(gasColumn + 1, 47, 33, 47);
  for (let i = 0; i < 9; i++) {
    const x = 8 + 3 * i;
    builder.add('chemical-plant', x + 0.5, 50.5, { direction: north, recipe: sulfur.id }, 3, 3);
    builder.pipeTunnel(x - 1, 46, 48);
    builder.pipe(x + 1, 48);
    power = poleAfter(builder, power, x, 48);
    poleAfter(builder, power, x + 1, 52);
    for (const offset of [-1, 0]) builder.tile('fast-inserter', x + offset, 52, { direction: north });
  }
  builder.belts(32, 53, 6, 53, west, south);
  builder.belts(6, 54, 6, coalY, south, west);
  builder.belt(5, coalY, west);
}

function addProduction(builder, power) {
  builder.belts(0, coalY, 3, coalY, east);
  builder.belts(4, coalY - 1, 4, coalY, south);
  const splitRows = new Set([57, 69, 71]);
  for (let y = 57; y < 84; y++) {
    if (splitRows.has(y)) builder.add('fast-splitter', 5, y + 0.5, { direction: south }, 2, 1);
    else builder.belt(4, y, south);
  }
  builder.belt(4, 84, east);

  builder.pipeTunnel(waterColumn, 55, 57);
  builder.pipes(1, 58, waterColumn, 58);
  builder.pipes(1, 59, 1, 78);
  for (const y of [64, 78]) {
    builder.pipe(2, y);
    eastPipeTunnel(builder, 3, 5, y);
    builder.pipes(6, y, 54, y);
  }

  for (const row of [
    { center: 62, arm: 60, output: 59, materials: 58, direction: south, input: north },
    { center: 66, arm: 68, output: 69, materials: 70, direction: north, input: south },
    { center: 76, arm: 74, output: 73, materials: 72, direction: south, input: north },
    { center: 80, arm: 82, output: 83, materials: 84, direction: north, input: south },
  ]) {
    power = poleAfter(builder, power, 2, row.arm);
    let previous = power;
    builder.belts(5, row.materials, 54, row.materials, east);
    builder.belts(7, row.output, collectorX - 1, row.output, east);
    for (let i = 0; i < 16; i++) {
      const x = 8 + 3 * i;
      builder.add('chemical-plant', x + 0.5, row.center + 0.5, { direction: row.direction, recipe: explosive.id }, 3, 3);
      builder.tile('fast-inserter', x - 1, row.arm, { direction: row.direction });
      builder.tile('long-handed-inserter', x, row.arm, { direction: row.input });
      if (i % 2 === 0) previous = poleAfter(builder, previous, x + 1, row.arm);
    }
  }

  // Each opposed pair aggregates its two production rows on one side.
  // The final straight belt receives those two aggregators on opposite sides.
  builder.belts(collectorX, 58, collectorX, productY - 1, south);
  builder.belts(collectorX, 84, collectorX, productY + 1, north);
  builder.belts(collectorX - 1, productY, outletX, productY, east);
}

export function makeWorkshop() {
  const builder = new Builder();
  builder.pipes(0, 0, 0, 24);
  builder.pipes(waterColumn, 0, waterColumn, 54);
  builder.pipes(heavyColumn, 10, heavyColumn, 30);
  builder.pipes(refineryLightColumn, 12, refineryLightColumn, 26);
  builder.pipes(lightColumn, 26, lightColumn, 40);
  builder.pipes(lightColumn + 1, 26, refineryLightColumn - 1, 26);
  builder.pipes(gasColumn, 14, gasColumn, 47);

  const entry = builder.pole(1, 3);
  const middle = poleAfter(builder, entry, 1, 12);
  const lowerRefinery = poleAfter(builder, middle, 1, 21);
  const beforeCracking = poleAfter(builder, lowerRefinery, 1, 26);
  const upperCracking = poleAfter(builder, beforeCracking, 1, 31);
  const lowerCracking = poleAfter(builder, upperCracking, 1, 39);
  const sulfurPower = poleAfter(builder, lowerCracking, 1, 48);
  const beforeProduction = poleAfter(builder, sulfurPower, 2, 53);
  addRefineries(builder, entry, lowerRefinery);
  addCrackers(builder, upperCracking, lowerCracking);
  addSulfur(builder, sulfurPower);
  addProduction(builder, beforeProduction);

  builder.power(entry);
  for (const [item, medium, x, y, direction, supply] of [
    ['crude-oil', 'pipe', 0, 0, south, 14400],
    ['water', 'pipe', waterColumn, 0, south, 43500],
    ['coal', 'belt', 0, coalY, east, 960],
  ]) {
    builder.port('input', medium, item, x, y, direction, rates[item]);
    builder.ports.at(-1).supplyPerMinute = supply;
  }
  builder.port('output', 'belt', 'explosives', outletX, productY, east, target);
  return builder.finish({ ...rates, refineries: 12, heavyCrackers: 4, lightCrackers: 12,
    sulfurPlants: 9, explosivePlants: 64 });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/fuel-chemistry/explosives/', import.meta.url));
  await mkdir(destination, { recursive: true });
  const { entities, wires, ports, bounds, ratings } = makeWorkshop();
  const source = { blueprint: { entities, wires } };
  const copySpacing = { x: bounds.maxX - bounds.minX + 4, y: bounds.maxY - bounds.minY + 5 };
  const description = '北侧从左接原油和水，西侧接煤和电，东侧出满红带炸药。重油和轻油全裂解，硫磺在厂内生产。';
  const entries = [];
  for (const [suffix, title, second] of [
    ['', '', null],
    ['-east-west', ' · 东西双联', { x: copySpacing.x, y: 0 }],
    ['-north-south', ' · 南北双联', { x: 0, y: copySpacing.y }],
  ]) {
    const copies = [{ x: 0, y: 0 }, ...(second ? [second] : [])];
    const name = 'explosives' + suffix;
    const design = designBlueprint({
      label: label + title, description,
      icons: [{ index: 1, signal: { name: 'explosives' } }],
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
}
