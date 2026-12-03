import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint, encodeBlueprint } from '../../lib/index.mjs';

const north = 0;
const east = 4;
const south = 8;
const furnacesPerRow = 26;
const firstFurnaceX = 11;
const lastFurnaceX = firstFurnaceX + furnacesPerRow * 2 - 1;
const outputX = 65;
const dimensions = { width: outputX + 1, height: 15 };
const pitch = { x: dimensions.width + 3, y: dimensions.height + 2 };
const redBeltRate = 1800;
const coalRate = 64.8;
const coalSupplyRate = 120;

function smelter(doubleRaw) {
  const entities = [];
  const wires = [];
  const occupied = new Set();
  function place(name, x, y, width = 1, height = 1, settings = {}) {
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        const key = (x + dx) + ',' + (y + dy);
        if (occupied.has(key)) throw new Error('Entity overlap at ' + key);
        if (x + dx < 0 || x + dx >= dimensions.width || y + dy < -1 || y + dy > 13) {
          throw new Error('Entity exceeds bounds at ' + key);
        }
        occupied.add(key);
      }
    }
    const entity_number = entities.length + 1;
    entities.push({ entity_number, name, position: { x: x + width / 2, y: y + height / 2 + 1 }, ...settings });
    return entity_number;
  }
  const belt = (x, y, direction = east) => place('fast-transport-belt', x, y, 1, 1, { direction });
  const splitter = (x, y) => place('fast-splitter', x, y, 1, 2, { direction: east });
  const pole = (x, y) => place('medium-electric-pole', x, y);
  const wire = (a, b) => wires.push([a, 5, b, 5]);
  const arm = (x, y, direction, name = 'fast-inserter') => place(name, x, y, 1, 1, { direction });
  const tunnel = (x, firstY, lastY, direction) => {
    place('fast-underground-belt', x, firstY, 1, 1, { direction, type: 'input' });
    place('fast-underground-belt', x, lastY, 1, 1, { direction, type: 'output' });
  };
  const horizontal = (fromX, toX, y) => {
    for (let x = fromX; x <= toX; x++) belt(x, y);
  };

  // The upper and lower fuel belts cross the raw lanes through undergrounds.
  horizontal(0, 1, 6);
  splitter(2, 6);
  belt(3, 6, north);
  tunnel(3, 5, 0, north);
  belt(3, 7, south);
  tunnel(3, 8, 12, south);
  for (const [outsideY, coalY, turn] of [[-1, 0, south], [13, 12, north]]) {
    horizontal(3, 5, outsideY);
    belt(6, outsideY, turn);
    horizontal(6, lastFurnaceX, coalY);
  }

  // Iron and copper share one red inlet. Stone gets a dedicated red inlet per row.
  if (doubleRaw) {
    horizontal(0, lastFurnaceX, 1);
    horizontal(0, lastFurnaceX, 11);
  } else {
    horizontal(0, 7, 1);
    splitter(8, 1);
    horizontal(9, lastFurnaceX, 1);
    for (let y = 2; y < 11; y++) belt(9, y, south);
    horizontal(9, lastFurnaceX, 11);
  }

  horizontal(firstFurnaceX, outputX, 6);
  for (let x = firstFurnaceX; x <= lastFurnaceX; x += 2) {
    for (const [inputY, furnaceY, outputY, rawDirection, outputDirection] of [
      [2, 3, 5, north, north],
      [10, 8, 7, south, south],
    ]) {
      place('steel-furnace', x, furnaceY, 2, 2);
      arm(x, inputY, rawDirection);
      arm(x + 1, inputY, rawDirection, 'long-handed-inserter');
      arm(x, outputY, outputDirection);
    }
  }

  let top = pole(1, 5);
  let bottom = pole(1, 7);
  wire(top, bottom);
  const west = top;
  for (const x of [6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 65]) {
    const nextTop = pole(x, 5);
    const nextBottom = pole(x, 7);
    wire(top, nextTop);
    wire(bottom, nextBottom);
    wire(nextTop, nextBottom);
    top = nextTop;
    bottom = nextBottom;
  }

  return {
    source: { blueprint: { entities, wires } },
    relays: { west, east: top },
  };
}

const dir = process.argv[2] ?? fileURLToPath(new URL('../../out/red-belt-smelting/', import.meta.url));
await mkdir(dir, { recursive: true });
const modes = [
  {
    file: 'red-belt-smelting-metals',
    label: '红带纯精炼 · 铁板／铜板通用',
    icons: ['iron-plate', 'copper-plate'],
    description: '西侧上口满红带铁矿或铜矿，西侧中口供煤，东侧出一满红带对应金属板。同次运行只上同一种矿。',
    profiles: [['iron', 'iron-ore', 'iron-plate'], ['copper', 'copper-ore', 'copper-plate']],
    doubleRaw: false,
  },
  {
    file: 'red-belt-smelting-bricks',
    label: '红带纯精炼 · 石砖',
    icons: ['stone-brick'],
    description: '西侧上下两个原料口各接一条满红带石矿，西侧中口供煤，东侧出一满红带石砖。',
    profiles: [['brick', 'stone', 'stone-brick']],
    doubleRaw: true,
  },
];

function interfaces(raw, product, doubleRaw, offset) {
  const position = (x, y) => ({ x: x + 0.5 + offset.x, y: y + 1.5 + offset.y });
  const port = (name, role, item, x, y, itemsPerMinute) => ({
    name, role, item, position: position(x, y), direction: east, itemsPerMinute,
  });
  return [
    port('raw-top', 'input', raw, 0, 1, redBeltRate),
    ...(doubleRaw ? [port('raw-bottom', 'input', raw, 0, 11, redBeltRate)] : []),
    { ...port('coal', 'input', 'coal', 0, 6, coalRate), supplyPerMinute: coalSupplyRate },
    port('product', 'output', product, outputX, 6, redBeltRate),
    { role: 'power', position: position(1, 5) },
  ];
}

const variants = [
  { suffix: '', label: '', offsets: [{ x: 0, y: 0 }] },
  { suffix: '-wide', label: ' · 东西双联', offsets: [{ x: 0, y: 0 }, { x: pitch.x, y: 0 }] },
  { suffix: '-tall', label: ' · 南北双联', offsets: [{ x: 0, y: 0 }, { x: 0, y: pitch.y }] },
];
const pages = [];
for (const mode of modes) {
  const { source, relays } = smelter(mode.doubleRaw);
  for (const variant of variants) {
    const { offsets } = variant;
    const ids = offsets.map((_, index) => String.fromCharCode(65 + index));
    const label = mode.label + variant.label;
    const link = (from, to) => ({
      from: { block: 'A', entity: from, connector: 5 },
      to: { block: 'B', entity: to, connector: 5 },
    });
    const { blueprint, document, inspection } = designBlueprint({
      label,
      description: mode.description + '每份独立接原料、煤和出料。东西步距 69 格，南北步距 17 格。',
      icons: mode.icons.map((name, index) => ({ index: index + 1, signal: { name } })),
      ...(offsets.length === 1 ? { metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false } } : {}),
      blocks: ids.map((id, index) => ({ id, source, offset: offsets[index] })),
      links: variant.suffix === '-wide' ? [link(relays.east, relays.west)] : [],
    });
    const bytes = blueprint + '\n';
    const base = mode.file + variant.suffix;
    await writeFile(join(dir, base + '.txt'), bytes);
    const blueprintSha256 = createHash('sha256').update(bytes).digest('hex');
    for (const [profile, raw, product] of mode.profiles) {
      const offset = offsets.at(-1);
      const manifest = {
        label, blueprintSha256, entityCount: inspection.entityCount,
        width: dimensions.width + offset.x, height: dimensions.height + offset.y, pitch,
        cells: ids.map((id, index) => ({ id, ports: interfaces(raw, product, mode.doubleRaw, offsets[index]) })),
      };
      await writeFile(join(dir, base + '-' + profile + '.json'), JSON.stringify(manifest, null, 2) + '\n');
    }
    if (!variant.suffix) pages.push(document);
  }
}

const book = {
  blueprint_book: {
    item: 'blueprint-book',
    label: '红带纯精炼通用模块 · 铁板／铜板／石砖',
    description: '每单元输出 1800 件/分钟。金属板接一条原料红带，石砖接两条，煤从独立带口供应。',
    active_index: 0,
    version: pages[0].blueprint.version,
    icons: [{ index: 1, signal: { name: 'steel-furnace' } }],
    blueprints: pages.map((page, index) => ({ index, ...page })),
  },
};
await writeFile(join(dir, 'red-belt-smelting-book.txt'), encodeBlueprint(book) + '\n');
