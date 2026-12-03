import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';

const builder = new Builder();
const label = '灰瓶工场 · 紧凑版 360／分';
const firstMachineX = 13;
const outputX = 90;
const redBeltRate = 1800;
const packRate = 360;
const rows = [
  { y: 0, banks: [
    { recipe: 'stone-wall', count: 12, top: [[0, north], [1, north]], bottom: [[0, north]] },
    { recipe: 'firearm-magazine', count: 6, firstX: 50, top: [[0, north], [1, north]], bottom: [[0, north]] },
  ] },
  { y: 9, banks: [{ recipe: 'piercing-rounds-magazine', count: 13,
    top: [[0, north, true], [1, north]], bottom: [[0, south], [1, north, true]] }] },
  ...[18, 27].map((y) => ({ y, banks: [{ recipe: 'grenade', count: 17,
    top: [[0, north, true], [1, north]], bottom: [[0, north]] }] })),
  ...[36, 45].map((y) => ({ y, banks: [{ recipe: 'military-science-pack', count: 21,
    top: [[0, north, true], [1, north]], bottom: [[0, south], [1, north, true]] }] })),
];

function inserter(x, y, direction, long) {
  builder.tile(long ? 'long-handed-inserter' : 'fast-inserter', x, y, { direction });
}

function tunnel(start, end, fixed, vertical = false) {
  const direction = vertical ? south : start < end ? east : west;
  builder.tile('fast-underground-belt', vertical ? fixed : start, vertical ? start : fixed, { direction, type: 'input' });
  builder.tile('fast-underground-belt', vertical ? fixed : end, vertical ? end : fixed, { direction, type: 'output' });
}

function splitter(x, y, direction) {
  if (direction === east) {
    builder.add('fast-splitter', x + 0.5, y + 1, { direction }, 1, 2);
  } else {
    builder.add('fast-splitter', x + 1, y + 0.5, { direction }, 2, 1);
  }
}

function port(item, y, itemsPerMinute) {
  return { role: 'input', item, position: { x: 0.5, y: y + 0.5 }, direction: east,
    itemsPerMinute, supplyPerMinute: redBeltRate };
}

const power = builder.pole(0, 4);
const westRelay = builder.pole(8, 3);
builder.wire(power, westRelay);
let previousRowBottom = westRelay;
for (const { y, banks } of rows) {
  let previousTop;
  let previousBottom;
  for (const { recipe, count, firstX = firstMachineX, top, bottom } of banks) {
    for (let i = 0; i < count; i++) {
      const x = firstX + 3 * i;
      builder.add('assembling-machine-2', x + 1.5, y + 4.5, { recipe }, 3, 3);
      for (const [offset, direction, long] of top) inserter(x + offset, y + 2, direction, long);
      for (const [offset, direction, long] of bottom) inserter(x + offset, y + 6, direction, long);
      if (i % 2 === 0) {
        const topPole = builder.pole(x + 2, y + 2);
        const bottomPole = builder.pole(x + 2, y + 6);
        builder.wire(topPole, bottomPole);
        if (!previousTop) {
          builder.wire(previousRowBottom, topPole);
          previousRowBottom = bottomPole;
        } else {
          builder.wire(previousTop, topPole);
          builder.wire(previousBottom, bottomPole);
        }
        previousTop = topPole;
        previousBottom = bottomPole;
      }
    }
  }
}

// Raw iron separates the magazine feed from the two grenade banks.
builder.belts(0, 18, 2, 18, east);
splitter(3, 17, east);
builder.belts(4, 17, 4, 0, north, east);
builder.belts(5, 0, 49, 0, east, south);
builder.belts(49, 1, 67, 1, east);
builder.belts(4, 18, 6, 18, east);
splitter(7, 17, east);
builder.belt(8, 18, east);
tunnel(9, 11, 18);
builder.belts(12, 18, 63, 18, east);
builder.belts(8, 17, 10, 17, east, south);
builder.belts(10, 18, 10, 27, south, east);
builder.belts(11, 27, 63, 27, east);

// The coal inlet feeds both grenade rows at up to 15/s each.
builder.belts(0, 19, 5, 19, east);
splitter(6, 19, east);
builder.belts(7, 19, 8, 19, east);
tunnel(9, 11, 19);
builder.belts(12, 19, 63, 19, east);
builder.belts(7, 20, 7, 28, south, east);
builder.belts(8, 28, 63, 28, east);

builder.belts(0, 1, 2, 1, east);
tunnel(3, 5, 1);
builder.belts(6, 1, 47, 1, east);
for (const y of [9, 10]) {
  builder.belts(0, y, 2, y, east);
  tunnel(3, 6, y);
  builder.belts(7, y, 51, y, east);
}

// Walls descend on the west; ammunition and grenades approach from the east.
builder.belts(48, 7, 5, 7, west, south);
builder.belts(5, 8, 5, 15, south);
tunnel(16, 22, 5, true);
builder.belts(5, 23, 5, 41, south);
splitter(5, 42, south);
builder.belts(6, 43, 75, 43, east);
builder.belts(5, 43, 5, 52, south, east);
builder.belts(6, 52, 75, 52, east);

builder.belts(50, 7, 74, 7, east, south);
builder.belts(74, 8, 74, 16, south, west);
builder.belts(73, 16, 13, 16, west);

builder.belts(13, 17, 88, 17, east, south);
builder.belts(88, 18, 88, 35, south);
splitter(87, 36, south);
builder.belts(87, 37, 84, 37, west);
tunnel(83, 81, 37);
builder.belts(80, 37, 13, 37, west);
builder.belts(88, 37, 88, 46, south, west);
tunnel(87, 84, 46);
builder.belts(83, 46, 13, 46, west);

builder.belts(13, 25, 85, 25, east, south);
builder.belts(85, 26, 85, 36, south, west);
tunnel(84, 80, 36);
builder.belts(79, 36, 13, 36, west);
builder.belts(13, 34, 82, 34, east, south);
builder.belts(82, 35, 82, 45, south, west);
builder.belts(81, 45, 13, 45, west);

builder.belts(13, 44, 80, 44, east);
tunnel(81, 83, 44);
builder.belts(84, 44, 85, 44, east, south);
builder.belts(85, 45, 85, 52, south);
builder.belts(13, 53, outputX, 53, east);

const ports = [
  port('stone-brick', 1, 1800),
  port('steel-plate', 9, 90),
  port('copper-plate', 10, 180),
  port('iron-plate', 18, 1620),
  port('coal', 19, 1800),
  { role: 'output', item: 'military-science-pack', position: { x: outputX + 0.5, y: 53.5 },
    direction: east, itemsPerMinute: packRate },
  { role: 'power', position: power.position },
];
const description = '西侧从北至南接石砖、钢材、铜板、铁板和煤。东南侧取灰瓶。西侧电杆接电。' +
  '组装机 II 厂内生产弹匣、手雷和墙壁，每份独立接料、出料及供电。';
const source = { blueprint: { entities: builder.entities, wires: builder.wires } };
const { minX, minY, maxX, maxY } = builder.finish({}).bounds;
const width = maxX - minX;
const height = maxY - minY;
const pitch = { x: width + 5, y: height + 4 };
const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops-compact/gray/', import.meta.url));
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
    width: width + offsets.at(-1).x,
    height: height + offsets.at(-1).y,
    pitch,
    cells: offsets.map(({ x, y }, index) => ({
      id: ids[index],
      ports: ports.map((port) => ({ ...port, position: { x: port.position.x + x, y: port.position.y + y } })),
    })),
  };
  await writeFile(join(destination, 'gray' + suffix + '.txt'), bytes);
  await writeFile(join(destination, 'gray' + suffix + '.json'), JSON.stringify(manifest, null, 2) + '\n');
}
