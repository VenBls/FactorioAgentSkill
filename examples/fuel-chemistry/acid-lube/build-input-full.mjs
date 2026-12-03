import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeBlueprint, designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, south, west } from '../../robot-rail-start/industries/builder.mjs';

const count = 5;
const crude = 'crude-oil';
const water = 'water';
const acid = 'sulfuric-acid';
const lube = 'lubricant';
const fuel = 'solid-fuel';
const iron = 'iron-plate';
const sourceRoot = fileURLToPath(new URL('../../../out/fuel-chemistry/acid-lube/', import.meta.url));
const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/fuel-chemistry/input-full/acid-lube/', import.meta.url));
const { entries: sources } = JSON.parse(await readFile(join(sourceRoot, 'interfaces.json'), 'utf8'));

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const rotateDirection = (direction) => (direction + 4) % 16;
const tile = ({ position: { x, y } }) => ({ x: x - 0.5, y: y - 0.5 });

async function rotatedPod(name) {
  const entry = sources.find((source) => source.name === name);
  if (!entry || entry.bounds.minX !== 0 || entry.bounds.minY !== 0) throw new Error('Missing normalized single cell ' + name);
  const bytes = await readFile(join(sourceRoot, entry.file));
  if (sha(bytes) !== entry.sha256) throw new Error('Rebuild source and manifest together for ' + name);
  const { blueprint } = decodeBlueprint(bytes);
  const rotatePosition = ({ x, y }) => ({ x: entry.bounds.maxY - y, y: x });
  const machines = new Set(['oil-refinery', 'chemical-plant']);
  return {
    width: entry.bounds.maxY,
    height: entry.bounds.maxX,
    entities: blueprint.entities.map((entity) => ({
      ...entity, position: rotatePosition(entity.position),
      ...(entity.direction != null || machines.has(entity.name) ? { direction: rotateDirection(entity.direction ?? 0) } : {}),
    })),
    wires: blueprint.wires,
    ports: entry.ports.map((port) => ({
      ...port, position: rotatePosition(port.position),
      ...(port.direction != null ? { direction: rotateDirection(port.direction) } : {}),
    })),
  };
}

function find(copy, name) {
  const port = copy.ports.find((candidate) => candidate.key === name);
  if (!port) throw new Error('Missing cell port ' + name);
  return port;
}

function ratedPort(builder, role, medium, item, x, y, direction, rate, offered) {
  builder.port(role, medium, item, x, y, direction, rate);
  if (offered != null) builder.ports.at(-1).supplyPerMinute = offered;
}

function pipeAcross(builder, first, last, y) {
  builder.tile('pipe-to-ground', first, y, { direction: west });
  builder.tile('pipe-to-ground', last, y, { direction: east });
}

function powerHeader(builder, cells, y, blocked) {
  let x = 0;
  let current = builder.pole(x, y);
  builder.power(current);
  for (const cell of cells) {
    const outlet = find(cell, 'power');
    const { x: target } = tile(outlet);
    while (x < target) {
      let nextX = Math.min(x + 8, target);
      while (blocked.has(nextX)) nextX--;
      if (nextX <= x || blocked.has(target)) throw new Error('Power header is blocked at ' + target);
      const pole = builder.pole(nextX, y);
      builder.wire(current, pole);
      x = nextX;
      current = pole;
    }
    builder.wire(current, builder.entities[outlet.entityNumber - 1]);
  }
}

function makeAcid(pod) {
  const builder = new Builder();
  const offsetY = 10;
  const mainY = 3;
  const cells = Array.from({ length: count }, (_, i) => builder.append(pod, 3 + i * (pod.width + 2), offsetY));
  const ironColumns = cells.map((cell) => tile(find(cell, iron)).x);
  const blocked = new Set(ironColumns);

  // Each upstream takeoff backs up to the rate its own sulfuric-acid bank uses.
  builder.belts(0, 0, 0, mainY - 1, south);
  builder.belt(0, mainY, east);
  let next = 1;
  for (const [index, x] of ironColumns.entries()) {
    if (index === count - 1) {
      builder.belts(next, mainY, x, mainY, east, south);
    } else {
      builder.belts(next, mainY, x - 2, mainY, east);
      builder.add('fast-splitter', x - 0.5, mainY + 1, { direction: east }, 1, 2);
    }
    builder.belts(x, mainY + 1, x, offsetY - 1, south);
    next = x;
  }
  ratedPort(builder, 'input', 'belt', iron, 0, 0, south, 1800, 1800);

  for (const cell of cells) {
    for (const [item, rate, supply] of [[crude, 60000, 63000], [water, 63000, 64800]]) {
      const { x } = tile(find(cell, item));
      blocked.add(x);
      builder.pipes(x, 0, x, mainY - 2);
      builder.pipeTunnel(x, mainY - 1, mainY + 1);
      builder.pipes(x, mainY + 2, x, offsetY - 1);
      ratedPort(builder, 'input', 'pipe', item, x, 0, south, rate, supply);
    }
  }
  powerHeader(builder, cells, 7, blocked);

  const rail = offsetY + pod.height + 1;
  for (const group of [cells.slice(0, 3), cells.slice(3)]) {
    const pipes = group.map((cell) => tile(find(cell, acid)));
    for (const { x, y } of pipes) builder.pipes(x, y + 1, x, rail - 1);
    const first = pipes[0].x;
    const last = pipes.at(-1).x;
    builder.pipes(first, rail, last, rail);
    builder.pipes(last, rail + 1, last, rail + 2);
    ratedPort(builder, 'output', 'pipe', acid, last, rail + 2, south, 18000 * group.length);
  }
  return builder.finish({ pods: count, ironPerMinute: 1800, acidPerMinute: 90000 });
}

function makeLubricant(pod) {
  const builder = new Builder();
  const offsetY = 6;
  const cells = Array.from({ length: count }, (_, i) => builder.append(pod, 4 + i * (pod.width + 4), offsetY));
  const crudeColumns = cells.map((cell) => tile(find(cell, crude)).x);
  const waterColumns = cells.map((cell) => tile(find(cell, water)).x);
  builder.pipe(0, 0);
  pipeAcross(builder, 1, 3, 0);
  builder.pipes(4, 0, crudeColumns.at(-1), 0);
  builder.pipes(2, 0, 2, 1);
  builder.pipes(2, 2, waterColumns.at(-1), 2);
  for (const x of crudeColumns) {
    builder.pipeTunnel(x, 1, 3);
    builder.pipes(x, 4, x, offsetY - 1);
  }
  for (const x of waterColumns) builder.pipes(x, 3, x, offsetY - 1);
  powerHeader(builder, cells, 4, new Set([...crudeColumns, ...waterColumns]));
  ratedPort(builder, 'input', 'pipe', crude, 0, 0, south, 72000, 72000);
  ratedPort(builder, 'input', 'pipe', water, 2, 0, south, 36000, 36600);

  const rail = offsetY + pod.height + 3;
  const outlets = cells.map((cell) => tile(find(cell, lube)));
  const outputX = outlets.at(-1).x;
  for (const { x, y } of outlets) builder.pipes(x, y + 1, x, rail - 1);
  builder.pipes(outlets[0].x, rail, outputX, rail);
  builder.pipes(outputX, rail + 1, outputX, rail + 2);
  ratedPort(builder, 'output', 'pipe', lube, outputX, rail + 2, south, 18000);
  for (const cell of cells) {
    const { x, y } = tile(find(cell, fuel));
    builder.belts(x, y + 1, x, rail - 2, south);
    builder.beltTunnel(x, rail - 1, rail + 1);
    builder.belt(x, rail + 2, south);
    ratedPort(builder, 'output', 'belt', fuel, x, rail + 2, south, 1044);
  }
  return builder.finish({ pods: count, crudePerMinute: 72000, lubricantPerMinute: 18000, solidFuelPerMinute: 5220 });
}

const options = [
  ['acid', acid, '满红带铁板硫酸工场',
    '北侧接一条满红带铁板、五路原油、五路水和电。南侧两管输出硫酸。自由放置，可横向复制。', makeAcid],
  ['lubricant', lube, '满流量原油润滑油工场 · 联产固体燃料',
    '北侧接一管 1200 原油/秒、一管水和电。南侧接润滑油和五条固体燃料带。保持两个产品同时可取货。', makeLubricant],
];
await mkdir(destination, { recursive: true });
const entries = [];
for (const [key, icon, label, description, make] of options) {
  const { entities, wires, bounds, ports, ratings } = make(await rotatedPod(key));
  const copySpacing = { x: bounds.maxX + 4, y: bounds.maxY + 5 };
  for (const [suffix, positions] of [['', [0]], ['-east-west', [0, copySpacing.x]]]) {
    const result = designBlueprint({
      label: label + (suffix ? ' · 东西双联' : ''), description,
      icons: [{ index: 1, signal: { type: 'fluid', name: icon } }],
      blocks: positions.map((x, index) => ({ id: String.fromCharCode(65 + index),
        source: { blueprint: { entities, wires } }, offset: { x, y: 0 } })),
    });
    const file = key + suffix + '.txt';
    const bytes = result.blueprint + '\n';
    await writeFile(join(destination, file), bytes);
    entries.push({
      name: key + suffix, label, file, copySpacing, ratings, extendBeltPorts: true,
      entities: result.inspection.entityCount, sha256: sha(bytes),
      bounds: { ...bounds, maxX: bounds.maxX + positions.at(-1) },
      ports: positions.flatMap((x) => ports.map((port) => ({
        ...port, position: { x: x + port.position.x, y: port.position.y },
      }))),
    });
  }
  console.log(label, bounds.maxX + ' × ' + bounds.maxY);
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
