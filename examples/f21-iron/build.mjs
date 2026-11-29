import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint, encodeBlueprint } from '../../lib/index.mjs';
import { createBuffer } from './buffer.mjs';
import { createSmelting } from './smelting.mjs';

const destination = process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url));
await mkdir(destination, { recursive: true });

const ironIcon = { signal: { name: 'iron-plate' }, index: 1 };
const furnaceIcon = { signal: { name: 'steel-furnace' }, index: 2 };
const variants = [];
for (const option of [
  { file: 'F21-starter-12', label: 'F21｜铁板起步 · 12 钢炉', lines: 1, furnacesPerRow: 6 },
  { file: 'F21-iron-48', label: 'F21｜铁板冶炼 · 一红带 · 48 钢炉', lines: 1, furnacesPerRow: 24 },
  { file: 'F21-iron-96', label: 'F21｜铁板冶炼 · 两红带 · 96 钢炉', lines: 2, furnacesPerRow: 24 },
]) {
  const { file, label, lines, furnacesPerRow } = option;
  const { entities, wires, ports, bounds, ratings } = createSmelting({ lines, furnacesPerRow });
  const count = lines * furnacesPerRow * 2;
  const result = designBlueprint({
    label,
    description: '左侧上口进铁矿，中口出铁板，下口进煤。接电后可用蓝机械臂工作。四厢车站经缓冲仓接红带。直接复制整线可扩产。',
    icons: [ironIcon, furnaceIcon],
    entities,
    wires,
  });
  variants.push({ file, label, count, ports, bounds, ratings, ...result });
}

variants.push({
  file: 'F21-buffer',
  ports: [
    { role: 'input', position: { x: 0.5, y: 0.5 }, direction: 4 },
    { role: 'output', position: { x: 18.5, y: 0.5 }, direction: 4 },
    { role: 'power', position: { x: 7.5, y: 2.5 } },
  ],
  bounds: { minX: 0, minY: -4, maxX: 19, maxY: 5 },
  ...designBlueprint({
    label: 'F21｜单物料红带缓冲箱组',
    description: '西进东出，两排铁箱并联。每份只走一种材料。保留接电口和箱子检查通道。',
    icons: [{ signal: { name: 'iron-chest' }, index: 1 }],
    ...createBuffer(),
  }),
});

for (const { file, blueprint } of variants) {
  await writeFile(join(destination, `${file}.txt`), blueprint + '\n');
}
const book = encodeBlueprint({
  blueprint_book: {
    item: 'blueprint-book',
    label: 'F21｜四厢铁路铁板厂 · 冶炼及料仓',
    description: '铁矿和煤从独立红带进入，铁板从红带返回装车仓。内含手铺起步、单线、双线和单物料缓冲箱。',
    icons: [ironIcon, furnaceIcon],
    active_index: 1,
    version: variants[0].document.blueprint.version,
    blueprints: variants.map(({ document }, index) => ({ index, ...document })),
  },
});
await writeFile(join(destination, 'F21-blueprint-book.txt'), book + '\n');
const interfaces = variants.map(({ file, count, ports, bounds, ratings, inspection }) => ({
  file: file + '.txt',
  count,
  ports,
  bounds,
  ratings,
  entityCount: inspection.entityCount,
  materialList: inspection.prototypes,
}));
await writeFile(join(destination, 'interfaces.json'), JSON.stringify(interfaces, null, 2) + '\n');
