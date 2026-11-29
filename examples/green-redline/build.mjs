import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint, encodeBlueprint } from '../../lib/index.mjs';

const north = 0, east = 4, south = 8, west = 12;
const pitch = { x: 50, y: 28 };
const width = 46;
const height = 28;
const copperRate = 1800, ironRate = 1200;

function createCell() {
  const entities = [];
  const wires = [];
  const occupied = new Set();
  function add(name, x, y, fields = {}, footprint = [[x, y]]) {
    for (const [xx, yy] of footprint) {
      const tile = xx + ',' + yy;
      if (occupied.has(tile)) throw new Error(`${name} overlaps another entity at ${tile}`);
      occupied.add(tile);
    }
    const entity = { entity_number: entities.length + 1, name, position: { x: x + 0.5, y: y + 0.5 }, ...fields };
    entities.push(entity);
    return entity;
  }
  const belt = (x, y, direction) => add('fast-transport-belt', x, y, { direction });
  const tunnel = (x, y, type) => add('fast-underground-belt', x, y, { direction: east, type });
  const split = (x) => add('fast-splitter', x, 12.5, { direction: east }, [[x, 12], [x, 13]]);
  const arm = (x, y, direction) => add('fast-inserter', x, y, { direction });
  const pole = (x, y) => add('medium-electric-pole', x, y);
  const wire = (a, b) => wires.push([a.entity_number, 5, b.entity_number, 5]);
  const across = (left, right, y, direction) => {
    for (let x = left; x <= right; x++) belt(x, y, direction);
  };
  const down = (top, bottom, x, direction) => {
    for (let y = top; y <= bottom; y++) belt(x, y, direction);
  };

  // Split each material before joining a copper lane and an iron lane in each bank.
  belt(0, 12, east);
  split(1);
  down(1, 12, 2, north);
  down(13, 26, 2, south);
  across(2, 5, 0, east);
  across(2, 5, 27, east);
  belt(6, 0, south);
  belt(6, 27, north);

  belt(0, 14, east);
  tunnel(1, 14, 'input');
  tunnel(3, 14, 'output');
  belt(4, 14, north);
  belt(4, 13, east);
  split(5);
  down(2, 12, 6, north);
  down(13, 25, 6, south);

  across(6, 41, 1, east);
  down(1, 12, 42, south);
  across(8, 42, 13, west);
  across(6, 41, 26, east);
  down(15, 26, 42, north);
  across(8, 42, 14, west);

  for (const y of [7, 20]) {
    across(12, 40, y, east);
    tunnel(41, y, 'input');
    tunnel(43, y, 'output');
  }
  down(7, 12, 44, south);
  down(14, 20, 44, north);
  across(44, 45, 13, east);

  // Four alternating rows. Cable crosses the one-tile gaps by direct insertion.
  const powerRows = [];
  for (const [y, inputSide] of [[4, -1], [10, 1], [17, -1], [23, 1]]) {
    const powerRow = [];
    const input = inputSide === -1 ? north : south;
    for (let slot = 0; slot < 9; slot++) {
      const x = 8 + slot * 4;
      const cable = slot % 2 === 0;
      const footprint = [];
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) footprint.push([x + dx, y + dy]);
      add('assembling-machine-2', x, y, { recipe: cable ? 'copper-cable' : 'electronic-circuit' }, footprint);
      arm(x, y + inputSide * 2, input);
      if (!cable) arm(x, y - inputSide * 2, input);
      if (slot < 8) {
        for (const delta of [-1, 1]) arm(x + 2, y + delta, cable ? west : east);
        const next = pole(x + 2, y);
        if (powerRow.length) wire(powerRow.at(-1), next);
        powerRow.push(next);
      }
    }
    if (powerRows.length) wire(powerRows.at(-1)[0], powerRow[0]);
    powerRows.push(powerRow);
  }
  const westPower = pole(3, 6);
  const eastPower = pole(44, 6);
  wire(westPower, powerRows[0][0]);
  wire(powerRows[0].at(-1), eastPower);

  return {
    entities,
    wires,
    powerRows,
    westPower,
    eastPower,
    ports: [
      { role: 'input', item: 'copper-plate', position: { x: 0.5, y: 12.5 }, direction: east, itemsPerMinute: copperRate },
      { role: 'input', item: 'iron-plate', position: { x: 0.5, y: 14.5 }, direction: east, itemsPerMinute: ironRate },
      { role: 'output', item: 'electronic-circuit', position: { x: 45.5, y: 13.5 }, direction: east, itemsPerMinute: ironRate },
      { role: 'power', position: westPower.position },
    ],
  };
}

const destination = process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url));
const cell = createCell();
const source = { blueprint: { entities: cell.entities, wires: cell.wires } };
const description = '左侧上铜板、下铁板，右侧出绿板。每分钟铜板 1800、铁板 1200，产出绿板 1200。每份独立接料，东西间隔 50 格、南北间隔 28 格。';
const pages = [];
await mkdir(destination, { recursive: true });

for (const [key, suffix, offset] of [
  ['G02-green', '', null],
  ['G02-green-wide', ' · 东西双联', { x: pitch.x, y: 0 }],
  ['G02-green-tall', ' · 南北双联', { x: 0, y: pitch.y }],
]) {
  const ids = offset ? ['A', 'B'] : ['A'];
  const offsets = [{ x: 0, y: 0 }, offset];
  const label = 'G02 紧凑绿板 · 吃满铜板红带' + suffix;
  const links = [];
  if (offset) {
    const a = offset.x ? cell.eastPower : cell.powerRows.at(-1)[0];
    const b = offset.x ? cell.westPower : cell.powerRows[0][0];
    const length = Math.hypot(b.position.x + offset.x - a.position.x, b.position.y + offset.y - a.position.y);
    if (length > 9) throw new Error('Neighboring power poles cannot reach');
    links.push({
      from: { block: 'A', entity: a.entity_number, connector: 5 },
      to: { block: 'B', entity: b.entity_number, connector: 5 },
    });
  }
  const design = designBlueprint({
    label,
    description,
    icons: [{ index: 1, signal: { name: 'electronic-circuit' } }],
    ...(!offset ? { metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false } } : {}),
    blocks: ids.map((id, index) => ({ id, source, offset: offsets[index] })),
    links,
  });
  const exchange = design.blueprint + '\n';
  const manifest = {
    label,
    blueprintSha256: createHash('sha256').update(exchange).digest('hex'),
    entityCount: design.inspection.entityCount,
    width: width + (offset?.x ?? 0),
    height: height + (offset?.y ?? 0),
    pitch,
    cells: ids.map((id, index) => ({
      id,
      ports: cell.ports.map(({ position, ...port }) => ({
        ...port, position: { x: position.x + offsets[index].x, y: position.y + offsets[index].y },
      })),
    })),
  };
  await writeFile(join(destination, key + '.txt'), exchange);
  await writeFile(join(destination, key + '.json'), JSON.stringify(manifest, null, 2) + '\n');
  pages.push(design.document);
  console.log(key + ' ' + manifest.width + 'x' + manifest.height + ' ' + manifest.blueprintSha256);
}

await writeFile(join(destination, 'G02-book.txt'), encodeBlueprint({
  blueprint_book: {
    item: 'blueprint-book',
    label: 'G02 紧凑绿板生产单元',
    active_index: 0,
    version: pages[0].blueprint.version,
    icons: [{ index: 1, signal: { name: 'electronic-circuit' } }],
    blueprints: pages.map((document, index) => ({ index, ...document })),
  },
}) + '\n');
