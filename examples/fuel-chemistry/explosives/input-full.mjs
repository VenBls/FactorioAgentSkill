import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, south, west } from '../../robot-rail-start/industries/builder.mjs';
import { makeWorkshop } from './build.mjs';

const label = '炸药工场 · 满红带煤进、双红带出';
const description = '北侧接一条满煤红带、一根原油管和两根水管，南侧出两条满红带炸药。两个中型电杆均从北侧接电。重油和轻油全裂解，硫磺在厂内制作。沿东西方向复制。';
const builder = new Builder();
const half = makeWorkshop();
const width = half.bounds.maxX - half.bounds.minX;
const height = half.bounds.maxY - half.bounds.minY;
const left = 4;
const right = left + width + 5;
const top = 8;
const outletY = top + height - 1;
const halves = [left, right].map((x) => builder.append(half, x, top));
const cellPorts = halves.map(({ ports }) => Object.fromEntries(ports.map((port) => [port.key, port])));
const tile = (port) => ({ x: port.position.x - 0.5, y: port.position.y - 0.5 });

for (const ports of cellPorts) {
  const oldPower = builder.entities[ports.power.entityNumber - 1];
  const { x: powerX } = tile(ports.power);
  const power = builder.pole(powerX, 0);
  const relay = builder.pole(powerX, 5);
  builder.wire(power, relay);
  builder.wire(relay, oldPower);
  builder.power(power);

  const { x: waterX } = tile(ports.water);
  builder.pipe(waterX, 0);
  builder.pipeTunnel(waterX, 1, top - 1);
  builder.port('input', 'pipe', 'water', waterX, 0, south, ports.water.rate);
  builder.ports.at(-1).supplyPerMinute = ports.water.supplyPerMinute;

  const output = tile(ports.explosives);
  builder.belts(output.x + 1, output.y, output.x + 1, outletY, south);
  builder.port('output', 'belt', 'explosives', output.x + 1, outletY, south, ports.explosives.rate);
}

// The exterior belt remains one full red lane pair. A single splitter sends
// half its flow to each previously measured workshop.
const coalA = tile(cellPorts[0].coal);
const coalB = tile(cellPorts[1].coal);
const feedA = coalA.x - 2;
const feedB = coalB.x - 2;
builder.belts(feedA, 0, feedA, 2, south, east);
builder.add('fast-splitter', feedA + 1.5, 3, { direction: east }, 1, 2);
builder.belts(feedA + 2, 2, feedB, 2, east, south);
builder.belt(feedA + 2, 3, south);
builder.belts(feedA + 2, 4, feedA, 4, west, south);
for (const [x, start, port] of [[feedA, 5, coalA], [feedB, 3, coalB]]) {
  builder.belts(x, start, x, port.y, south, east);
  builder.belt(x + 1, port.y, east);
}
builder.port('input', 'belt', 'coal', feedA, 0, south, 2 * half.ratings.coal);
builder.ports.at(-1).supplyPerMinute = 2 * half.ratings.coal;

// The crude manifold crosses the coal branch and both independent water
// feeds underground, leaving a single fill point on the north edge.
const crudeA = tile(cellPorts[0]['crude-oil']);
const crudeB = tile(cellPorts[1]['crude-oil']);
builder.pipe(crudeA.x, 0);
builder.pipeTunnel(crudeA.x, 1, 5);
builder.pipes(crudeA.x, 6, feedB - 2, 6);
builder.tile('pipe-to-ground', feedB - 1, 6, { direction: west });
builder.tile('pipe-to-ground', feedB + 1, 6, { direction: east });
builder.pipe(crudeB.x, 6);
builder.pipe(crudeA.x, 7);
builder.pipe(crudeB.x, 7);
builder.port('input', 'pipe', 'crude-oil', crudeA.x, 0, south, 2 * half.ratings['crude-oil']);
builder.ports.at(-1).supplyPerMinute = 2 * cellPorts[0]['crude-oil'].supplyPerMinute;

const ratings = Object.fromEntries(Object.entries(half.ratings).map(([key, rate]) => [key, 2 * rate]));
const { entities, wires, ports, bounds } = builder.finish(ratings);
const source = { blueprint: { entities, wires } };
const fullWidth = bounds.maxX - bounds.minX;
const fullHeight = bounds.maxY - bounds.minY;
const copySpacing = { x: fullWidth + 5, y: 0 };
const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/fuel-chemistry/input-full/explosives/', import.meta.url));
await mkdir(destination, { recursive: true });
const entries = [];
for (const copies of [1, 2]) {
  const name = copies === 1 ? 'explosives' : 'explosives-east-west';
  const title = label + (copies === 1 ? '' : ' · 东西双联');
  const offsets = Array.from({ length: copies }, (_, i) => ({ x: i * copySpacing.x - bounds.minX, y: -bounds.minY }));
  const design = designBlueprint({
    label: title,
    description,
    icons: [{ index: 1, signal: { name: 'explosives' } }],
    blocks: offsets.map((offset, i) => ({ id: String.fromCharCode(65 + i), source, offset })),
  });
  const bytes = design.blueprint + '\n';
  const file = name + '.txt';
  await writeFile(join(destination, file), bytes);
  entries.push({
    name, label: title, file, sha256: createHash('sha256').update(bytes).digest('hex'),
    entities: design.inspection.entityCount,
    bounds: { minX: 0, minY: 0, maxX: fullWidth + (copies - 1) * copySpacing.x, maxY: fullHeight },
    copySpacing, ratings, extendBeltPorts: true,
    ports: offsets.flatMap(({ x, y }, i) => ports.map((port) => ({
      ...port,
      position: { x: x + port.position.x, y: y + port.position.y },
      ...(port.entityNumber && { entityNumber: port.entityNumber + i * entities.length }),
    }))),
  });
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
console.log(label, fullWidth + ' × ' + fullHeight, entities.length + ' entities');
