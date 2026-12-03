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

function assembler(builder, x, y, recipe) {
  builder.add('assembling-machine-2', x + 0.5, y + 0.5, { recipe }, 3, 3);
}

function arm(builder, x, y, direction, long = false) {
  builder.tile(long ? 'long-handed-inserter' : 'fast-inserter', x, y, { direction });
}

function connect(builder, poles) {
  for (let i = 1; i < poles.length; i++) builder.wire(poles[i - 1], poles[i]);
}

function scienceRows(builder, first, count, recipe, upperPower, lowerPower) {
  const last = first + 4 * (count - 1);
  const upperPoles = [upperPower];
  const lowerPoles = [lowerPower];
  for (let x = first; x <= last; x += 4) {
    assembler(builder, x, 5, recipe);
    assembler(builder, x, 11, recipe);
    arm(builder, x, 3, south);
    arm(builder, x, 7, south);
    arm(builder, x, 9, north);
    arm(builder, x, 13, north);
    if (x !== first) {
      upperPoles.push(builder.pole(x - 2, 5));
      lowerPoles.push(builder.pole(x - 2, 11));
    }
  }
  connect(builder, upperPoles);
  connect(builder, lowerPoles);
  for (const y of [2, 14]) builder.belts(first, y, last + 2, y, east);
  return last;
}

function gearMachine(builder, x, y) {
  assembler(builder, x, y, 'iron-gear-wheel');
  for (const lane of [x, x + 1]) {
    arm(builder, lane, y - 2, north);
    arm(builder, lane, y + 2, north);
  }
}

function redBank() {
  const builder = new Builder();
  const power = builder.pole(0, 8);
  builder.power(power);
  const upper = builder.pole(15, 5);
  const lower = builder.pole(15, 11);
  connect(builder, [power, ...[3, 7, 11].map((x) => builder.pole(x, 5)), upper, lower]);
  const last = scienceRows(builder, 17, 13, red, upper, lower);

  for (const x of [5, 9, 13]) gearMachine(builder, x, 5);
  builder.belts(0, 2, 14, 2, east);
  builder.belts(0, 5, 2, 5, east, south);
  builder.belts(2, 6, 2, 7, south);
  // The copper side-load occupies the north lane. Gear inserters reach the far lane.
  builder.belts(1, 8, last, 8, east);
  builder.port('input', 'belt', iron, 0, 2, east, 450);
  builder.port('input', 'belt', copper, 0, 5, east, 225);
  for (const y of [2, 14]) builder.port('output', 'belt', red, last + 2, y, east, 112.5);
  return builder.finish({ banks: 4, ironPerPack: 2, copperPerPack: 1, scienceAssemblersPerBank: 26 });
}

function greenBank() {
  const builder = new Builder();
  const power = builder.pole(0, 8);
  builder.power(power);
  const upper = builder.pole(30, 5);
  const lower = builder.pole(30, 12);
  connect(builder, [power, builder.pole(7, 4), builder.pole(11, 4), builder.pole(17, 5), builder.pole(23, 5), upper]);
  connect(builder, [power, ...[4, 8, 12, 16, 20, 24, 28].map((x) => builder.pole(x, 12)), lower]);
  const last = scienceRows(builder, 32, 8, green, upper, lower);

  for (const x of [5, 9]) gearMachine(builder, x, 4);
  assembler(builder, 13, 4, 'transport-belt');
  builder.belts(0, 1, 1, 1, east);
  builder.add('fast-splitter', 2.5, 2, { direction: east }, 1, 2);
  builder.belts(3, 1, 10, 1, east);
  builder.belts(3, 2, 3, 6, south);
  builder.belts(2, 7, 27, 7, east);
  for (const x of [13, 14]) arm(builder, x, 6, south);
  arm(builder, 13, 2, south);

  for (const x of [6, 18]) {
    assembler(builder, x, 11, 'copper-cable');
    assembler(builder, x + 4, 11, 'electronic-circuit');
    assembler(builder, x + 8, 11, 'inserter');
    for (const lane of [x, x + 1]) {
      arm(builder, lane, 13, south);
      arm(builder, lane + 4, 9, north, true);
      arm(builder, lane + 8, 9, north, true);
    }
    for (const y of [10, 11]) arm(builder, x + 2, y, west);
    arm(builder, x + 6, 11, west);
    arm(builder, x + 7, 9, south);
  }
  builder.belts(0, 14, 19, 14, east);

  // Inserters land on the north lane. Belts cross the row to side-load from the south.
  builder.belts(13, 8, last, 8, east);
  builder.belts(13, 1, 28, 1, east, south);
  builder.belts(28, 2, 28, 4, south);
  builder.beltTunnel(28, 5, 10);
  builder.belts(28, 11, 30, 11, east, north);
  builder.belts(30, 10, 30, 9, north);
  builder.port('input', 'belt', iron, 0, 1, east, 600);
  builder.port('input', 'belt', copper, 0, 14, east, 600 / 5.5 * 1.5);
  for (const y of [2, 14]) builder.port('output', 'belt', green, last + 2, y, east, 300 / 5.5);
  return builder.finish({ banks: 3, ironPerPack: 5.5, copperPerPack: 1.5, scienceAssemblersPerBank: 16 });
}

function workshop(bank) {
  const builder = new Builder();
  const bankOffset = 13;
  const { banks } = bank.ratings;
  const pitchY = bank.bounds.maxY - bank.bounds.minY + 1;
  const splitterRows = [new Set(), new Set()];
  const outputs = [];
  let lastPole;
  for (let i = 0; i < banks; i++) {
    const copy = builder.append(bank, bankOffset, 3 + i * pitchY - bank.bounds.minY);
    copy.ports.filter(({ role }) => role === 'input').forEach(({ position }, index) => {
      const y = position.y - 0.5;
      const x = index === 0 ? 2 : 7;
      builder.add('fast-splitter', x + 1, y - 0.5, { direction: south }, 2, 1);
      splitterRows[index].add(y - 1);
      if (index === 0) {
        builder.belts(x + 1, y, 5, y, east);
        builder.beltTunnelEast(6, 9, y);
        builder.belts(10, y, bankOffset - 1, y, east);
      } else {
        builder.belts(x + 1, y, bankOffset - 1, y, east);
      }
    });
    const power = copy.ports.find(({ role }) => role === 'power');
    const y = power.position.y - 0.5;
    const main = builder.pole(0, y);
    const relay = builder.pole(5, y);
    connect(builder, [main, relay, builder.entities[power.entityNumber - 1]]);
    if (lastPole) {
      const between = builder.pole(0, (lastPole.position.y - 0.5) + Math.floor(pitchY / 2));
      connect(builder, [lastPole, between, main]);
    } else {
      builder.power(main);
    }
    lastPole = main;
    outputs.push(copy.ports.filter(({ role }) => role === 'output'));
  }
  const inputPorts = bank.ports.filter(({ role }) => role === 'input');
  for (const [i, x] of [2, 7].entries()) {
    const rows = splitterRows[i];
    for (let y = 0; y < Math.max(...rows); y++) if (!rows.has(y)) builder.belt(x, y, south);
    builder.port('input', 'belt', inputPorts[i].item, x, 0, south, inputPorts[i].rate * banks);
  }

  const left = bankOffset + bank.bounds.maxX + 2;
  const right = left + 4;
  const finalX = left + 2;
  const mergeY = outputs.at(-1)[1].position.y + 2.5;
  const lastY = mergeY + 1;
  for (const [above, below] of outputs) {
    const upperY = above.position.y - 0.5;
    const lowerY = below.position.y - 0.5;
    builder.belts(above.position.x + 0.5, upperY, left - 1, upperY, east);
    builder.beltTunnelEast(left - 2, left + 2, lowerY);
    builder.belt(right - 1, lowerY, east);
  }
  builder.belts(left, outputs[0][0].position.y - 1.5, left, mergeY - 1, south);
  builder.belts(right, outputs[0][1].position.y - 1.5, right, mergeY - 1, south);
  builder.belts(left, mergeY, finalX - 1, mergeY, east);
  builder.belts(right, mergeY, finalX + 1, mergeY, west);
  builder.belts(finalX, mergeY, finalX, lastY, south);
  builder.port('output', 'belt', outputs[0][0].item, finalX, lastY, south, outputs[0][0].rate * 2 * banks);
  return builder.finish(bank.ratings);
}

const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops-compact/red-green/', import.meta.url));
await mkdir(destination, { recursive: true });
for (const [color, label, bank] of [
  ['red', '紧凑红瓶工场 · 机自科技包', redBank()],
  ['green', '紧凑绿瓶工场 · 物流科技包', greenBank()],
]) {
  const layout = workshop(bank);
  const width = layout.bounds.maxX - layout.bounds.minX;
  const height = layout.bounds.maxY - layout.bounds.minY;
  const pitch = { x: width + 4, y: height + 5 };
  const product = layout.ports.find(({ role }) => role === 'output');
  const description = `北侧从西到东接铁板和铜板的红带，南侧收瓶，西侧接电。普通组装机 II，额定 ${product.rate.toFixed(2)} 瓶/游戏分钟，东西／南北步距 ${pitch.x}／${pitch.y} 格。`;
  const design = designBlueprint({
    label, description, icons: [{ index: 1, signal: { name: product.item } }],
    metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false },
    blocks: [{ id: 'factory', source: { blueprint: { entities: layout.entities, wires: layout.wires } } }],
  });
  const data = design.blueprint + '\n';
  const ports = layout.ports.map(({ role, item, position, direction, rate }) => role === 'power'
    ? { role, position }
    : { role, item, position, direction, itemsPerMinute: rate, ...(role === 'input' && { supplyPerMinute: 1800 }) });
  const manifest = { label, width, height, pitch, throughput: product.rate, ratings: layout.ratings,
    entityCount: design.inspection.entityCount, blueprintSha256: createHash('sha256').update(data).digest('hex'),
    cells: [{ id: 'A', ports }] };
  await writeFile(join(destination, color + '.txt'), data);
  await writeFile(join(destination, color + '.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(label, width, height, design.inspection.entityCount, product.rate);
}
