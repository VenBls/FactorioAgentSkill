import { createSmelting } from '../f21-iron/smelting.mjs';

const north = 0;
const east = 4;
const south = 8;
const west = 12;
const cellX = 16;
const rawItems = { iron: 'iron-ore', copper: 'copper-ore', steel: 'iron-ore' };
const productItems = { iron: 'iron-plate', copper: 'copper-plate', steel: 'steel-plate' };

export function createProduction({ profile = 'iron' } = {}) {
  if (!Object.hasOwn(rawItems, profile)) throw new RangeError('Choose iron, copper, or steel.');

  const stages = profile === 'steel' ? 2 : 1;
  const cells = createSmelting({ lines: stages, furnacesPerRow: 24 });
  const entities = [];
  const wires = [...cells.wires];
  const occupied = new Map();

  function place(name, x, y, attributes = {}, width = 1, height = 1) {
    const entity = { entity_number: entities.length + 1, name, position: { x, y }, ...attributes };
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        const key = `${x - width / 2 + dx},${y - height / 2 + dy}`;
        if (occupied.has(key)) throw new Error(`${name} overlaps ${occupied.get(key)} at ${key}`);
        occupied.set(key, name);
      }
    }
    entities.push(entity);
    return entity;
  }

  for (const { name, position, entity_number, ...attributes } of cells.entities) {
    const width = name === 'steel-furnace' ? 2 : 1;
    const height = ['steel-furnace', 'fast-splitter'].includes(name) ? 2 : 1;
    const entity = place(name, position.x + cellX, position.y, attributes, width, height);
    if (entity.entity_number !== entity_number) throw new Error('Original smelting wire index changed.');
  }

  const tile = (name, x, y, attributes) => place(name, x + 0.5, y + 0.5, attributes);
  const belt = (x, y, direction) => tile('fast-transport-belt', x, y, { direction });

  function straight(x1, y1, x2, y2, direction, endDirection = direction) {
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    if (dx && dy) throw new Error('A conveyor run must be straight.');
    let x = x1;
    let y = y1;
    while (x !== x2 || y !== y2) {
      belt(x, y, direction);
      x += dx;
      y += dy;
    }
    belt(x2, y2, endDirection);
  }

  function tunnel(x1, y1, x2, y2, direction) {
    if ((x1 !== x2 && y1 !== y2) || Math.abs(x1 - x2) + Math.abs(y1 - y2) > 8) {
      throw new Error('Underground belts must align within the red belt reach.');
    }
    tile('fast-underground-belt', x1, y1, { direction, type: 'input' });
    tile('fast-underground-belt', x2, y2, { direction, type: 'output' });
  }

  straight(0, 0, cellX - 1, 0, east);
  if (profile === 'steel') {
    straight(0, 8, 7, 8, east);
    place('fast-splitter', 8.5, 9, { direction: east }, 1, 2);
    straight(9, 8, 10, 8, east, south);
    straight(10, 9, 10, 17, south, east);
    straight(11, 17, cellX - 1, 17, east);
    straight(9, 9, 9, 41, south, east);
    straight(10, 41, cellX - 1, 41, east);

    // Keep the full two-lane iron plate output inside the module and feed
    // it into the second stage without moving any raw ore or coal across it.
    straight(cellX - 1, 8, 12, 8, west, south);
    straight(12, 9, 12, 14, south);
    tunnel(12, 15, 12, 19, south);
    straight(12, 20, 12, 24, south, east);
    straight(13, 24, cellX - 1, 24, east);

    straight(cellX - 1, 32, 12, 32, west);
    tunnel(11, 32, 7, 32, west);
    straight(6, 32, 5, 32, west, north);
    straight(5, 31, 5, 16, north, west);
    straight(4, 16, 0, 16, west);
  } else {
    straight(0, 8, 4, 8, east, south);
    straight(4, 9, 4, 17, south, east);
    straight(5, 17, cellX - 1, 17, east);

    straight(cellX - 1, 8, 10, 8, west, south);
    straight(10, 9, 10, 16, south, west);
    straight(9, 16, 7, 16, west);
    tunnel(6, 16, 2, 16, west);
    straight(1, 16, 0, 16, west);
  }

  const powerPoles = [1, 8, cellX].map((x) => tile('medium-electric-pole', x, 12));
  const cellPower = cells.ports.find(({ line, role }) => line === 'A' && role === 'power');
  powerPoles.push(entities[cellPower.entityNumber - 1]);
  for (let index = 1; index < powerPoles.length; index++) {
    const first = powerPoles[index - 1];
    const second = powerPoles[index];
    const distance = Math.hypot(first.position.x - second.position.x, first.position.y - second.position.y);
    if (distance > 9) throw new Error(`Medium pole wire exceeds reach: ${distance}`);
    wires.push([first.entity_number, 5, second.entity_number, 5]);
  }

  const orePerMinute = cells.ratings.ironOrePerMinute / stages;
  return {
    entities,
    wires,
    ports: [
      { role: 'raw', item: rawItems[profile], position: { x: 0.5, y: 0.5 }, direction: east },
      { role: 'fuel', item: 'coal', position: { x: 0.5, y: 8.5 }, direction: east },
      { role: 'product', item: productItems[profile], position: { x: 0.5, y: 16.5 }, direction: west },
      { role: 'power', position: powerPoles[0].position, entityNumber: powerPoles[0].entity_number },
    ],
    bounds: { ...cells.bounds, maxX: cells.bounds.maxX + cellX },
    ratings: {
      stages,
      furnaces: cells.ratings.furnaces,
      rawPerMinute: orePerMinute,
      fuelPerMinute: cells.ratings.coalPerMinute,
      productPerMinute: orePerMinute / (profile === 'steel' ? 5 : 1),
    },
  };
}
