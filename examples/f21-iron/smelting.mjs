const north = 0;
const east = 4;
const south = 8;
const west = 12;
const firstFurnaceX = 26;
const linePitch = 24;
const belt = 'fast-transport-belt';
const underground = 'fast-underground-belt';

export function createSmelting({ lines = 2, furnacesPerRow = 24 } = {}) {
  if (![1, 2].includes(lines) || ![6, 12, 24].includes(furnacesPerRow)) {
    throw new RangeError('Choose one or two lines and 6, 12, or 24 furnaces per row.');
  }

  const entities = [];
  const wires = [];
  const ports = [];
  const occupied = new Map();
  const lastFurnaceX = firstFurnaceX + (furnacesPerRow - 1) * 2;

  function place(name, x, y, settings = {}, width = 1, height = 1) {
    const left = x - width / 2;
    const top = y - height / 2;
    const entity = { entity_number: entities.length + 1, name, position: { x, y }, ...settings };
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        const key = `${left + dx},${top + dy}`;
        if (occupied.has(key)) throw new Error(`${name} overlaps ${occupied.get(key).name} at ${key}`);
        occupied.set(key, entity);
      }
    }
    entities.push(entity);
    return entity;
  }

  function smallEntity(name, x, y, settings) {
    return place(name, x + 0.5, y + 0.5, settings);
  }

  function connect(first, second) {
    const distance = Math.hypot(first.position.x - second.position.x, first.position.y - second.position.y);
    if (distance > 9) throw new Error(`Power connection exceeds nine tiles: ${distance}`);
    wires.push([first.entity_number, 5, second.entity_number, 5]);
  }

  let precedingLineSupply;
  for (let lineIndex = 0; lineIndex < lines; lineIndex++) {
    const line = ['A', 'B'][lineIndex];
    const offset = lineIndex * linePitch;
    const addBelt = (x, y, direction = east) => smallEntity(belt, x, y + offset, { direction });
    const redTunnel = (x, y, direction, type) => smallEntity(underground, x, y + offset, { direction, type });
    const arm = (x, y, direction) => smallEntity('fast-inserter', x, y + offset, { direction });
    const pole = (x, y) => smallEntity('medium-electric-pole', x, y + offset);

    function horizontal(x1, x2, y, first = east, last = first) {
      for (let x = x1; x <= x2; x++) addBelt(x, y, x === x2 ? last : first);
    }

    function vertical(x, y1, y2, direction) {
      for (let y = y1; y <= y2; y++) addBelt(x, y, direction);
    }

    horizontal(0, 7, 0);
    horizontal(0, 7, 17);
    place('fast-splitter', 8.5, offset + 1, { direction: east }, 1, 2);
    place('fast-splitter', 8.5, offset + 17, { direction: east }, 1, 2);

    // Both split ore streams enter the north side of their mixed feed belts.
    horizontal(9, 24, 0, east, south);
    vertical(24, 1, 2, south);
    horizontal(9, 11, 1, east, south);
    vertical(11, 2, 6, south);
    redTunnel(11, 7, south, 'input');
    redTunnel(11, 9, south, 'output');
    vertical(11, 10, 11, south);
    horizontal(11, 24, 12, east, south);

    // Both split coal streams enter the south side. The upper branch passes
    // below the lower ore approach and the shared westbound plate belt.
    horizontal(9, 15, 16, east, north);
    vertical(15, 14, 15, north);
    redTunnel(15, 13, north, 'input');
    redTunnel(15, 7, north, 'output');
    vertical(15, 5, 6, north);
    horizontal(15, 24, 4, east, north);
    horizontal(9, 24, 17, east, north);
    vertical(24, 14, 16, north);

    for (const feedRow of [3, 13]) horizontal(23, lastFurnaceX, feedRow);
    horizontal(0, lastFurnaceX, 8, west);

    for (let x = firstFurnaceX; x <= lastFurnaceX; x += 2) {
      place('steel-furnace', x, offset + 6, {}, 2, 2);
      place('steel-furnace', x, offset + 11, {}, 2, 2);
      arm(x, 4, north);
      arm(x, 7, north);
      arm(x, 9, south);
      arm(x, 12, south);
    }

    // Poles are between inserters, one tile to the left of every fourth furnace.
    // Eight tiles between poles leaves the intervening odd tile unpowered,
    // while every inserter is installed on an even tile.
    let topSupply;
    let bottomSupply;
    const supplyColumns = [];
    for (let x = firstFurnaceX - 1; x < lastFurnaceX; x += 8) supplyColumns.push(x);
    if (lastFurnaceX - supplyColumns.at(-1) > 3) supplyColumns.push(lastFurnaceX - 1);
    for (const x of supplyColumns) {
      const topPole = pole(x, 4);
      const bottomPole = pole(x, 12);
      connect(topPole, bottomPole);
      if (topSupply) {
        connect(topSupply, topPole);
        connect(bottomSupply, bottomPole);
      }
      topSupply = topPole;
      bottomSupply = bottomPole;
    }

    const powerPort = pole(1, 6);
    const westernPower = pole(9, 6);
    const easternPower = pole(17, 6);
    connect(powerPort, westernPower);
    connect(westernPower, easternPower);
    connect(easternPower, occupied.get(`${firstFurnaceX - 1},${offset + 4}`));
    if (precedingLineSupply) {
      const relay = pole(firstFurnaceX - 1, -4);
      connect(precedingLineSupply, relay);
      connect(relay, occupied.get(`${firstFurnaceX - 1},${offset + 4}`));
    }
    precedingLineSupply = occupied.get(`${firstFurnaceX - 1},${offset + 12}`);

    ports.push(
      { line, role: 'ore', item: 'iron-ore', position: { x: 0.5, y: offset + 0.5 }, direction: east },
      { line, role: 'fuel', item: 'coal', position: { x: 0.5, y: offset + 17.5 }, direction: east },
      { line, role: 'plate', item: 'iron-plate', position: { x: 0.5, y: offset + 8.5 }, direction: west },
      { line, role: 'power', position: powerPort.position, entityNumber: powerPort.entity_number },
    );
  }

  const poles = entities.filter(({ name }) => name === 'medium-electric-pole');
  for (const inserter of entities.filter(({ name }) => name === 'fast-inserter')) {
    const { x, y } = inserter.position;
    if (!poles.some(({ position }) => Math.abs(position.x - x) <= 3 && Math.abs(position.y - y) <= 3)) {
      throw new Error(`Fast inserter at ${x},${y} has no pole in its supply square.`);
    }
  }

  const furnaces = lines * 2 * furnacesPerRow;
  return {
    entities,
    wires,
    ports,
    bounds: { minX: 0, minY: 0, maxX: lastFurnaceX + 1, maxY: (lines - 1) * linePitch + 18 },
    ratings: {
      furnaces,
      platesPerMinute: furnaces * (2 / 3.2) * 60,
      ironOrePerMinute: furnaces * (2 / 3.2) * 60,
      coalPerMinute: (furnaces * 90 * 60) / 4000,
    },
  };
}
