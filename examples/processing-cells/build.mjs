import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint, encodeBlueprint } from '../../lib/index.mjs';
import { createGreenCell } from './green.mjs';
import { createSmeltingCell } from './smelting.mjs';

const destination = process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url));
const descriptions = [
  { file: 'G01-green', label: 'G01 绿板生产单元', icon: 'electronic-circuit', create: createGreenCell,
    rates: { copper: 270, iron: 180, output: 180 }, portNote: '西侧从上到下：铜板进、铁板进、绿板出。' },
  ...[
    ['iron', '铁板', 'iron-plate', '铁矿', 450],
    ['copper', '铜板', 'copper-plate', '铜矿', 450],
    ['steel', '钢板', 'steel-plate', '铁板', 90],
  ].map(([profile, name, icon, raw, rate]) => ({
    file: `S01-${profile}`, label: `S01 钢炉精炼 · ${name}`, icon, create: () => createSmeltingCell({ profile }),
    rates: { raw: 450, fuel: 16.2, output: rate }, portNote: `西侧进${raw}和煤，东侧出${name}。`,
  })),
  { file: 'S01-steel-chain', label: 'S01 钢炉精炼 · 铁矿直出钢', icon: 'steel-plate', onlySingle: true,
    create: () => createSmeltingCell({ profile: 'steel-chain' }),
    rates: { raw: 450, fuel: 32.4, output: 90 }, portNote: '西侧进铁矿和煤，东侧出钢板。铁板在单元内中转。' },
];

const variants = [
  { suffix: '', title: '', copies: 1 },
  { suffix: '-x2', title: ' · 南北双联', copies: 2, axis: 'y' },
  { suffix: '-wide', title: ' · 东西双联', copies: 2, axis: 'x' },
];

function translate(position, offset) {
  return { x: position.x + offset.x, y: position.y + offset.y };
}

function linkNeighborPoles(entities, offset) {
  const poles = entities.filter(({ name }) => name === 'medium-electric-pole');
  let closest;
  for (const first of poles) {
    for (const second of poles) {
      const a = first.position;
      const b = translate(second.position, offset);
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance <= 9 && (!closest || distance < closest.distance)) closest = { first, second, distance };
    }
  }
  if (!closest) throw new Error('At least one pair of poles must reach across adjacent cells');
  return [{
    from: { block: 'A', entity: closest.first.entity_number, connector: 5 },
    to: { block: 'B', entity: closest.second.entity_number, connector: 5 },
  }];
}

function normalizedPort(port, spec, offset) {
  const { role, name, item, position, direction } = port;
  if (role === 'power') return { role, position: translate(position, offset) };
  const itemsPerMinute = spec.rates[role];
  if (!itemsPerMinute || !(item ?? name)) throw new Error(`Missing flow data for ${spec.file}/${role}`);
  return {
    name: role,
    role: role === 'output' ? 'output' : 'input',
    item: item ?? name,
    position: translate(position, offset),
    direction,
    itemsPerMinute,
    ...(role === 'fuel' ? { supplyPerMinute: 60 } : {}),
  };
}

await mkdir(destination, { recursive: true });
const pages = [];
for (const spec of descriptions) {
  const cell = spec.create();
  const width = cell.bounds.maxX - cell.bounds.minX;
  const height = cell.bounds.maxY - cell.bounds.minY;
  const { pitch } = cell;
  if (pitch.x < width || pitch.y < height) throw new Error(`Copying would overlap ${spec.file}`);
  const source = { blueprint: { entities: cell.entities, wires: cell.wires } };
  for (const { suffix, title, copies, axis } of variants) {
    if (spec.onlySingle && copies > 1) continue;
    const label = spec.label + title;
    const secondOffset = { x: axis === 'x' ? pitch.x : 0, y: axis === 'y' ? pitch.y : 0 };
    const ids = copies === 1 ? ['A'] : ['A', 'B'];
    const offsets = [{ x: 0, y: 0 }, secondOffset];
    const design = designBlueprint({
      label,
      description: `${spec.portNote}每份独立接进料和出料。东西步距 ${pitch.x} 格，南北步距 ${pitch.y} 格。`,
      icons: [{ index: 1, signal: { name: spec.icon } }],
      ...(copies === 1 ? { metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false } } : {}),
      blocks: ids.map((id, i) => ({ id, source, offset: offsets[i] })),
      links: copies === 2 ? linkNeighborPoles(cell.entities, secondOffset) : [],
    });
    const bytes = design.blueprint + '\n';
    const basename = spec.file + suffix;
    const manifest = {
      label,
      blueprintSha256: createHash('sha256').update(bytes).digest('hex'),
      entityCount: design.inspection.entityCount,
      width: width + secondOffset.x,
      height: height + secondOffset.y,
      pitch,
      cells: ids.map((id, i) => ({
        id,
        ports: cell.ports.map((port) => normalizedPort(port, spec, offsets[i])),
      })),
    };
    await writeFile(join(destination, `${basename}.txt`), bytes);
    await writeFile(join(destination, `${basename}.json`), JSON.stringify(manifest, null, 2) + '\n');
    if (copies === 1 || ['G01-green', 'S01-iron'].includes(spec.file)) pages.push(design.document);
  }
}

const book = {
  blueprint_book: {
    item: 'blueprint-book',
    label: '紧凑生产单元 · 绿板与钢炉精炼',
    description: '单元独立接料、出料和供电。包含绿板和钢炉精炼单元，以及两种方向的双联示例。',
    active_index: 0,
    version: pages[0].blueprint.version,
    icons: [
      { index: 1, signal: { name: 'electronic-circuit' } },
      { index: 2, signal: { name: 'steel-furnace' } },
    ],
    blueprints: pages.map((document, index) => ({ index, ...document })),
  },
};
await writeFile(join(destination, 'processing-cells-book.txt'), encodeBlueprint(book) + '\n');
