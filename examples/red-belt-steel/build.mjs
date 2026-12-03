import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../lib/index.mjs';

const north = 0;
const east = 4;
const south = 8;
const west = 12;
const label = 'S02 红带炼钢 · 铁矿直出满带钢材';
const groupCount = 5;
const groupPitch = 23;
const pairsPerRow = 25;
const firstArmX = 22;
const lastArmX = firstArmX + 2 * (pairsPerRow - 1);
const leftCollector = lastArmX + 5;
const rightCollector = lastArmX + 9;
const outputX = rightCollector + 2;
const assemblyHeight = (groupCount - 1) * groupPitch + 23;
const pitch = { x: outputX + 6, y: assemblyHeight + 4 };
const entities = [];
const wires = [];
const ports = [];
const occupied = new Set();

function place(name, x, y, settings = {}, width = 1, height = 1) {
  for (let dx = 0; dx < width; dx++) {
    for (let dy = 0; dy < height; dy++) {
      const tile = `${x + dx},${y + dy}`;
      if (occupied.has(tile)) throw new Error(`${name} overlaps another entity at ${tile}`);
      occupied.add(tile);
    }
  }
  const entity = {
    entity_number: entities.length + 1, name,
    position: { x: x + width / 2, y: y + height / 2 + 2 },
    ...settings,
  };
  entities.push(entity);
  return entity;
}

const belt = (x, y, direction) => place('fast-transport-belt', x, y, { direction });
const pole = (x, y) => place('medium-electric-pole', x, y);
const arm = (x, y, direction) => place('fast-inserter', x, y, { direction });
const fuelArm = (x, y, direction) => place('long-handed-inserter', x, y, { direction });
const connect = (a, b) => wires.push([a.entity_number, 5, b.entity_number, 5]);

function tunnel(x, y, endX, endY, direction) {
  place('fast-underground-belt', x, y, { direction, type: 'input' });
  place('fast-underground-belt', endX, endY, { direction, type: 'output' });
}

function splitter(x, y, direction) {
  const horizontal = direction === east;
  place('fast-splitter', x, y, { direction }, horizontal ? 1 : 2, horizontal ? 2 : 1);
}

function beltPort(name, role, item, entity, itemsPerMinute, supplyPerMinute) {
  ports.push({ name, role, item, position: entity.position, direction: entity.direction, itemsPerMinute, supplyPerMinute });
}

function oreFeed(y, group) {
  beltPort('ore-' + (group + 1), 'input', 'iron-ore', belt(0, y + 3, east), 1800);
  for (let x = 1; x <= 2; x++) belt(x, y + 3, east);
  tunnel(3, y + 3, 8, y + 3, east);
  belt(9, y + 3, east);
  splitter(10, y + 3, east);
  for (let x = 11; x <= 12; x++) belt(x, y + 3, east);
  for (let dy = 1; dy <= 3; dy++) belt(13, y + dy, north);
  for (let dy = 4; dy <= 16; dy++) belt(11, y + dy, south);
  for (let x = 11; x <= 12; x++) belt(x, y + 17, east);
  belt(13, y + 17, south);
  for (let x = 13; x <= lastArmX; x++) {
    belt(x, y, east);
    belt(x, y + 18, east);
  }
}

function coalFeed(y) {
  splitter(5, y + 9, south);
  for (let x = 6; x <= 8; x++) belt(x, y + 10, east);
  tunnel(9, y + 10, 14, y + 10, east);
  belt(15, y + 10, north);
  belt(15, y + 9, east);
  splitter(16, y + 8, east);
  splitter(18, y + 9, east);
  belt(17, y + 9, east);
  for (let dy = 5; dy <= 8; dy++) belt(17, y + dy, north);
  for (let dy = 10; dy <= 13; dy++) belt(19, y + dy, south);
  tunnel(17, y + 4, 17, y - 1, north);
  tunnel(19, y + 14, 19, y + 19, south);
  for (let x = 17; x < 20; x++) belt(x, y - 2, east);
  belt(20, y - 2, south);
  belt(19, y + 20, east);
  belt(20, y + 20, north);
  for (let x = 20; x <= lastArmX; x++) {
    belt(x, y - 1, east);
    belt(x, y + 19, east);
  }
  for (let x = 19; x <= lastArmX; x++) belt(x, y + 9, east);
}

function furnaces(y, westUpper, westLower) {
  let upperPole = westUpper;
  let lowerPole = westLower;
  for (const x of [8, 15]) {
    const upper = pole(x, y + 4);
    const lower = pole(x, y + 14);
    connect(upperPole, upper);
    connect(lowerPole, lower);
    upperPole = upper;
    lowerPole = lower;
  }
  for (let pair = 0; pair < pairsPerRow; pair++) {
    const x = firstArmX + 2 * pair;
    for (const dy of [2, 5, 12, 15]) place('steel-furnace', x - 1, y + dy, {}, 2, 2);
    for (const dy of [1, 4, 7]) arm(x, y + dy, north);
    for (const dy of [11, 14, 17]) arm(x, y + dy, south);
    fuelArm(x - 1, y + 1, north);
    fuelArm(x - 1, y + 7, south);
    fuelArm(x - 1, y + 11, north);
    fuelArm(x - 1, y + 17, south);
    if (pair % 3 === 0) {
      const upper = pole(x - 1, y + 4);
      const lower = pole(x - 1, y + 14);
      connect(upperPole, upper);
      connect(lowerPole, lower);
      upperPole = upper;
      lowerPole = lower;
    }
  }
}

function collectSteel(y) {
  for (let x = 20; x < leftCollector; x++) belt(x, y + 8, east);
  for (let x = 20; x < lastArmX + 2; x++) belt(x, y + 10, east);
  tunnel(lastArmX + 2, y + 10, rightCollector - 2, y + 10, east);
  belt(rightCollector - 1, y + 10, east);
}

beltPort('coal', 'input', 'coal', belt(0, 0, east), 648, 1800);
for (let x = 1; x <= 4; x++) belt(x, 0, east);
belt(5, 0, south);
const power = pole(1, 1);
ports.push({ name: 'power', role: 'power', position: power.position });
let westPole = power;
for (let group = 0; group < groupCount; group++) {
  const y = group * groupPitch;
  for (let dy = group === 0 ? 1 : -groupPitch + 10; dy <= 8; dy++) belt(5, y + dy, south);
  oreFeed(y, group);
  coalFeed(y);
  const upper = pole(1, y + 4);
  const lower = pole(1, y + 12);
  const relay = pole(1, y + 20);
  connect(westPole, upper);
  connect(upper, lower);
  connect(lower, relay);
  westPole = relay;
  furnaces(y, upper, lower);
  collectSteel(y);
}

// Sideload each bank onto its own 15/s collector. Only the final T combines both lanes.
const mergeY = (groupCount - 1) * groupPitch + 16;
for (let y = 7; y < mergeY; y++) belt(leftCollector, y, south);
for (let y = 9; y < mergeY; y++) belt(rightCollector, y, south);
for (let x = leftCollector; x < leftCollector + 2; x++) belt(x, mergeY, east);
for (let x = rightCollector - 1; x <= rightCollector; x++) belt(x, mergeY, west);
for (let y = mergeY; y < mergeY + 2; y++) belt(leftCollector + 2, y, south);
for (let x = leftCollector + 2; x < outputX; x++) belt(x, mergeY + 2, east);
beltPort('steel', 'output', 'steel-plate', belt(outputX, mergeY + 2, east), 1800);

const destination = process.argv[2] ?? fileURLToPath(new URL('../../out/red-belt-steel/', import.meta.url));
await mkdir(destination, { recursive: true });
const description = '西侧最上方接煤，再接五条满载铁矿红带。东侧靠南出一条钢材红带。铁板由炉间机械臂直接转入炼钢炉。接西侧电杆。';
const source = { blueprint: { entities, wires } };
for (const [suffix, title, offset] of [
  ['', '', null],
  ['-east-west', ' · 东西双联', { x: pitch.x, y: 0 }],
  ['-north-south', ' · 南北双联', { x: 0, y: pitch.y }],
]) {
  const copies = [{ x: 0, y: 0 }, ...(offset ? [offset] : [])];
  const variant = designBlueprint({
    label: label + title,
    description: description + `东西步距 ${pitch.x} 格，南北步距 ${pitch.y} 格。每份独立接料、出料和供电。`,
    icons: [{ index: 1, signal: { name: 'steel-plate' } }],
    metadata: offset ? {} : { 'snap-to-grid': pitch, 'absolute-snapping': false },
    blocks: copies.map((translation, i) => ({ id: String.fromCharCode(65 + i), source, offset: translation })),
  });
  const bytes = variant.blueprint + '\n';
  const manifest = {
    label: label + title,
    blueprintSha256: createHash('sha256').update(bytes).digest('hex'),
    entityCount: variant.inspection.entityCount,
    width: outputX + 1 + (offset?.x ?? 0),
    height: assemblyHeight + (offset?.y ?? 0),
    pitch,
    furnacesPerCell: { iron: groupCount * pairsPerRow * 2, steel: groupCount * pairsPerRow * 2 },
    cells: copies.map(({ x, y }, i) => ({
      id: String.fromCharCode(65 + i),
      ports: ports.map((port) => ({ ...port, position: { x: port.position.x + x, y: port.position.y + y } })),
    })),
  };
  const basename = 'S02-red-belt-steel' + suffix;
  await writeFile(join(destination, basename + '.txt'), bytes);
  await writeFile(join(destination, basename + '.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(basename, manifest.width + ' × ' + manifest.height, manifest.entityCount + ' entities');
}
