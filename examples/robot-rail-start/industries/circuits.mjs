import { Builder, checksCount, east, north, south, west } from './builder.mjs';
import { collectBelts, connectPowerFeed } from './banks.mjs';

const assembler = 'assembling-machine-2';

function buildCircuit(builder, x, recipe) {
  builder.add(assembler, x + 0.5, 7.5, { recipe }, 3, 3);
  builder.tile('fast-inserter', x, 9, { direction: south });
  builder.tile('long-handed-inserter', x + 1, 9, { direction: south });
  builder.tile('fast-inserter', x - 2, 7, { direction: east });
  builder.belts(x - 3, 7, x - 3, 8, south);
  builder.beltTunnel(x - 3, 9, 12);
  builder.belt(x - 3, 13, south);
  return builder.pole(x + 2, 8);
}

function connectPoles(builder, poles) {
  builder.power(poles[0]);
  for (let index = 1; index < poles.length; index++) builder.wire(poles[index - 1], poles[index]);
}

function redCircuitStrip(groups) {
  const builder = new Builder();
  const lastX = groups * 43 - 1;
  const poles = [];

  for (let group = 0; group < groups; group++) {
    const base = group * 43;
    const x = base + 5;
    const split = x - 4;
    builder.belts(base, 0, split - 1, 0, east);
    builder.add('fast-splitter', split + 0.5, 1, { direction: east }, 1, 2);
    builder.belt(split + 1, 1, south);
    builder.belts(split + 1, 2, split + 1, 7, south, east);
    builder.add(assembler, x + 0.5, 7.5, { recipe: 'copper-cable' }, 3, 3);
    builder.tile('fast-inserter', x - 2, 7, { direction: west });
    builder.tile('fast-inserter', x, 5, { direction: south });
    builder.tile('fast-inserter', x + 1, 5, { direction: south });
    builder.belts(x, 4, x + 36, 4, east);
    poles.push(builder.pole(x - 2, 8));
    poles.push(builder.pole(x + 2, 8));
    for (let number = 1; number <= 6; number++) {
      const redX = x + 6 * number;
      builder.tile('fast-inserter', redX, 5, { direction: north });
      poles.push(buildCircuit(builder, redX, 'advanced-circuit'));
    }
    if (group + 1 < groups) builder.belts(split + 1, 0, base + 42, 0, east);
  }

  builder.belts(0, 10, lastX, 10, east);
  builder.belts(0, 11, lastX, 11, east);
  builder.belts(0, 14, lastX, 14, east);
  connectPoles(builder, poles);
  const rate = groups * 45;
  builder.port('input', 'belt', 'copper-plate', 0, 0, east, rate * 2);
  builder.port('input', 'belt', 'electronic-circuit', 0, 10, east, rate * 2);
  builder.port('input', 'belt', 'plastic-bar', 0, 11, east, rate * 2);
  builder.port('output', 'belt', 'advanced-circuit', lastX, 14, east, rate);
  return builder.finish({ machines: { [assembler]: 7 * groups }, productPerMinute: rate,
    context: 'Normal AM2 and fast arms, with no modules or productivity bonuses. All copper wire is made locally.' });
}

export function createRedCircuits({ groups = 20, groupsPerBank = 4 } = {}) {
  checksCount(groups, 'Copper wire and red circuit groups', 20);
  checksCount(groupsPerBank, 'Copper wire and red circuit groups per bank', 5);
  if (groups <= groupsPerBank) return redCircuitStrip(groups);

  const builder = new Builder();
  const bankLeft = 24;
  const bankTop = 8;
  const pitch = 18;
  const columns = [2, 7, 12];
  const copies = [];
  const junctions = columns.map(() => new Set());
  const outputs = [];
  for (let group = 0; group < groups; group += groupsPerBank) {
    const strip = redCircuitStrip(Math.min(groupsPerBank, groups - group));
    const copy = builder.append(strip, bankLeft, bankTop + copies.length * pitch);
    copies.push(copy);
    const inputs = copy.ports.filter(({ role }) => role === 'input');
    inputs.forEach((port, index) => {
      const x = columns[index];
      const y = port.position.y - 0.5;
      const turnX = 18 + index * 2;
      const branchY = y + 1;
      builder.add('fast-splitter', x + 1, y + 0.5, { direction: south }, 2, 1);
      junctions[index].add(y);
      let nextX = x + 1;
      for (const crossX of columns.slice(index + 1)) {
        builder.belts(nextX, branchY, crossX - 2, branchY, east);
        builder.beltTunnelEast(crossX - 1, crossX + 2, branchY);
        nextX = crossX + 3;
      }
      builder.belts(nextX, branchY, turnX, branchY, east, north);
      builder.belts(turnX, y, bankLeft - 1, y, east);
    });
    outputs.push(copy.ports.find(({ role }) => role === 'output'));
  }
  const endY = bankTop + (copies.length - 1) * pitch + 16;
  const endX = bankLeft + groupsPerBank * 43 + 3;
  columns.forEach((x, index) => {
    for (let y = 0; y <= Math.max(...junctions[index]) + 1; y++) {
      if (!junctions[index].has(y)) builder.belt(x, y, south);
    }
  });
  connectPowerFeed(builder, copies, 19);
  collectBelts(builder, outputs, endX, endY, new Set([1, 3]));

  const rate = groups * 45;
  ['copper-plate', 'electronic-circuit', 'plastic-bar'].forEach((material, index) => {
    builder.port('input', 'belt', material, columns[index], 0, south, rate * 2);
  });
  builder.port('output', 'belt', 'advanced-circuit', endX, endY, south, rate);
  return builder.finish({ machines: { [assembler]: 7 * groups }, banks: copies.length, productPerMinute: rate,
    context: 'Normal AM2 and fast arms, with no modules or productivity bonuses. All copper wire is made locally.' });
}

export function createBlueCircuits({ machines = 20 } = {}) {
  checksCount(machines, 'Blue circuit assemblers', 20);
  const builder = new Builder();
  const lastX = 6 * machines + 2;
  const poles = [builder.pole(1, 7)];
  builder.pipes(0, 0, lastX, 0);
  builder.belts(0, 10, lastX, 10, east);
  builder.belts(0, 11, lastX, 11, east);
  builder.belts(0, 14, lastX, 14, east);
  for (let number = 0; number < machines; number++) {
    const x = 5 + number * 6;
    builder.pipes(x, 1, x, 5);
    poles.push(buildCircuit(builder, x, 'processing-unit'));
  }
  connectPoles(builder, poles);
  const rate = machines * 4.5;
  builder.port('input', 'belt', 'electronic-circuit', 0, 10, east, rate * 20);
  builder.port('input', 'belt', 'advanced-circuit', 0, 11, east, rate * 2);
  builder.port('input', 'pipe', 'sulfuric-acid', 0, 0, east, rate * 5);
  builder.port('output', 'belt', 'processing-unit', lastX, 14, east, rate);
  return builder.finish({ machines: { [assembler]: machines }, productPerMinute: rate,
    context: 'Normal AM2 without modules or productivity bonuses.' });
}
