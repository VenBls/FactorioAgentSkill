import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south } from '../../robot-rail-start/industries/builder.mjs';

const labels = [
  ['automation-science-pack', '红瓶'], ['logistic-science-pack', '绿瓶'],
  ['military-science-pack', '灰瓶'], ['chemical-science-pack', '蓝瓶'],
  ['production-science-pack', '紫瓶'], ['utility-science-pack', '黄瓶'],
  ['space-science-pack', '白瓶'],
];
const columns = [24, 19, 14, 9];
const rowStarts = [25, 36];
const beltRows = [0, 1, 7, 8];
const labsPerRow = 24;
const unitsPerMinute = labsPerRow * rowStarts.length * 2;
const firstLabCenter = 31;
const lastLabCenter = firstLabCenter + (labsPerRow - 1) * 4;
const beltEnd = lastLabCenter + 1;
const builder = new Builder();

for (const [index, column] of columns.entries()) {
  const pairTop = 6 * index;
  const merge = pairTop + 2;
  builder.belts(0, pairTop, 7, pairTop, east, south);
  builder.belt(7, pairTop + 1, south);
  builder.port('input', 'belt', labels[2 * index][0], 0, pairTop, east, unitsPerMinute);

  if (labels[2 * index + 1]) {
    builder.belts(0, pairTop + 4, 7, pairTop + 4, east, north);
    builder.belt(7, pairTop + 3, north);
    builder.port('input', 'belt', labels[2 * index + 1][0], 0, pairTop + 4, east, unitsPerMinute);
  } else {
    // Keep the white-only junction straight, so the feed still enters through one lane.
    builder.belt(6, merge, east);
  }
  builder.belts(7, merge, column, merge, east, south);

  let startY = merge + 1;
  for (const start of rowStarts) {
    const feedY = start + beltRows[index];
    builder.belts(column, startY, column, feedY - 2, south);
    builder.add('fast-splitter', column + 1, feedY - 0.5, { direction: south }, 2, 1);
    let nextX = column + 1;
    const crossedColumns = columns.slice(0, index).reverse();
    for (const cross of crossedColumns) {
      builder.belts(nextX, feedY, cross - 2, feedY, east);
      builder.beltTunnelEast(cross - 1, cross + 2, feedY);
      nextX = cross + 3;
    }
    builder.belts(nextX, feedY, beltEnd, feedY, east);
    startY = feedY;
  }
}

const power = builder.pole(0, 22);
builder.power(power);
const entryPoles = [power, ...[7, 15, 22, 29].map((x) => builder.pole(x, 22))];
function linkPoles(poles) {
  for (let i = 1; i < poles.length; i++) builder.wire(poles[i - 1], poles[i]);
}
linkPoles(entryPoles);

const firstPower = [];
for (const start of rowStarts) {
  const poles = [];
  for (let x = firstLabCenter; x <= lastLabCenter; x += 4) {
    builder.add('lab', x + 0.5, start + 4.5, {}, 3, 3);
    builder.tile('fast-inserter', x, start + 2, { direction: north });
    builder.tile('long-handed-inserter', x + 1, start + 2, { direction: north });
    builder.tile('fast-inserter', x, start + 6, { direction: south });
    builder.tile('long-handed-inserter', x + 1, start + 6, { direction: south });
    poles.push(builder.pole(x - 2, start + 4));
  }
  linkPoles(poles);
  firstPower.push(poles[0]);
}
builder.wire(entryPoles.at(-1), firstPower[0]);
linkPoles([firstPower[0], builder.pole(28, 35), firstPower[1]]);

const layout = builder.finish({ labs: labsPerRow * rowStarts.length, unitsPerMinute });
const width = layout.bounds.maxX - layout.bounds.minX;
const height = layout.bounds.maxY - layout.bounds.minY;
const pitch = { x: width + 5, y: height + 4 };
const name = '七瓶科研中心 · 48 实验室';
const design = designBlueprint({
  label: name,
  description: '西侧七个独立进料口从上到下接红、绿、灰、蓝、紫、黄、白瓶，西侧下方电杆接电。原版普通实验室两排，每排 24 台。',
  icons: [{ index: 1, signal: { name: 'lab' } }, { index: 2, signal: { name: 'space-science-pack' } }],
  metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false },
  blocks: [{ id: 'research', source: { blueprint: { entities: layout.entities, wires: layout.wires } } }],
});
const data = design.blueprint + '\n';
const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops/research/', import.meta.url));
const manifest = {
  label: name, width, height, pitch, ...layout.ratings, blueprintSha256: createHash('sha256').update(data).digest('hex'),
  entityCount: design.inspection.entityCount,
  ports: layout.ports.map((port) => ({
    ...port, ...(port.item && { name: labels.find(([name]) => name === port.item)[1], supplyPerMinute: 1800 }),
  })),
};
await mkdir(destination, { recursive: true });
await writeFile(join(destination, 'research.txt'), data);
await writeFile(join(destination, 'research.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(name, width, height, design.inspection.entityCount);
