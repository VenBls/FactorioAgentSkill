const north = 0;
const east = 4;
const south = 8;
const west = 12;
const fastBelt = 'fast-transport-belt';
const underground = 'fast-underground-belt';
const poleName = 'medium-electric-pole';

export function createProduction() {
  const entities = [];
  const wires = [];
  const occupied = new Map();

  function place(name, x, y, settings = {}, width = 1, height = 1) {
    const entity = { entity_number: entities.length + 1, name, position: { x, y }, ...settings };
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        const key = `${x - width / 2 + dx},${y - height / 2 + dy}`;
        if (occupied.has(key)) throw new Error(`${name} overlaps ${occupied.get(key).name} at ${key}`);
        occupied.set(key, entity);
      }
    }
    entities.push(entity);
    return entity;
  }

  const tile = (name, x, y, settings) => place(name, x + 0.5, y + 0.5, settings);
  const belt = (x, y, direction) => tile(fastBelt, x, y, { direction });
  const pole = (x, y) => tile(poleName, x, y);
  const splitter = (x, y) => place('fast-splitter', x + 0.5, y, { direction: east }, 1, 2);
  const arm = (x, y, direction) => tile('fast-inserter', x, y, { direction });

  function straight(x1, y1, x2, y2, facing, endFacing = facing) {
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    if (dx && dy) throw new Error('A conveyor run must be straight.');
    let x = x1;
    let y = y1;
    while (x !== x2 || y !== y2) {
      belt(x, y, facing);
      x += dx;
      y += dy;
    }
    belt(x2, y2, endFacing);
  }

  function tunnel(x1, y1, x2, y2, direction) {
    if (x1 !== x2 && y1 !== y2) throw new Error('Underground belts must align.');
    if (Math.abs(x1 - x2) + Math.abs(y1 - y2) > 8) throw new Error('Red underground belt exceeds its reach.');
    tile(underground, x1, y1, { direction, type: 'input' });
    tile(underground, x2, y2, { direction, type: 'output' });
  }

  function connect(first, second) {
    const distance = Math.hypot(first.position.x - second.position.x, first.position.y - second.position.y);
    if (distance > 9) throw new Error(`Medium pole wire exceeds reach: ${distance}`);
    wires.push([first.entity_number, 5, second.entity_number, 5]);
  }

  function powerRow(coordinates) {
    const poles = coordinates.map(([x, y]) => pole(x, y));
    for (let index = 1; index < poles.length; index++) connect(poles[index - 1], poles[index]);
    return poles;
  }

  // Each splitter pair fans an ingredient to three demand-balanced banks.
  // The 3-cell bank can draw more than the two equal 2-cell banks.
  straight(0, 0, 7, 0, east);
  splitter(8, 1);
  straight(9, 0, 24, 0, east, south);
  straight(9, 1, 15, 1, east);
  splitter(16, 2);
  straight(17, 1, 18, 1, east, south);
  tunnel(17, 2, 20, 2, east);
  straight(21, 2, 22, 2, east, south);

  straight(0, 8, 7, 8, east);
  splitter(8, 9);
  straight(9, 8, 10, 8, east, south);
  tunnel(9, 9, 12, 9, east);
  belt(13, 9, east);
  splitter(14, 10);
  straight(15, 9, 16, 9, east, south);
  tunnel(15, 10, 17, 10, east);
  straight(18, 10, 20, 10, east, south);

  // Copper and iron trunk branches cross the returned products underground.
  straight(24, 1, 24, 14, south);
  tunnel(24, 15, 24, 17, south);
  straight(24, 18, 24, 25, south);

  straight(18, 2, 18, 8, south);
  tunnel(18, 9, 18, 11, south);
  straight(18, 12, 18, 14, south);
  tunnel(18, 15, 18, 17, south);
  straight(18, 18, 18, 37, south, east);
  tunnel(19, 37, 23, 37, east);
  belt(24, 37, south);

  straight(22, 3, 22, 14, south);
  tunnel(22, 15, 22, 17, south);
  straight(22, 18, 22, 49, south, east);
  straight(23, 49, 24, 49, east, south);

  straight(10, 9, 10, 14, south);
  tunnel(10, 15, 10, 17, south);
  straight(10, 18, 10, 27, south, east);
  straight(11, 27, 13, 27, east);
  tunnel(14, 27, 19, 27, east);
  tunnel(20, 27, 23, 27, east);
  belt(24, 27, north);

  straight(16, 10, 16, 14, south);
  tunnel(16, 15, 16, 17, south);
  straight(16, 18, 16, 39, south, east);
  straight(17, 39, 18, 39, east);
  tunnel(19, 39, 23, 39, east);
  belt(24, 39, north);

  straight(20, 11, 20, 14, south);
  tunnel(20, 15, 20, 17, south);
  straight(20, 18, 20, 23, south);
  tunnel(20, 24, 20, 28, south);
  straight(20, 29, 20, 51, south, east);
  straight(21, 51, 24, 51, east, north);

  // The large bank and one small bank share one output lane (at most 15/s).
  // The other small bank joins from the far side on the opposite lane.
  straight(91, 16, 0, 16, west);
  straight(91, 55, 91, 17, north);
  straight(94, 56, 94, 54, north, west);
  straight(93, 54, 92, 54, west);

  const [power] = powerRow([[1, 12], [8, 12], [8, 20], [15, 20], [23, 20]]);
  let previousBank;
  for (const [bank, { feed, cells }] of [{ feed: 26, cells: 3 }, { feed: 38, cells: 2 }, { feed: 50, cells: 2 }].entries()) {
    const first = 27;
    const last = first + (cells - 1) * 20 + 16;
    straight(23, feed, last, feed, east);
    straight(first + 4, feed + 6, bank === 2 ? 93 : 90, feed + 6, east);

    for (let cell = 0; cell < cells; cell++) {
      const x = first + cell * 20;
      const machineNames = ['copper-cable', 'electronic-circuit', 'copper-cable', 'electronic-circuit', 'copper-cable'];
      for (const [index, recipe] of machineNames.entries()) {
        const centerX = x + index * 4;
        place('assembling-machine-2', centerX + 0.5, feed + 3.5, { recipe }, 3, 3);
        arm(centerX, feed + 1, north);
        if (recipe === 'electronic-circuit') arm(centerX, feed + 5, north);
      }
      // Without inserter-capacity bonuses the two outside cable assemblers
      // each need two arms to carry their full three cables per second.
      for (const y of [feed + 2, feed + 4]) {
        arm(x + 2, y, west);
        arm(x + 14, y, east);
      }
      arm(x + 6, feed + 3, east);
      arm(x + 10, feed + 3, west);
    }

    const columns = [25];
    for (let x = 30; x <= last + 1; x += 6) columns.push(x);
    if (last - columns.at(-1) > 3) columns.push(last - 1);
    const top = powerRow(columns.map((x) => [x, feed + 1]));
    const bottom = powerRow(columns.map((x) => [x, feed + 5]));
    for (let index = 0; index < top.length; index++) connect(top[index], bottom[index]);
    if (previousBank) connect(previousBank, top[0]);
    else connect(occupied.get('23,20'), top[0]);
    previousBank = bottom[0];
  }

  const poles = entities.filter(({ name }) => name === poleName);
  for (const entity of entities.filter(({ name }) => name === 'fast-inserter' || name === 'assembling-machine-2')) {
    const { x, y } = entity.position;
    if (!poles.some(({ position }) => Math.abs(position.x - x) <= 3 && Math.abs(position.y - y) <= 3)) {
      throw new Error(`${entity.name} at ${x},${y} has no medium pole in its supply square.`);
    }
  }

  return {
    entities,
    wires,
    ports: [
      { role: 'copper', item: 'copper-plate', position: { x: 0.5, y: 0.5 }, direction: east },
      { role: 'iron', item: 'iron-plate', position: { x: 0.5, y: 8.5 }, direction: east },
      { role: 'green', item: 'electronic-circuit', position: { x: 0.5, y: 16.5 }, direction: west },
      { role: 'power', position: power.position, entityNumber: power.entity_number },
    ],
    bounds: { minX: 0, minY: 0, maxX: 95, maxY: 57 },
    ratings: {
      cells: 7, cableAssemblers: 21, circuitAssemblers: 14,
      copperPlatePerMinute: 1800, ironPlatePerMinute: 1200,
      circuitPerMinute: 1200, machineCeilingPerMinute: 1260,
    },
  };
}
