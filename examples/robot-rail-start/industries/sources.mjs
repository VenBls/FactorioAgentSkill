import { Builder, checksCount, east, north, south } from './builder.mjs';
import { collectBelts } from './banks.mjs';

const ores = new Set(['iron-ore', 'copper-ore', 'coal', 'stone']);

function miningStrip(item, pairs) {
  const builder = new Builder();
  const lastX = pairs * 3 + 1;
  const firstRow = [];
  const secondRow = [];
  const positions = [];
  builder.belts(0, 4, lastX, 4, east);
  for (let index = 0; index < pairs; index++) {
    const x = index * 3 + 1;
    positions.push(builder.add('electric-mining-drill', x + 0.5, 2.5, { direction: south }, 3, 3).position);
    positions.push(builder.add('electric-mining-drill', x + 0.5, 6.5, { direction: north }, 3, 3).position);
    if (index % 2 === 0) {
      firstRow.push(builder.pole(x, 0));
      secondRow.push(builder.pole(x, 8));
    }
  }
  builder.wire(firstRow[0], secondRow[0]);
  for (let index = 1; index < firstRow.length; index++) {
    builder.wire(firstRow[index - 1], firstRow[index]);
    builder.wire(secondRow[index - 1], secondRow[index]);
  }
  builder.power(firstRow[0]);
  builder.port('output', 'belt', item, lastX, 4, east, pairs * 60);
  return builder.finish({ drills: pairs * 2, productPerMinute: pairs * 60, powerMW: pairs * 0.18,
    context: 'Normal mining speed, no productivity. Each drill must cover the named natural resource.' },
  { terrain: { type: 'solid-resource', item, positions } });
}

export function createMining(item, { pairs = 30, maxPairsPerRow = 10 } = {}) {
  if (!ores.has(item)) throw new RangeError(`Unsupported solid mine ${item}.`);
  checksCount(pairs, 'Electric drill pairs', 30);
  checksCount(maxPairsPerRow, 'Electric drill pairs per row', 10);
  if (pairs <= maxPairsPerRow) return miningStrip(item, pairs);

  const builder = new Builder();
  const positions = [];
  const outputs = [];
  let precedingBottom;
  let row = 0;
  for (let index = 0; index < pairs; index += maxPairsPerRow) {
    const dy = row * 11;
    const strip = miningStrip(item, Math.min(maxPairsPerRow, pairs - index));
    const copy = builder.append(strip, 0, dy);
    const top = builder.entities[copy.ports.find(({ role }) => role === 'power').entityNumber - 1];
    const bottom = builder.entities.find(({ name, position }) => name === 'medium-electric-pole' && position.x === 1.5 && position.y === 8.5 + dy);
    if (precedingBottom) builder.wire(precedingBottom, top);
    else builder.power(top);
    precedingBottom = bottom;
    positions.push(...strip.terrain.positions.map(({ x, y }) => ({ x, y: y + dy })));
    outputs.push(copy.ports.find(({ role }) => role === 'output'));
    row++;
  }
  const collector = maxPairsPerRow * 3 + 4;
  const outlet = (row - 1) * 11 + 8;
  collectBelts(builder, outputs, collector, outlet);
  builder.port('output', 'belt', item, collector, outlet, south, pairs * 60);
  return builder.finish({ drills: pairs * 2, productPerMinute: pairs * 60, powerMW: pairs * 0.18,
    context: 'Normal electric miners without productivity. Each drill must cover the named natural resource.' },
  { terrain: { type: 'solid-resource', item, positions } });
}

function rotate(dx, dy, direction) {
  switch (direction) {
    case 0: return [dx, dy];
    case 4: return [-dy, dx];
    case 8: return [-dx, -dy];
    case 12: return [dy, -dx];
    default: throw new RangeError('Only cardinal directions are supported.');
  }
}

export function createWater({ direction = north } = {}) {
  const builder = new Builder();
  const pumpX = 2;
  const pumpY = 2;
  const [surfaceX, surfaceY] = rotate(0, 1, direction);
  const [intakeX, intakeY] = rotate(0, -1, direction);
  const pump = builder.tile('offshore-pump', pumpX, pumpY, { direction });
  builder.pipe(pumpX + surfaceX, pumpY + surfaceY);
  builder.pipe(pumpX + surfaceX * 2, pumpY + surfaceY * 2);
  builder.port('output', 'pipe', 'water', pumpX + surfaceX * 2, pumpY + surfaceY * 2, (direction + 8) % 16, 72000);
  return builder.finish({ pumpingPerSecond: 1200, productPerMinute: 72000, powerMW: 0 }, {
    terrain: { type: 'shoreline', shore: pump.position,
      intake: { x: pump.position.x + intakeX, y: pump.position.y + intakeY }, direction },
  });
}

export function createCrudeOil({ direction = north, yieldPerSecond } = {}) {
  const builder = new Builder();
  const center = 3;
  const [firstX, firstY] = rotate(1, -2, direction);
  const [lastX, lastY] = rotate(1, -3, direction);
  const [poleX, poleY] = rotate(-2, 0, direction);
  const well = builder.add('pumpjack', center + 0.5, center + 0.5, { direction }, 3, 3);
  builder.pipe(center + firstX, center + firstY);
  builder.pipe(center + lastX, center + lastY);
  builder.power(builder.pole(center + poleX, center + poleY));
  const rate = yieldPerSecond == null ? null : yieldPerSecond * 60;
  builder.port('output', 'pipe', 'crude-oil', center + lastX, center + lastY, direction, rate);
  return builder.finish({ pumpjacks: 1, productPerMinute: rate, powerMW: 0.09,
    context: 'Current yield depends on the actual natural well and depletion.' },
  { terrain: { type: 'oil-well', position: well.position } });
}

export function createSteam({ boilers = 20 } = {}) {
  checksCount(boilers, 'Boilers sharing one water line', 20);
  const builder = new Builder();
  const lastX = boilers * 3;
  const bottomPoles = [];
  const topPoles = [];
  const startup = [];
  builder.pipe(0, 13);
  builder.belt(0, 15, east);
  // A short yellow coal bus lets the burner inserters start from a completely dead grid.
  builder.line(1, 15, lastX, 15, (x, y) => builder.tile('transport-belt', x, y, { direction: east }));
  for (let index = 0; index < boilers; index++) {
    const x = 2 + index * 3;
    const boiler = builder.add('boiler', x + 0.5, 13, { direction: north }, 3, 2);
    const arm = builder.tile('burner-inserter', x, 14, { direction: south });
    builder.add('steam-engine', x + 0.5, 9.5, { direction: north }, 3, 5);
    builder.add('steam-engine', x + 0.5, 4.5, { direction: north }, 3, 5);
    startup.push({ position: boiler.position, name: 'boiler', item: 'coal', count: 5 });
    startup.push({ position: arm.position, name: 'burner-inserter', item: 'coal', count: 1 });
    if (index % 2 === 0) {
      topPoles.push(builder.pole(x + 1, 1));
      bottomPoles.push(builder.pole(x + 1, 14));
    }
  }
  const power = builder.pole(0, 7);
  builder.wire(power, topPoles[0]);
  builder.wire(power, bottomPoles[0]);
  for (let index = 1; index < topPoles.length; index++) {
    builder.wire(topPoles[index - 1], topPoles[index]);
    builder.wire(bottomPoles[index - 1], bottomPoles[index]);
  }

  builder.power(power);
  builder.port('input', 'pipe', 'water', 0, 13, east, boilers * 3600);
  builder.port('input', 'belt', 'coal', 0, 15, east, boilers * 27);
  return builder.finish({ boilers, steamEngines: boilers * 2, powerMW: boilers * 1.8, waterPerSecond: boilers * 60 }, { startup });
}
