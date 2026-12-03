import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../../lib/index.mjs';
import { Builder, east, south, west } from '../../../robot-rail-start/industries/builder.mjs';
import { createSolidFuelCell } from '../../solid/build.mjs';

const label = '固体燃料工场 · 满原油输入';
const name = 'solid-fuel';
const targetOil = 1200 * 60;
const waterSupply = 900 * 60;
const productPerBelt = 30 * 60;
const cellCount = 4;
const cellTop = 7;
const crudeInlet = 94;
const waterInlet = 98;
const powerInlet = 95;
const outletRow = 65;

function buildPower(b, cells) {
  const entries = cells.map((cell) => b.entities[cell.ports.find(({ role }) => role === 'power').entityNumber - 1]);
  const targetColumns = [...entries.map(({ position }) => position.x - 0.5), powerInlet].sort((a, z) => a - z);
  let previous;
  for (const x of targetColumns) {
    while (previous && x + 0.5 - previous.position.x > 9) {
      let relayX = previous.position.x + 7.5;
      while (b.occupied.has(`${relayX},1`)) relayX--;
      const relay = b.pole(relayX, 1);
      b.wire(previous, relay);
      previous = relay;
    }
    const pole = b.pole(x, 1);
    if (previous) b.wire(previous, pole);
    previous = pole;
    if (x === powerInlet) b.power(pole);
    else b.wire(pole, entries.find(({ position }) => position.x === pole.position.x));
  }
}

function joinInputs(b, cells) {
  const crudeXs = cells.map((cell) => cell.ports.find(({ fluid }) => fluid === 'crude-oil').position.x - 0.5);
  const waterXs = cells.map((cell) => cell.ports.find(({ fluid }) => fluid === 'water').position.x - 0.5);
  b.pipe(crudeInlet, 0);
  b.add('pump', crudeInlet + 0.5, 2, { direction: south }, 1, 2);
  b.pipes(crudeXs[0], 3, crudeXs.at(-1), 3);
  for (const x of crudeXs) b.pipeTunnel(x, 4, 6);

  b.pipe(waterInlet, 0);
  b.pipeTunnel(waterInlet, 1, 4);
  b.pipes(waterXs[0], 5, waterXs.at(-1), 5);
  for (const x of waterXs) b.pipe(x, 6);
}

function joinOutputs(b, cells, total) {
  const outlets = cells.map((cell) => cell.ports.find(({ role }) => role === 'output').position);
  const columns = outlets.map(({ x }) => x + 0.5);
  const top = outlets[0].y - 0.5;
  for (const x of columns) b.belt(x, top, south);

  // The eastern section supplies the overflow trunk. Each successive
  // splitter fills its south-bound belt before passing excess westward.
  let overflowX = columns.at(-1);
  let overflowY = 57;
  b.belts(overflowX, top + 1, overflowX, overflowY, south, west);
  for (let i = columns.length - 2; i >= 0; i--) {
    const x = columns[i];
    const fullBeltX = x + 1;
    b.belts(x, top + 1, x, overflowY, south);
    b.belts(overflowX - 1, overflowY, fullBeltX, overflowY, west, south);
    b.add('express-splitter', x + 1, overflowY + 1.5, { direction: south, output_priority: 'left' }, 2, 1);
    // A faster feed and several tiles of buffering keep the red outlet
    // compressed when the input streams arrive at different intervals.
    for (let y = overflowY + 2; y < outletRow; y++) {
      b.tile('express-transport-belt', fullBeltX, y, { direction: south });
    }
    b.belt(fullBeltX, outletRow, south);
    overflowY += 2;
    b.port('output', 'belt', 'solid-fuel', fullBeltX, outletRow, south, productPerBelt);
    overflowX = x;
    if (i > 0) b.belt(overflowX, overflowY, west);
  }
  const residualX = overflowX - 2;
  b.belts(overflowX, overflowY, residualX, overflowY, west, south);
  b.belts(residualX, overflowY + 1, residualX, outletRow, south);
  b.port('output', 'belt', 'solid-fuel', residualX, outletRow, south, total - 3 * productPerBelt);
}

function build() {
  const b = new Builder();
  const template = createSolidFuelCell();
  const sectionPitch = template.bounds.maxX + 1;
  const cells = Array.from({ length: cellCount }, (_, i) => b.append(template, i * sectionPitch, cellTop));
  const designWater = targetOil * template.ratings.water / template.ratings['crude-oil'];
  const total = targetOil * template.ratings['solid-fuel'] / template.ratings['crude-oil'];
  joinInputs(b, cells);
  joinOutputs(b, cells, total);
  buildPower(b, cells);
  b.port('input', 'pipe', 'crude-oil', crudeInlet, 0, south, targetOil);
  b.ports.at(-1).supplyPerMinute = targetOil;
  b.port('input', 'pipe', 'water', waterInlet, 0, south, designWater);
  b.ports.at(-1).supplyPerMinute = waterSupply;
  return b.finish({
    'crude-oil': targetOil, water: designWater, 'solid-fuel': total,
    refineries: template.ratings.refineries * cellCount,
    heavyCrackers: template.ratings.heavyCrackers * cellCount,
    lightFuelPlants: template.ratings.lightFuelPlants * cellCount,
    gasFuelPlants: template.ratings.gasFuelPlants * cellCount,
  });
}

const destination = process.argv[2] ?? fileURLToPath(new URL('../../../../out/fuel-chemistry/input-full/solid/', import.meta.url));
await mkdir(destination, { recursive: true });
const { bounds, ports, entities, wires, ratings } = build();
const copySpacing = { x: bounds.maxX - bounds.minX + 4 };
const source = { blueprint: { entities, wires } };
const entries = [];
for (const [suffix, title, offsets] of [
  ['', '', [{ x: 0, y: 0 }]],
  ['-east-west', ' · 东西双联', [{ x: 0, y: 0 }, { x: copySpacing.x, y: 0 }]],
]) {
  const design = designBlueprint({
    label: label + title,
    description: '北侧接原油、水和电，单泵原油进料 1200 单位/秒。南侧最左为余量带，右边三条优先接收固体燃料。',
    icons: [{ index: 1, signal: { name: 'solid-fuel' } }],
    blocks: offsets.map((offset, i) => ({ id: String.fromCharCode(65 + i), source, offset })),
  });
  const file = name + suffix + '.txt';
  const bytes = design.blueprint + '\n';
  await writeFile(join(destination, file), bytes);
  entries.push({
    name: name + suffix, label: label + title, file,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    entities: design.inspection.entityCount,
    bounds: { ...bounds, maxX: bounds.maxX + offsets.at(-1).x },
    copySpacing, ratings, extendBeltPorts: true,
    ports: offsets.flatMap(({ x, y }) => ports.map((port) => ({
      ...port, position: { x: port.position.x + x, y: port.position.y + y },
    }))),
  });
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
console.log(label, bounds.maxX + ' × ' + bounds.maxY, entities.length + ' entities');
