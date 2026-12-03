import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south } from '../../robot-rail-start/industries/builder.mjs';

const builder = new Builder();
const firstLabX = 32;
const labsPerRow = 24;
const lastBeltX = firstLabX + labsPerRow * 3 - 1;
const unitsPerMinute = labsPerRow * 4;
const packs = [
  ['automation-science-pack', '红瓶'], ['logistic-science-pack', '绿瓶'],
  ['military-science-pack', '灰瓶'], ['chemical-science-pack', '蓝瓶'],
  ['production-science-pack', '紫瓶'], ['utility-science-pack', '黄瓶'],
  ['space-science-pack', '白瓶'],
];

function inlet(index, y) {
  const [item, name] = packs[index];
  builder.port('input', 'belt', item, 0, y, east, unitsPerMinute);
  Object.assign(builder.ports.at(-1), { name, supplyPerMinute: 1800 });
}

function mergePair(firstIndex, y) {
  builder.belts(0, y, 3, y, east, south);
  builder.belts(0, y + 2, 3, y + 2, east, north);
  builder.belt(2, y + 1, east);
  inlet(firstIndex, y);
  inlet(firstIndex + 1, y + 2);
}

function eastThrough(x, end, y, crossings) {
  for (const cross of crossings) {
    builder.belts(x, y, cross - 2, y, east);
    builder.beltTunnelEast(cross - 1, cross + 1, y);
    x = cross + 2;
  }
  builder.belts(x, y, end, y, east);
}

// Purple/yellow and white share two continuous belts between the rows.
// Red/green and gray/blue each have a split feeder for the two outer sides.
mergePair(0, 0);
builder.belts(3, 1, 8, 1, east);
builder.add('fast-splitter', 9.5, 1, { direction: east }, 1, 2);
builder.belts(10, 0, lastBeltX, 0, east);
builder.belts(10, 1, 12, 1, east, south);
builder.belts(12, 2, 12, 15, south, east);
builder.belts(13, 15, lastBeltX, 15, east);

mergePair(2, 4);
eastThrough(3, 16, 5, [12]);
builder.add('fast-splitter', 17.5, 5, { direction: east }, 1, 2);
builder.belts(18, 4, 18, 1, north, east);
builder.belts(19, 1, lastBeltX, 1, east);
builder.belts(18, 5, 20, 5, east, south);
builder.belts(20, 6, 20, 14, south, east);
builder.belts(21, 14, lastBeltX, 14, east);

mergePair(4, 8);
eastThrough(3, 23, 9, [12, 20]);
builder.belt(24, 9, north);
eastThrough(24, lastBeltX, 8, [30]);

inlet(6, 12);
eastThrough(0, 29, 12, [12, 20]);
builder.belts(30, 12, 30, 7, north, east);
builder.belts(31, 7, lastBeltX, 7, east);

const power = builder.pole(0, 14);
builder.power(power);
let westPower = power;
for (const x of [7, 15, 23, 31]) {
  const relay = builder.pole(x, 13);
  builder.wire(westPower, relay);
  westPower = relay;
}

for (let index = 0; index < labsPerRow; index++) {
  const x = firstLabX + index * 3;
  for (const centerY of [4, 11]) builder.add('lab', x + 1.5, centerY + 0.5, {}, 3, 3);
  for (const [y, direction] of [[2, north], [6, south], [9, north], [13, south]]) {
    builder.tile('fast-inserter', x, y, { direction });
    builder.tile('long-handed-inserter', x + 1, y, { direction });
  }
  if (index % 2 === 0) {
    const relays = [13, 9, 6, 2].map((y) => builder.pole(x + 2, y));
    builder.wire(westPower, relays[0]);
    westPower = relays[0];
    for (let index = 1; index < relays.length; index++) builder.wire(relays[index - 1], relays[index]);
  }
}

const layout = builder.finish({ labs: labsPerRow * 2, unitsPerMinute });
const width = layout.bounds.maxX - layout.bounds.minX;
const height = layout.bounds.maxY - layout.bounds.minY;
const pitch = { x: width + 5, y: height + 4 };
const label = '七瓶科研中心 · 紧凑 48 实验室';
const design = designBlueprint({
  label,
  description: '西侧七个料口从北至南接红、绿、灰、蓝、紫、黄、白瓶。接西南电杆。两行各 24 台普通实验室共用中间两条带。',
  icons: [{ index: 1, signal: { name: 'lab' } }, { index: 2, signal: { name: 'space-science-pack' } }],
  metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false },
  blocks: [{ id: 'research', source: { blueprint: { entities: layout.entities, wires: layout.wires } } }],
});
const bytes = design.blueprint + '\n';
const manifest = {
  label, width, height, pitch, ...layout.ratings, blueprintSha256: createHash('sha256').update(bytes).digest('hex'),
  entityCount: design.inspection.entityCount, ports: layout.ports,
};
const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops-compact/research/', import.meta.url));
await mkdir(destination, { recursive: true });
await writeFile(join(destination, 'research.txt'), bytes);
await writeFile(join(destination, 'research.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(label, width, height, design.inspection.entityCount);
