import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';

const cellHeight = 62;
const cellPitch = 63;
const cellsPerBank = 3;
const bankCount = 4;
const cellX = 8;
const bankCollectorX = 62;
const fuelOutputY = 53;
const bankPitch = bankCollectorX + 1;
const bankOutputY = 2 + (cellsPerBank - 1) * cellPitch + fuelOutputY + 2;
const cellThroughput = 150;
const oilPerFuel = 8800 / 73;
const waterPerFuel = 6050 / 73;
const moduleName = 'speed-module-3';
const moduleInventory = 4;
const label = '满红带火箭燃料工场 · 原油与水';
const feedPerMinute = 1200 * 60;

function speedModules(count) {
  return [{
    id: { name: moduleName, quality: 'normal' },
    items: { in_inventory: Array.from({ length: count }, (_, stack) => ({ inventory: moduleInventory, stack })) },
  }];
}

function machine(builder, name, x, y, recipe, direction, size, modules = 3) {
  builder.add(name, x + 0.5, y + 0.5, { recipe, direction, items: speedModules(modules) }, size, size);
}

function eastPipeTunnel(builder, first, last, y) {
  builder.tile('pipe-to-ground', first, y, { direction: west });
  builder.tile('pipe-to-ground', last, y, { direction: east });
}

function powerLine(builder, points, first) {
  let previous = first;
  for (const [x, y] of points) {
    const next = builder.pole(x, y);
    if (previous) builder.wire(previous, next);
    previous = next;
  }
  return previous;
}

function refineryRow(builder, relay) {
  builder.pipes(4, 0, 41, 0);
  builder.pipes(3, 2, 36, 2);
  builder.pipes(8, 4, 40, 4);
  eastPipeTunnel(builder, 41, 43, 4);
  builder.pipes(44, 4, 45, 4);
  for (const [y, end] of [[13, 35], [15, 37]]) {
    builder.pipe(0, y);
    eastPipeTunnel(builder, 1, 3, y);
    builder.pipes(4, y, end, y);
  }
  const poles = [];
  for (let x = 6; x <= 36; x += 5) {
    machine(builder, 'oil-refinery', x, 9, 'advanced-oil-processing', north, 5);
    builder.pipeTunnel(x - 2, 1, 6);
    builder.pipeTunnel(x, 3, 6);
    builder.pipes(x + 2, 5, x + 2, 6);
    builder.pipe(x - 1, 12);
    builder.pipeTunnel(x + 1, 12, 14);
    poles.push([x, 12]);
  }
  powerLine(builder, poles, relay);
}

function heavyCrackers(builder, relay) {
  builder.pipeTunnel(4, 14, 17);
  builder.pipes(4, 18, 33, 18);
  builder.pipes(31, 20, 41, 20);
  builder.pipes(3, 27, 33, 27);
  for (const x of [30, 34]) {
    machine(builder, 'chemical-plant', x, 24, 'heavy-oil-cracking', north, 3);
    builder.pipeTunnel(x - 1, 19, 22);
    builder.pipes(x + 1, 21, x + 1, 22);
    builder.pipe(x - 1, 26);
  }
  powerLine(builder, [8, 15, 22, 28, 32, 36].map((x) => [x, 24]), relay);
}

function solidFuelRows(builder, relays) {
  builder.pipes(3, 31, 17, 31);
  builder.pipes(28, 31, 45, 31);
  builder.pipes(3, 43, 15, 43);
  builder.pipes(30, 43, 45, 43);
  for (const [i, row] of [
    { y: 34, inletY: 32, armY: 36, direction: north, light: [6, 10, 14, 18], gas: [29], extraPoles: [25] },
    { y: 40, inletY: 42, armY: 38, direction: south, light: [6, 10, 14], gas: [29, 33, 37], extraPoles: [23] },
  ].entries()) {
    const inletOffset = row.direction === north ? -1 : 1;
    for (const [product, xs] of [['light-oil', row.light], ['petroleum-gas', row.gas]]) {
      for (const x of xs) {
        machine(builder, 'chemical-plant', x, row.y, 'solid-fuel-from-' + product, row.direction, 3);
        builder.pipe(x + inletOffset, row.inletY);
        builder.tile('fast-inserter', x - 1, row.armY, { direction: row.direction });
        builder.tile('fast-inserter', x, row.armY, { direction: row.direction });
      }
    }
    const poles = [...row.light.map((x) => x + 2), ...row.extraPoles, ...row.gas.map((x) => x + 2)];
    powerLine(builder, poles.map((x) => [x, row.y]), relays[i]);
  }
  builder.belts(5, 37, 40, 37, east, south);
  builder.belts(40, 38, 40, 41, south);
  builder.beltTunnel(40, 42, 44);
  builder.belts(40, 45, 40, fuelOutputY, south, west);
  builder.belts(39, fuelOutputY, 5, fuelOutputY, west);
}

function rocketAssemblers(builder, relays) {
  const centers = [6, 11, 16, 21, 26, 31];
  for (const y of [45, 61]) builder.pipes(3, y, 31, y);
  for (const [i, row] of [
    { y: 50, direction: north, fluid: [46, 48], outArm: 48, inArm: 52, pickup: south },
    { y: 56, direction: south, fluid: [58, 60], outArm: 58, inArm: 54, pickup: north },
  ].entries()) {
    for (const x of centers) {
      machine(builder, 'assembling-machine-3', x, row.y, 'rocket-fuel', row.direction, 3, 4);
      builder.pipeTunnel(x, ...row.fluid);
      builder.tile('fast-inserter', x - 1, row.outArm, { direction: row.pickup });
      for (const dx of [-1, 0]) builder.tile('fast-inserter', x + dx, row.inArm, { direction: row.pickup });
    }
    powerLine(builder, centers.map((x) => [x + 2, row.y]), relays[i]);
  }
  builder.belts(5, 47, 38, 47, east);
  builder.beltTunnelEast(39, 42, 47);
  builder.belts(43, 47, 44, 47, east, south);
  builder.belts(44, 48, 44, 52, south);
  builder.belts(5, 59, 44, 59, east, north);
  builder.belts(44, 58, 44, 54, north);
  builder.belts(43, fuelOutputY, 50, fuelOutputY, east);
}

function createCell() {
  const builder = new Builder();
  builder.pipes(42, 0, 42, 20);
  builder.pipes(46, 4, 46, 43);
  builder.pipes(2, 2, 2, cellHeight - 1);
  const relay = new Map();
  let previous;
  for (const y of [0, 7, 12, 19, 24, 29, 34, 40, 45, 50, 56]) {
    previous = powerLine(builder, [[1, y]], previous);
    relay.set(y, previous);
  }
  refineryRow(builder, relay.get(12));
  heavyCrackers(builder, relay.get(24));
  solidFuelRows(builder, [relay.get(34), relay.get(40)]);
  rocketAssemblers(builder, [relay.get(50), relay.get(56)]);
  builder.power(relay.get(0));
  builder.port('input', 'pipe', 'water', 0, 13, east, cellThroughput * waterPerFuel);
  builder.ports.at(-1).supplyPerMinute = 13200;
  builder.port('input', 'pipe', 'crude-oil', 0, 15, east, cellThroughput * oilPerFuel);
  builder.ports.at(-1).supplyPerMinute = 19200;
  builder.port('output', 'belt', 'rocket-fuel', 50, fuelOutputY, east, cellThroughput);
  return builder.finish({ modules: 108, cells: 1, ratedOutputPerMinute: cellThroughput });
}

function createBank(cell, { count = cellsPerBank, outletY = bankOutputY, balanceLanes = false } = {}) {
  const builder = new Builder();
  const entry = builder.pole(6, 0);
  builder.power(entry);
  const taps = [];
  for (let i = 0; i < count; i++) {
    const y = 2 + i * cellPitch;
    const copy = builder.append(cell, cellX, y);
    const localPower = copy.ports.find(({ role }) => role === 'power');
    const inletPower = builder.pole(6, y);
    builder.wire(inletPower, builder.entities[localPower.entityNumber - 1]);
    taps.push(inletPower);
    builder.pipes(4, y + 13, cellX - 1, y + 13);
    builder.pipe(1, y + 15);
    eastPipeTunnel(builder, 2, 4, y + 15);
    builder.pipes(5, y + 15, cellX - 1, y + 15);
    const tapY = y + fuelOutputY;
    const firstBelt = cellX + 51;
    if (balanceLanes && i % 2 === 1) {
      builder.belts(firstBelt, tapY, bankCollectorX - 2, tapY, east);
      builder.beltTunnelEast(bankCollectorX - 1, bankCollectorX + 1, tapY);
      builder.belts(bankCollectorX + 2, tapY, bankCollectorX + 2, tapY + 2, south, west);
      builder.belt(bankCollectorX + 1, tapY + 2, west);
    } else {
      builder.belts(firstBelt, tapY, bankCollectorX - 1, tapY, east);
    }
  }
  const last = 2 + (count - 1) * cellPitch;
  builder.pipes(3, 0, 3, last + 13);
  builder.pipes(0, 0, 0, last + 15);
  builder.belts(bankCollectorX, fuelOutputY + 1, bankCollectorX, outletY, south);
  let previous = entry;
  for (const target of taps) {
    while (target.position.y - previous.position.y > 9) {
      let y = previous.position.y + 7.5;
      while (builder.occupied.has(`6,${y}`)) y--;
      previous = powerLine(builder, [[6, y]], previous);
    }
    builder.wire(previous, target);
    previous = target;
  }
  for (const [material, x, rate, supply] of [
    ['crude-oil', 0, oilPerFuel, 19200], ['water', 3, waterPerFuel, 13200],
  ]) {
    builder.port('input', 'pipe', material, x, 0, south, rate * cellThroughput * count);
    builder.ports.at(-1).supplyPerMinute = supply * count;
  }
  builder.port('output', 'belt', 'rocket-fuel', bankCollectorX, outletY, south, cellThroughput * count);
  return builder.finish({ modules: cell.ratings.modules * count, cells: count, ratedOutputPerMinute: cellThroughput * count });
}

function createFullInputFactory(cell) {
  const count = 4;
  const last = 2 + (count - 1) * cellPitch;
  const builder = new Builder();
  const bank = createBank(cell, { count, outletY: last + cellHeight - 1, balanceLanes: true });
  const { ports } = builder.append(bank, 0, 3);
  const power = builder.pole(2, 1);
  const entry = ports.find(({ role }) => role === 'power');
  builder.wire(power, builder.entities[entry.entityNumber - 1]);
  builder.power(power);
  const waterPerMinute = feedPerMinute * waterPerFuel / oilPerFuel;
  const ratedOutputPerMinute = feedPerMinute / oilPerFuel;
  for (const [material, x, rate, supply] of [
    ['crude-oil', 0, feedPerMinute, feedPerMinute],
    ['water', 3, waterPerMinute, 850 * 60],
  ]) {
    builder.pipe(x, 0);
    builder.add('pump', x + 0.5, 2, { direction: south }, 1, 2);
    builder.port('input', 'pipe', material, x, 0, south, rate);
    builder.ports.at(-1).supplyPerMinute = supply;
  }
  const output = ports.find(({ role }) => role === 'output');
  builder.ports.push({ ...output, rate: ratedOutputPerMinute });
  return builder.finish({ ...bank.ratings, ratedOutputPerMinute });
}

function createFactory(bank) {
  const builder = new Builder();
  const columns = [];
  for (let i = 0; i < bankCount; i++) {
    const copy = builder.append(bank, i * bankPitch, 0);
    builder.ports.push(...copy.ports.filter(({ role }) => role !== 'output'));
    columns.push(bankCollectorX + i * bankPitch);
  }
  const mergeX = Math.floor((columns[1] + columns[2]) / 2);
  const mergeY = 2 + (cellsPerBank - 1) * cellPitch + cellHeight + 2;
  for (const x of columns) builder.belts(x, bankOutputY + 1, x, mergeY - 1, south);
  builder.belts(columns[0], mergeY, mergeX - 1, mergeY, east);
  builder.belts(columns[3], mergeY, mergeX + 1, mergeY, west);
  builder.belts(mergeX, mergeY - 1, mergeX, mergeY + 2, south);
  const rate = bank.ratings.ratedOutputPerMinute * bankCount;
  builder.port('output', 'belt', 'rocket-fuel', mergeX, mergeY + 2, south, rate);
  return builder.finish({ modules: bank.ratings.modules * bankCount, cells: bank.ratings.cells * bankCount, ratedOutputPerMinute: rate });
}

function createPair(factory, offsetX, offsetY) {
  const builder = new Builder();
  for (const [x, y] of [[0, 0], [offsetX, offsetY]]) {
    builder.ports.push(...builder.append(factory, x, y).ports);
  }
  return builder.finish({
    modules: factory.ratings.modules * 2,
    cells: factory.ratings.cells * 2,
    ratedOutputPerMinute: factory.ratings.ratedOutputPerMinute * 2,
  });
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'input-full': { type: 'boolean' } } });
const fullInput = values['input-full'];
const cell = createCell();
const bank = fullInput ? null : createBank(cell);
const factory = fullInput ? createFullInputFactory(cell) : createFactory(bank);
const copySpacing = fullInput ? { x: factory.bounds.maxX + 4 } : { x: factory.bounds.maxX + 5, y: factory.bounds.maxY + 6 };
const outputFolder = fullInput ? 'input-full/rocket' : 'rocket';
const destination = positionals[0] ?? fileURLToPath(new URL(`../../../out/fuel-chemistry/${outputFolder}/`, import.meta.url));
await mkdir(destination, { recursive: true });
const entries = [];
const variants = [
  ['rocket-fuel', fullInput ? '满原油输入火箭燃料工场 · 横向扩展' : label, factory],
  ['rocket-fuel-east-west', '火箭燃料工场 · 东西双联验收', createPair(factory, copySpacing.x, 0)],
];
if (!fullInput) variants.unshift(
  ['rocket-fuel-cell', '火箭燃料独立单元 · 原油与水', cell],
  ['rocket-fuel-bank', '火箭燃料三联单元 · 原油与水', bank],
);
if (!fullInput) variants.push(['rocket-fuel-north-south', '火箭燃料工场 · 南北双联验收', createPair(factory, 0, copySpacing.y)]);
for (const [name, title, module] of variants) {
  const { entities, wires, ports, bounds, ratings } = module;
  const processDescription = '高级炼油。重油全转轻油。轻油一部分直接用于制造火箭燃料，其余轻油和石油气制固体燃料。需要普通品质速度插件3。';
  const description = fullInput ? '每份北侧接原油1200/秒、水825/秒和电。南侧出火箭燃料约9.95/秒。' + processDescription : processDescription;
  const design = designBlueprint({
    label: title, description, icons: [{ index: 1, signal: { name: 'rocket-fuel' } }],
    blocks: [{ id: 'rocket', source: { blueprint: { entities, wires } } }],
  });
  const bytes = design.blueprint + '\n';
  const file = name + '.txt';
  await writeFile(join(destination, file), bytes);
  entries.push({
    name, label: title, file,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    entities: design.inspection.entityCount, bounds, ratings, ports, extendBeltPorts: true,
    ...(module === factory && { copySpacing }),
    installBlueprintModules: ratings.modules,
  });
  console.log(name, bounds, entities.length + ' entities');
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
