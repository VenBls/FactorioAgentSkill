import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';

const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops/gray/', import.meta.url));
const label = '灰瓶工场 · 双红带限速 360／分';
const redBeltRate = 1800;
const packRate = 360;
const firstMachineX = 7;
const outputX = 145;
const pitch = { x: outputX + 6, y: 61 };
const builder = new Builder();

// Each row places its input-arm aisle two tiles below the first belt and
// its output-arm aisle six tiles below it. Belt directions follow the
// routing, independently of the direction an arm picks up from.
const stages = [
  { recipe: 'firearm-magazine', count: 6, y: 0,
    top: [[0, north], [1, north]], bottom: [[0, north]] },
  { recipe: 'grenade', count: 34, y: 12,
    top: [[0, north, true], [1, north]], bottom: [[0, north]] },
  { recipe: 'piercing-rounds-magazine', count: 13, y: 24,
    top: [[0, north, true], [1, north]], bottom: [[0, south], [1, north, true]] },
  { recipe: 'stone-wall', count: 12, y: 36,
    top: [[0, north], [1, north]], bottom: [[0, north]] },
  { recipe: 'military-science-pack', count: 42, y: 48,
    top: [[0, north, true], [1, north]], bottom: [[0, south], [1, north, true]] },
];

function inserter(x, y, direction, long) {
  builder.tile(long ? 'long-handed-inserter' : 'fast-inserter', x, y, { direction });
}

function underground(fromX, toX, y) {
  const direction = fromX < toX ? east : west;
  builder.tile('fast-underground-belt', fromX, y, { direction, type: 'input' });
  builder.tile('fast-underground-belt', toX, y, { direction, type: 'output' });
}

function input(item, y, rate) {
  return { role: 'input', item, position: { x: 0.5, y: y + 0.5 }, direction: east,
    itemsPerMinute: rate, supplyPerMinute: redBeltRate };
}

const power = builder.pole(1, 4);
let nextRowFeed = power;
for (const stage of stages) {
  const { recipe, count, y, top, bottom } = stage;
  let topPole;
  let bottomPole;
  for (let index = 0; index < count; index++) {
    const x = firstMachineX + index * 3;
    builder.add('assembling-machine-2', x + 1.5, y + 4.5, { recipe }, 3, 3);
    for (const [offset, direction, long] of top) inserter(x + offset, y + 2, direction, long);
    for (const [offset, direction, long] of bottom) inserter(x + offset, y + 6, direction, long);
    if (index % 2 === 0) {
      const topRelay = builder.pole(x + 2, y + 2);
      const bottomRelay = builder.pole(x + 2, y + 6);
      builder.wire(topRelay, bottomRelay);
      if (topPole) {
        builder.wire(topPole, topRelay);
        builder.wire(bottomPole, bottomRelay);
      } else {
        builder.wire(nextRowFeed, topRelay);
        nextRowFeed = bottomRelay;
      }
      topPole = topRelay;
      bottomPole = bottomRelay;
    }
  }
}

// Split the common iron-plate inlet between basic magazines and grenades.
builder.belts(0, 1, 1, 1, east);
builder.add('fast-splitter', 2.5, 2, { direction: east }, 1, 2);
builder.belts(3, 1, 24, 1, east);
builder.belts(3, 2, 3, 12, south, east);
builder.belts(4, 12, 108, 12, east);
builder.belts(0, 13, 108, 13, east);
builder.belts(0, 24, 45, 24, east);
builder.belts(0, 25, 45, 25, east);
builder.belts(0, 37, 42, 37, east);

// The basic magazine belt returns west into the lower side of the red-ammo row.
builder.belts(7, 7, 116, 7, east, south);
builder.belts(116, 8, 116, 31, south, west);
builder.belts(115, 31, 7, 31, west);

// Three intermediate belts return through staggered columns to the final row.
builder.belts(7, 19, 112, 19, east);
underground(113, 119, 19);
builder.belts(120, 19, 143, 19, east, south);
builder.belts(143, 20, 143, 48, south, west);
underground(142, 136, 48);
builder.belts(135, 48, 7, 48, west);

builder.belts(7, 32, 140, 32, east, south);
builder.belts(140, 33, 140, 49, south, west);
underground(139, 136, 49);
builder.belts(135, 49, 7, 49, west);

builder.belts(7, 43, 137, 43, east, south);
builder.belts(137, 44, 137, 55, south, west);
builder.belts(136, 55, 7, 55, west);
builder.belts(7, 56, outputX, 56, east);

const ports = [
  input('iron-plate', 1, 1620),
  input('coal', 13, 1800),
  input('steel-plate', 24, 90),
  input('copper-plate', 25, 180),
  input('stone-brick', 37, 1800),
  { role: 'output', item: 'military-science-pack', position: { x: outputX + 0.5, y: 56.5 },
    direction: east, itemsPerMinute: packRate },
  { role: 'power', position: power.position },
];

const description = '西侧从北至南接铁板、煤、钢材、铜板、石砖。东侧靠南出灰瓶。' +
  '组装机 II 厂内制作制成品。接西侧电杆。每份独立接料、出料和供电。';
const source = { blueprint: { entities: builder.entities, wires: builder.wires } };
const bounds = builder.finish({}).bounds;
const variants = [
  { suffix: '', title: '', offsets: [{ x: 0, y: 0 }] },
  { suffix: '-east-west', title: ' · 东西双联', offsets: [{ x: 0, y: 0 }, { x: pitch.x, y: 0 }] },
  { suffix: '-north-south', title: ' · 南北双联', offsets: [{ x: 0, y: 0 }, { x: 0, y: pitch.y }] },
];

await mkdir(destination, { recursive: true });
for (const { suffix, title, offsets } of variants) {
  const ids = offsets.map((_, index) => String.fromCharCode(65 + index));
  const design = designBlueprint({
    label: label + title,
    description,
    icons: [{ index: 1, signal: { name: 'military-science-pack' } }],
    ...(offsets.length === 1 ? { metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false } } : {}),
    blocks: offsets.map((offset, index) => ({ id: ids[index], source, offset })),
  });
  const bytes = design.blueprint + '\n';
  const manifest = {
    label: label + title,
    blueprintSha256: createHash('sha256').update(bytes).digest('hex'),
    entityCount: design.inspection.entityCount,
    width: bounds.maxX - bounds.minX + offsets.at(-1).x,
    height: bounds.maxY - bounds.minY + offsets.at(-1).y,
    pitch,
    machines: Object.fromEntries(stages.map(({ recipe, count }) => [recipe, count])),
    cells: offsets.map(({ x, y }, index) => ({
      id: ids[index],
      ports: ports.map((port) => ({ ...port, position: { x: port.position.x + x, y: port.position.y + y } })),
    })),
  };
  const baseName = 'gray' + suffix;
  await writeFile(join(destination, baseName + '.txt'), bytes);
  await writeFile(join(destination, baseName + '.json'), JSON.stringify(manifest, null, 2) + '\n');
}
