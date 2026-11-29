import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { designBlueprint } from '../../../../lib/index.mjs';
import { createUraniumModule } from './design.mjs';

const output = resolve(process.argv[2] ?? 'out/robot-rail-start/uranium');
const specification = createUraniumModule();
await mkdir(output, { recursive: true });

function translated(point, dx, dy) {
  return { x: point.x + dx, y: point.y + dy };
}

for (const { suffix, label, direction } of [
  { suffix: '', label: 'U01 铀燃料棒与铀增殖' },
  { suffix: '-wide', label: 'U01 铀燃料棒 东西双单元', direction: 'horizontal' },
  { suffix: '-tall', label: 'U01 铀燃料棒 南北双单元', direction: 'vertical' },
]) {
  const shifts = [{ x: 0, y: 0 }];
  if (direction === 'horizontal') shifts.push({ x: specification.pitch.x, y: 0 });
  if (direction === 'vertical') shifts.push({ x: 0, y: specification.pitch.y });
  const cells = [];
  const entities = [];
  const wires = [];
  for (const { x, y } of shifts) {
    const numberOffset = entities.length;
    for (const entity of specification.entities) entities.push({ ...entity, entity_number: entity.entity_number + numberOffset,
      position: translated(entity.position, x, y) });
    for (const [a, ak, b, bk] of specification.wires) wires.push([a + numberOffset, ak, b + numberOffset, bk]);
    const { marks, ports, connectors } = specification;
    const anchors = Object.fromEntries(Object.entries(marks).map(([key, value]) => [key,
      Array.isArray(value) ? value.map((p) => translated(p, x, y)) : translated(value, x, y)]));
    cells.push({ position: { x, y }, anchors, ports: ports.map((port) => ({ ...port,
      position: translated(port.position, x, y), ...(port.entityNumber && { entityNumber: port.entityNumber + numberOffset }),
    })), connectors: Object.fromEntries(Object.entries(connectors).map(([key, p]) => [key,
      { position: translated(p.position, x, y), entityNumber: p.entityNumber + numberOffset }])) });
  }
  if (direction) {
    const [from, to] = direction === 'horizontal' ? ['east', 'west'] : ['south', 'north'];
    wires.push([cells[0].connectors[from].entityNumber, 5, cells[1].connectors[to].entityNumber, 5]);
  }
  const { blueprint } = designBlueprint({ label, icons: [{ signal: { type: 'item', name: 'uranium-fuel-cell' }, index: 1 }], entities, wires });
  const stem = `U01-uranium${suffix}`;
  const exchange = blueprint + '\n';
  const bounds = { ...specification.bounds, maxX: specification.bounds.maxX + shifts.at(-1).x, maxY: specification.bounds.maxY + shifts.at(-1).y };
  const digest = createHash('sha256').update(exchange).digest('hex');
  await writeFile(join(output, `${stem}.txt`), exchange);
  await writeFile(join(output, `${stem}.json`), JSON.stringify({ label, blueprintSha256: digest, cells, bounds,
    entities: entities.length, wires: wires.length, pitch: specification.pitch, ratings: specification.ratings }, null, 2) + '\n');
  console.log(`${stem}: ${entities.length} entities, ${wires.length} wires, ${bounds.maxX - bounds.minX}×${bounds.maxY - bounds.minY}, ${digest}`);
}
