import { createProduction } from './production.mjs';

// Remove only unused corridor strips. Machine cells and belt turns retain
// their shape, and the power and belt interfaces move with the geometry.
const removedColumns = new Set([85, 86, 87, 88, 89, 90]);
const removedRows = new Set([4, 5, 6, 7, 11, 12, 13, 14, 18, 19, 21, 22, 23, 33, 34, 35, 36, 45, 46, 47, 48]);

function compress(coordinate, removed) {
  let distance = 0;
  for (const index of removed) if (coordinate > index) distance++;
  return coordinate - distance;
}

function nextPosition(entity) {
  const { x, y } = entity.position;
  if (entity.name === 'medium-electric-pole' && y === 12.5) {
    if (x === 1.5) return { x, y: 10.5 };
    if (x === 8.5) return { x, y: 9.5 };
  }

  // The copper shaft formerly crossed iron and products in two tunnels.
  // Its original first entrance and last exit now form one four-tile pair.
  if (entity.name === 'fast-underground-belt' && x === 18.5 && (y === 11.5 || y === 15.5)) return null;

  const cutRow = removedRows.has(Math.floor(y));
  const cutColumn = removedColumns.has(Math.floor(x));
  if (cutRow || cutColumn) {
    const vertical = entity.direction === 0 || entity.direction === 8;
    const horizontal = entity.direction === 4 || entity.direction === 12;
    if (entity.name !== 'fast-transport-belt' || (cutRow && !vertical) || (cutColumn && !horizontal)) {
      throw new Error(`Cannot compress ${entity.name} at ${x},${y}.`);
    }
    return null;
  }
  return { x: compress(x, removedColumns), y: compress(y, removedRows) };
}

export function createCompactProduction() {
  const original = createProduction();
  const entities = [];
  const remapped = new Map();
  const occupied = new Map();
  for (const entity of original.entities) {
    const position = nextPosition(entity);
    if (!position) continue;

    const width = entity.name === 'assembling-machine-2' ? 3 : 1;
    const height = entity.name === 'fast-splitter' ? 2 : width;
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        const key = `${position.x - width / 2 + dx},${position.y - height / 2 + dy}`;
        if (occupied.has(key)) throw new Error(`${entity.name} overlaps ${occupied.get(key)} at ${key}`);
        occupied.set(key, entity.name);
      }
    }

    const result = { ...entity, entity_number: entities.length + 1, position };
    remapped.set(entity.entity_number, result);
    entities.push(result);
  }

  const wires = original.wires.map(([from, fromConnector, to, toConnector]) => {
    const source = remapped.get(from);
    const destination = remapped.get(to);
    if (!source || !destination) throw new Error('Compaction removed a connected entity.');
    const distance = Math.hypot(source.position.x - destination.position.x, source.position.y - destination.position.y);
    if (distance > 9) throw new Error(`Compaction moved a medium pole beyond wire reach: ${distance}.`);
    return [source.entity_number, fromConnector, destination.entity_number, toConnector];
  });

  const ports = original.ports.map((port) => {
    if (port.role === 'power') {
      const pole = remapped.get(port.entityNumber);
      return { ...port, position: pole.position, entityNumber: pole.entity_number };
    }
    return { ...port, position: { x: port.position.x, y: compress(port.position.y, removedRows) } };
  });
  return {
    entities,
    wires,
    ports,
    bounds: {
      ...original.bounds,
      maxX: original.bounds.maxX - removedColumns.size,
      maxY: original.bounds.maxY - removedRows.size,
    },
    ratings: original.ratings,
  };
}
