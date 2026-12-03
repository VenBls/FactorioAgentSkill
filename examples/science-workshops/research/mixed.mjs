import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south } from '../../robot-rail-start/industries/builder.mjs';

const pairs = [
  [['automation-science-pack', '红瓶'], ['logistic-science-pack', '绿瓶']],
  [['military-science-pack', '灰瓶'], ['chemical-science-pack', '蓝瓶']],
  [['production-science-pack', '紫瓶'], ['utility-science-pack', '黄瓶']],
  [['space-science-pack', '白瓶'], ['agricultural-science-pack', '农业瓶']],
];
const laneRate = 900;
const banks = 4;
const labsPerRow = 34;
const startX = 29;
const lastX = startX + labsPerRow * 3 - 1;
const bankPitch = 17;
const tapRows = [1, 4, 8, 11];
const builder = new Builder();

function tap(bus, y) {
  const x = 3 * bus;
  builder.add('fast-splitter', x + 1, y - 0.5, { direction: south, output_priority: 'left' }, 2, 1);
  builder.belt(x + 1, y, east);
  if (bus === 0) {
    builder.beltTunnelEast(2, 4, y);
    builder.beltTunnelEast(5, 10, y);
  } else if (x + 1 < 10) builder.beltTunnelEast(x + 2, 10, y);
}

function supplyBank(y) {
  tapRows.forEach((row, bus) => tap(bus, y + row));
  // Red/green and gray/blue split to both outside edges. Keep each mixed belt intact.
  builder.belts(11, y + 1, 13, y + 1, east);
  builder.add('fast-splitter', 14.5, y + 1, { direction: east }, 1, 2);
  builder.belts(15, y, lastX, y, east);
  builder.belt(15, y + 1, east);
  builder.belts(16, y + 1, 16, y + 15, south, east);
  builder.belts(17, y + 15, lastX, y + 15, east);

  builder.belts(11, y + 4, 14, y + 4, east);
  builder.beltTunnelEast(15, 17, y + 4);
  builder.belt(18, y + 4, east);
  builder.add('fast-splitter', 19.5, y + 4, { direction: east }, 1, 2);
  builder.belts(20, y + 3, 20, y + 1, north, east);
  builder.belts(21, y + 1, lastX, y + 1, east);
  builder.belts(20, y + 4, 21, y + 4, east);
  builder.belts(22, y + 4, 22, y + 14, south, east);
  builder.belts(23, y + 14, lastX, y + 14, east);

  // The two inner belts can be reached from either row with one short and one long arm.
  for (const row of [8, 11]) {
    builder.belts(11, y + row, 14, y + row, east);
    builder.beltTunnelEast(15, 17, y + row);
    builder.belts(18, y + row, 20, y + row, east);
    builder.beltTunnelEast(21, 23, y + row);
  }
  builder.belt(24, y + 8, east);
  builder.beltTunnelEast(25, 27, y + 8);
  builder.belts(28, y + 8, lastX, y + 8, east);
  builder.belts(24, y + 11, 25, y + 11, east);
  builder.belts(26, y + 11, 26, y + 7, north, east);
  builder.belts(27, y + 7, lastX, y + 7, east);
}

function labBank(y, power) {
  for (const x of [20, 26]) {
    const next = builder.pole(x, y + 13);
    builder.wire(power, next);
    power = next;
  }
  for (let lab = 0; lab < labsPerRow; lab++) {
    const x = startX + lab * 3;
    for (const row of [4, 11]) builder.add('lab', x + 1.5, y + row + 0.5, {}, 3, 3);
    for (const [row, direction] of [[2, north], [6, south], [9, north], [13, south]]) {
      builder.tile('fast-inserter', x, y + row, { direction });
      builder.tile('long-handed-inserter', x + 1, y + row, { direction });
    }
    if (lab % 2 === 0) {
      const poles = [13, 9, 6, 2].map((row) => builder.pole(x + 2, y + row));
      builder.wire(power, poles[0]);
      power = poles[0];
      for (let i = 1; i < poles.length; i++) builder.wire(poles[i - 1], poles[i]);
    }
  }
}

const power = builder.pole(12, 0);
builder.power(power);
let busPower = power;
for (let index = 0; index < banks; index++) {
  const top = 3 + index * bankPitch;
  supplyBank(top);
  for (const row of [0, 6, 13]) {
    const next = builder.pole(12, top + row);
    builder.wire(busPower, next);
    busPower = next;
  }
  labBank(top, busPower);
}

const inputs = pairs.map((pair, bus) => {
  const column = bus * 3;
  const lastSplitter = 3 + (banks - 1) * bankPitch + tapRows[bus] - 1;
  for (let y = 0; y <= lastSplitter; y++) {
    if (!builder.occupied.has(`${column},${y}`)) builder.belt(column, y, south);
  }
  return {
    position: { x: column + 0.5, y: 0.5 }, direction: south,
    lanes: pair.map(([item, label]) => ({ item, label, perMinute: laneRate })),
  };
});

const { bounds, entities, wires } = builder.finish();
const width = bounds.maxX - bounds.minX;
const height = bounds.maxY - bounds.minY;
const pitch = { x: width + 5, y: height + 5 };
const labs = banks * labsPerRow * 2;
const label = '八瓶科研中心 · 四条双料红带';
const design = designBlueprint({
  label,
  description: '北侧从西向东：红/绿、灰/蓝、紫/黄、白/农业，面向南时按左/右分带道。北侧中型电杆接电。272 台普通实验室。研究速度 6、60 秒一单位时，四条满红带可供各 900 瓶/分钟。农业瓶使用新鲜物料。',
  icons: [
    { index: 1, signal: { name: 'lab' } },
    { index: 2, signal: { name: 'fast-transport-belt' } },
    { index: 3, signal: { name: 'agricultural-science-pack' } },
  ],
  metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false },
  blocks: [{ id: 'research', source: { blueprint: { entities, wires } } }],
});
const bytes = design.blueprint + '\n';
const manifest = {
  label, width, height, pitch, bounds, banks, labsPerRow, labs, inputs, power: power.position,
  technology: 'biolab', labSpeedLevel: 6, laneRate, entityCount: entities.length,
  blueprintSha256: createHash('sha256').update(bytes).digest('hex'),
};
const output = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops-compact/research/', import.meta.url));
await mkdir(output, { recursive: true });
await writeFile(join(output, 'research-mixed.txt'), bytes);
await writeFile(join(output, 'research-mixed.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`${label}: ${width} × ${height}, ${labs} labs, ${entities.length} entities`);
