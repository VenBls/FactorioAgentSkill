import { Builder, east, south } from './builder.mjs';

export function collectBelts(builder, outputs, x, finalY, sideLoad = new Set()) {
  const rows = outputs.map(({ position }) => position.y - 0.5);
  const junctions = new Set();
  for (const [index, { position, direction }] of outputs.entries()) {
    if (direction !== east) throw new Error('Collection expects east-facing belts.');
    const y = position.y - 0.5;
    const startX = position.x + 0.5;
    if (sideLoad.has(index)) {
      builder.belts(startX, y, x - 1, y, east);
      continue;
    }
    builder.belts(startX, y, x - 1, y, east, south);
    builder.add('fast-splitter', x, y + 1.5, { direction: south }, 2, 1);
    junctions.add(y + 1);
  }
  for (let y = rows[0]; y <= finalY; y++) if (!junctions.has(y)) builder.belt(x, y, south);
}

export function connectPowerFeed(builder, copies, x) {
  let first, previous;
  for (const copy of copies) {
    const port = copy.ports.find(({ role }) => role === 'power');
    const pole = builder.entities[port.entityNumber - 1];
    const y = port.position.y - 0.5;
    const extra = builder.pole(x, y);
    builder.wire(extra, pole);
    if (!first) first = extra;
    if (previous) {
      for (let row = previous.position.y + 7.5; row <= y - 1; row += 8) {
        const newPole = builder.pole(x, row);
        builder.wire(previous, newPole);
        previous = newPole;
      }
      builder.wire(previous, extra);
    }
    previous = extra;
  }
  builder.power(first);
}
