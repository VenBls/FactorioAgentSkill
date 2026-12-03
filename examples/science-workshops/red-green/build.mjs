import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';

const red = 'automation-science-pack';
const green = 'logistic-science-pack';
const iron = 'iron-plate';
const copper = 'copper-plate';
const count = 6;

function assembler(builder, x, y, recipe) {
  builder.add('assembling-machine-2', x + 0.5, y + 0.5, { recipe }, 3, 3);
}

function fastArm(builder, x, y, direction) {
  builder.tile('fast-inserter', x, y, { direction });
}

function longArm(builder, x, y, direction) {
  builder.tile('long-handed-inserter', x, y, { direction });
}

function linkPoles(builder, poles) {
  for (let i = 1; i < poles.length; i++) builder.wire(poles[i - 1], poles[i]);
}

function redBank() {
  const builder = new Builder();
  const power = builder.pole(0, 8);
  builder.power(power);
  const gearPoles = [power, builder.pole(7, 3), builder.pole(12, 3)];
  linkPoles(builder, gearPoles);

  for (const x of [5, 10]) {
    assembler(builder, x, 3, 'iron-gear-wheel');
    for (const armX of [x, x + 1]) {
      fastArm(builder, armX, 1, north);
      fastArm(builder, armX, 5, north);
    }
  }
  builder.belts(0, 0, 11, 0, east);

  const first = 16;
  const last = first + 17 * 4;
  const final = last + 2;
  builder.belts(5, 6, last, 6, east);
  builder.belts(0, 13, last + 1, 13, east);
  builder.belts(first, 12, final, 12, east);
  const sciencePoles = [gearPoles.at(-1)];
  for (let x = first; x <= last; x += 4) {
    assembler(builder, x, 9, red);
    fastArm(builder, x, 7, north);
    fastArm(builder, x, 11, north);
    longArm(builder, x + 1, 11, south);
    sciencePoles.push(builder.pole(x - 2, 9));
  }
  linkPoles(builder, sciencePoles);
  builder.port('input', 'belt', iron, 0, 0, east, 300);
  builder.port('input', 'belt', copper, 0, 13, east, 150);
  builder.port('output', 'belt', red, final, 12, east, 150);
  return builder.finish({ gearAssemblers: 2, scienceAssemblers: 18 });
}

function greenBank() {
  const builder = new Builder();
  const power = builder.pole(1, 6);
  builder.power(power);
  const gearPower = builder.pole(8, 4);
  const ironFeedPower = builder.pole(11, 8);
  const lowerGearPower = builder.pole(16, 5);
  const lowerOutputPower = builder.pole(15, 12);
  linkPoles(builder, [power, gearPower, ironFeedPower, lowerGearPower]);
  linkPoles(builder, [power, builder.pole(2, 8), builder.pole(7, 12), builder.pole(11, 12), lowerOutputPower]);
  builder.wire(ironFeedPower, lowerOutputPower);

  assembler(builder, 6, 4, 'iron-gear-wheel');
  assembler(builder, 14, 4, 'transport-belt');
  assembler(builder, 6, 10, 'copper-cable');
  assembler(builder, 10, 10, 'electronic-circuit');
  assembler(builder, 14, 10, 'inserter');

  builder.belts(0, 1, 1, 1, east);
  builder.add('fast-splitter', 2.5, 2, { direction: east }, 1, 2);
  builder.belts(3, 1, 7, 1, east);
  builder.belt(3, 2, east);
  builder.belts(4, 2, 4, 6, south);
  // Use the north lane for plate and the south lane for gears.
  builder.belts(3, 7, 15, 7, east);
  for (const x of [6, 7]) {
    fastArm(builder, x, 2, north);
    fastArm(builder, x, 6, north);
  }
  for (const x of [14, 15]) fastArm(builder, x, 6, south);
  fastArm(builder, 10, 8, north);
  for (const x of [14, 15]) fastArm(builder, x, 8, north);

  builder.belts(0, 10, 3, 10, east);
  fastArm(builder, 4, 10, west);
  for (const y of [9, 10]) fastArm(builder, 8, y, west);
  fastArm(builder, 12, 10, west);

  fastArm(builder, 16, 4, west);
  builder.belts(17, 4, 17, 6, south);
  builder.beltTunnel(17, 7, 12);
  builder.belts(17, 13, 17, 14, south);

  fastArm(builder, 16, 10, west);
  builder.belts(17, 10, 19, 10, east, north);
  builder.belt(19, 9, north);

  const first = 23;
  const last = first + 7 * 4;
  const final = last + 2;
  builder.belts(19, 8, last, 8, east);
  builder.belts(17, 15, last + 1, 15, east);
  builder.belts(first, 14, final, 14, east);
  const sciencePoles = [lowerOutputPower];
  for (let x = first; x <= last; x += 4) {
    assembler(builder, x, 11, green);
    fastArm(builder, x, 9, north);
    fastArm(builder, x, 13, north);
    longArm(builder, x + 1, 13, south);
    sciencePoles.push(builder.pole(x - 2, 11));
  }
  linkPoles(builder, sciencePoles);
  builder.port('input', 'belt', iron, 0, 1, east, 300);
  builder.port('input', 'belt', copper, 0, 10, east, 300 / 5.5 * 1.5);
  builder.port('output', 'belt', green, final, 14, east, 300 / 5.5);
  return builder.finish({ subassemblies: 5, scienceAssemblers: 8 });
}

function workshop(bank) {
  const builder = new Builder();
  const offsetX = 13;
  const pitchY = bank.bounds.maxY + 4;
  const branches = [new Set(), new Set()];
  const outputs = [];
  let previousPower;
  for (let i = 0; i < count; i++) {
    const copy = builder.append(bank, offsetX, 4 + i * pitchY);
    const inputs = copy.ports.filter(({ role }) => role === 'input');
    inputs.forEach(({ position }, index) => {
      const y = position.y - 0.5;
      const x = index === 0 ? 2 : 7;
      builder.add('fast-splitter', x + 1, y - 0.5, { direction: south }, 2, 1);
      branches[index].add(y - 1);
      if (index === 0) {
        builder.belts(x + 1, y, 5, y, east);
        builder.beltTunnelEast(6, 9, y);
        builder.belts(10, y, offsetX - 1, y, east);
      } else {
        builder.belts(x + 1, y, offsetX - 1, y, east);
      }
    });
    const powerPort = copy.ports.find(({ role }) => role === 'power');
    const y = powerPort.position.y - 0.5;
    const main = builder.pole(0, y);
    const relay = builder.pole(5, y);
    linkPoles(builder, [main, relay, builder.entities[powerPort.entityNumber - 1]]);
    if (previousPower) {
      for (let row = previousPower.position.y - 0.5 + 8; row < y; row += 8) {
        const pole = builder.pole(0, row);
        builder.wire(previousPower, pole);
        previousPower = pole;
      }
      builder.wire(previousPower, main);
    } else {
      builder.power(main);
    }
    previousPower = main;
    outputs.push(copy.ports.find(({ role }) => role === 'output'));
  }

  const inputPorts = bank.ports.filter(({ role }) => role === 'input');
  branches.forEach((rows, i) => {
    const x = i === 0 ? 2 : 7;
    for (let y = 0; y < Math.max(...rows); y++) if (!rows.has(y)) builder.belt(x, y, south);
    builder.port('input', 'belt', inputPorts[i].item, x, 0, south, inputPorts[i].rate * count);
  });

  const leftCollector = offsetX + bank.bounds.maxX + 4;
  const rightCollector = leftCollector + 4;
  const finalX = leftCollector + 2;
  const mergeY = outputs.at(-1).position.y + 3.5;
  const finalY = mergeY + 2;
  for (const [index, { position }] of outputs.entries()) {
    const x = position.x + 0.5;
    const y = position.y - 0.5;
    if (index < count / 2) {
      builder.belts(x, y, leftCollector - 1, y, east);
    } else {
      builder.belts(x, y, leftCollector - 3, y, east);
      builder.beltTunnelEast(leftCollector - 2, leftCollector + 2, y);
      builder.belt(rightCollector - 1, y, east);
    }
  }
  builder.belts(leftCollector, outputs[0].position.y - 1.5, leftCollector, mergeY - 1, south);
  builder.belts(rightCollector, outputs[count / 2].position.y - 1.5, rightCollector, mergeY - 1, south);
  builder.belts(leftCollector, mergeY, finalX - 1, mergeY, east);
  builder.belts(rightCollector, mergeY, finalX + 1, mergeY, west);
  builder.belts(finalX, mergeY, finalX, finalY, south);
  builder.port('output', 'belt', outputs[0].item, finalX, finalY, south, outputs[0].rate * count);
  return builder.finish({ copies: count, ...bank.ratings });
}

const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops/red-green/', import.meta.url));
await mkdir(destination, { recursive: true });

for (const [color, label, bank] of [
  ['red', '红瓶工场 · 机自科技包', redBank()],
  ['green', '绿瓶工场 · 物流科技包', greenBank()],
]) {
  const layout = workshop(bank);
  const width = layout.bounds.maxX - layout.bounds.minX;
  const height = layout.bounds.maxY - layout.bounds.minY;
  const pitch = { x: width + 4, y: height + 5 };
  const product = layout.ports.find(({ role }) => role === 'output');
  const throughput = product.rate;
  const description = `北侧从西到东接铁板红带和铜板红带，西侧电杆接电，南侧成品口出料。组装机 II，原料充分时理论 ${throughput.toFixed(2)} 瓶/游戏分钟。东西／南北复制步距 ${pitch.x}／${pitch.y} 格。`;
  const result = designBlueprint({
    label, description, icons: [{ index: 1, signal: { name: product.item } }],
    metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false },
    blocks: [{ id: 'factory', source: { blueprint: { entities: layout.entities, wires: layout.wires } } }],
  });
  const data = result.blueprint + '\n';
  const ports = layout.ports.map(({ role, item, position, direction, rate }) => role === 'power'
    ? { role, position }
    : { role, item, position, direction, itemsPerMinute: rate, ...(role === 'input' && { supplyPerMinute: 1800 }) });
  const manifest = {
    label, width, height, pitch, throughput, entityCount: result.inspection.entityCount,
    ratings: layout.ratings, blueprintSha256: createHash('sha256').update(data).digest('hex'),
    cells: [{ id: 'A', ports }],
  };
  await writeFile(join(destination, color + '.txt'), data);
  await writeFile(join(destination, color + '.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(color, width, height, result.inspection.entityCount, throughput);
}
