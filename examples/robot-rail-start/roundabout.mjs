const radius = 48;
const throat = 68;
const laneCenters = [6, 18];
const laneGap = 12;
const turnRadius = 14;
const clockwiseBend = [
  ['curved-rail-a', 3, 0, 6],
  ['curved-rail-b', 8, 2, 6],
  ['curved-rail-b', 12, 6, 0],
  ['curved-rail-a', 14, 11, 0],
  ['straight-rail', 14, 14, 0],
];
const cardinal = ['north', 'east', 'south', 'west'];

function transform(origin, turns, x, y, direction) {
  const [dx, dy] = [[x, y], [-y, x], [-x, -y], [y, -x]][turns];
  return { position: { x: origin.x + dx, y: origin.y + dy }, direction: (direction + 4 * turns) % 16 };
}

export function createRoundabout(origin = { x: 1, y: 1 }) {
  if (![origin.x, origin.y].every((value) => Number.isSafeInteger(value) && Math.abs(value % 2) === 1)) {
    throw new RangeError('Roundabout origin must use the odd rail-center grid on both axes');
  }

  const entities = [];
  const ports = {};
  const placed = new Set();
  function put(name, position, direction) {
    const facing = name === 'straight-rail' ? direction % 8 : direction;
    const key = `${name}:${position.x}:${position.y}:${facing}`;
    if (placed.has(key)) return;
    placed.add(key);
    entities.push({ name, position, direction: facing });
  }

  function bend(anchor, turns) {
    for (const [name, x, y, direction] of clockwiseBend) {
      const entry = transform(anchor, turns, x, y, direction);
      put(name, entry.position, entry.direction);
    }
  }

  function local(turns, name, x, y, direction) {
    const entry = transform(origin, turns, x, y, direction);
    put(name, entry.position, entry.direction);
  }

  for (const [turns, side] of cardinal.entries()) {
    for (let x = turnRadius - radius; x <= radius - turnRadius; x += 2) {
      local(turns, 'straight-rail', x, -radius, 4);
    }
    bend(transform(origin, turns, radius - turnRadius, -radius, 4).position, turns);

    const outerBend = radius + turnRadius;
    for (const lane of laneCenters) {
      bend(transform(origin, turns, -lane, -outerBend, 8).position, (turns + 1) % 4);
      bend(transform(origin, turns, lane + turnRadius, -radius, 12).position, (turns + 2) % 4);
      for (let y = -throat; y <= -outerBend; y += 2) {
        local(turns, 'straight-rail', -lane, y, 0);
        local(turns, 'straight-rail', lane, y, 0);
      }

      // The circle and its forks share a block. A train waits outside until its whole exit route is free.
      local(turns, 'rail-chain-signal', -lane - 1.5, -throat + 1.5, 0);
      local(turns, 'rail-signal', lane + 1.5, -throat + 1.5, 8);
    }
    ports[side] = {
      incoming: [...laneCenters].reverse().map((lane) => transform(origin, turns, -lane, -throat, 8)),
      outgoing: laneCenters.map((lane) => transform(origin, turns, lane, -throat, 0)),
    };
  }
  return { entities, ports, origin, laneGap,
    bounds: { minX: origin.x - throat, minY: origin.y - throat, maxX: origin.x + throat, maxY: origin.y + throat } };
}
