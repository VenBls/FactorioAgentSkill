import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../../lib/index.mjs';
import { decodeBlueprint, encodeBlueprint } from '../../../../lib/blueprint.mjs';
import { createNuclearBlock } from './block.mjs';

const destination = process.argv[2] ?? fileURLToPath(new URL('../../../../out/robot-rail-start/commission-test/nuclear/', import.meta.url));
const block = createNuclearBlock();
const { entities, wires, ...data } = block;
const width = block.bounds.maxX - block.bounds.minX;
const height = block.bounds.maxY - block.bounds.minY;
if (block.pitch.x - width < 8 || block.pitch.y - height < 8) throw new Error('Replicas need eight clear perimeter tiles on either axis.');
const design = designBlueprint({
  label: '核电与乏燃料回收｜40 MW',
  description: '西侧接水和燃料棒，并取出乏燃料棒。每份独立供水，往东每 30 格、往南每 29 格复制。外部来电或手工添加第一棒启动。',
  entities, wires, icons: [{ index: 1, signal: { name: 'nuclear-reactor' } }],
});
const exchange = design.blueprint + '\n';
await mkdir(destination, { recursive: true });
await writeFile(join(destination, '40MW-nuclear.txt'), exchange);
await writeFile(join(destination, '40MW-nuclear.json'), JSON.stringify({ ...data, width, height, entityCount: entities.length,
  sha256: createHash('sha256').update(exchange).digest('hex') }, null, 2) + '\n');

const base = decodeBlueprint(design.blueprint);
const pages = [base];
function poleAt(x, y) {
  const pole = entities.find(({ name, position }) => name === 'medium-electric-pole' && position.x === x && position.y === y);
  if (!pole) throw new Error(`Missing connection pole at (${x}, ${y}).`);
  return pole;
}

for (const { stem, label, offset, outgoing, incoming, relay } of [
  { stem: 'nuclear-wide', label: '东西双联', offset: { x: block.pitch.x, y: 0 },
    outgoing: poleAt(16.5, 0.5), incoming: poleAt(0.5, 0.5), relay: { x: 23.5, y: 0.5 } },
  { stem: 'nuclear-tall', label: '南北双联', offset: { x: 0, y: block.pitch.y },
    outgoing: poleAt(4.5, 18.5), incoming: poleAt(0.5, 0.5), relay: { x: 1.5, y: 23.5 } },
]) {
  const translate = ({ x, y }) => ({ x: x + offset.x, y: y + offset.y });
  const length = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  if (length(outgoing.position, relay) > 9 || length(relay, translate(incoming.position)) > 9) {
    throw new Error(`Copper link exceeds the available reach for ${stem}.`);
  }
  const second = entities.map((row) => ({ ...row, entity_number: row.entity_number + entities.length, position: translate(row.position) }));
  const secondWires = wires.map(([a, ac, b, bc]) => [a + entities.length, ac, b + entities.length, bc]);
  const bridge = { name: 'medium-electric-pole', entity_number: entities.length * 2 + 1, position: relay };
  const design = designBlueprint({
    label: '核电与乏燃料回收｜80 MW · ' + label,
    description: '两份电站连入同一个电网。每份各接水和核燃料红带，并各留一路乏燃料出带。',
    icons: base.blueprint.icons,
    entities: [...entities, ...second, bridge],
    wires: [...wires, ...secondWires, [outgoing.entity_number, 5, bridge.entity_number, 5],
      [bridge.entity_number, 5, incoming.entity_number + entities.length, 5]],
  });
  const exchange = design.blueprint + '\n';
  const cells = [
    { offset: { x: 0, y: 0 }, ports: data.ports },
    { offset, ports: data.ports.map((port) => ({ ...port, position: translate(port.position),
      ...(port.role === 'power' && { entityNumber: port.entityNumber + entities.length }) })) },
  ];
  await writeFile(join(destination, `${stem}.txt`), exchange);
  const bounds = { ...data.bounds, maxX: data.bounds.maxX + offset.x, maxY: data.bounds.maxY + offset.y };
  await writeFile(join(destination, `${stem}.json`), JSON.stringify({ ...data, bounds, cells, sharedPower: true,
    copyCount: 2, width: width + offset.x, height: height + offset.y, entityCount: entities.length * 2 + 1,
    ratedPowerMW: data.ratings.maximumPowerMW * 2, sha256: createHash('sha256').update(exchange).digest('hex') }, null, 2) + '\n');
  pages.push(decodeBlueprint(design.blueprint));
}

const book = { blueprint_book: { item: 'blueprint-book', label: '核电与乏燃料回收 · 可双向扩建',
  description: '单座 40 MW，东西和南北双联各 80 MW。每份单独接水和燃料。', active_index: 0,
  icons: base.blueprint.icons, version: base.blueprint.version, blueprints: pages.map((page, index) => ({ index, ...page })) } };
await writeFile(join(destination, 'nuclear-book.txt'), encodeBlueprint(book) + '\n');
