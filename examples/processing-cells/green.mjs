const north = 0;
const east = 4;
const south = 8;
const west = 12;

export function createGreenCell() {
  const entities = [];
  const wires = [];
  const occupied = new Map();

  function place(name, x, y, attributes = {}, size = 1) {
    const entity = { entity_number: entities.length + 1, name, position: { x: x + 0.5, y: y + 0.5 }, ...attributes };
    const radius = Math.floor(size / 2);
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const key = `${x + dx},${y + dy}`;
        if (occupied.has(key)) throw new Error(`${name} overlaps ${occupied.get(key)} at ${key}`);
        occupied.set(key, name);
      }
    }
    entities.push(entity);
    return entity;
  }

  const belt = (x, y, direction) => place('fast-transport-belt', x, y, { direction });
  const arm = (x, y, direction) => place('fast-inserter', x, y, { direction });
  const pole = (x, y) => place('medium-electric-pole', x, y);

  for (const x of [0, 1]) {
    belt(x, 0, east);
    belt(x, 4, east);
  }
  belt(2, 0, south);
  belt(2, 1, south);
  belt(2, 4, north);
  belt(2, 3, north);

  // Copper and iron sideload onto opposite sides of a straight red belt.
  for (let x = 1; x <= 20; x++) belt(x, 2, east);
  for (let x = 0; x <= 16; x++) belt(x, 8, west);

  for (const [x, recipe] of [[4, 'copper-cable'], [8, 'electronic-circuit'], [12, 'copper-cable'],
    [16, 'electronic-circuit'], [20, 'copper-cable']]) {
    place('assembling-machine-2', x, 5, { recipe }, 3);
    arm(x, 3, north);
    if (recipe === 'electronic-circuit') arm(x, 7, north);
  }
  // The outside cable machines use two arms each to transfer 3/s at
  // normal inserter capacity. The center machine supplies both neighbors.
  for (const y of [4, 6]) {
    arm(6, y, west);
    arm(18, y, east);
  }
  arm(10, 5, east);
  arm(14, 5, west);

  const columns = [3, 9, 15, 21];
  const top = columns.map((x) => pole(x, 3));
  const bottom = columns.map((x) => pole(x, 7));
  const power = pole(1, 6);
  const wire = (from, to) => wires.push([from.entity_number, 5, to.entity_number, 5]);
  wire(power, bottom[0]);
  for (let index = 0; index < columns.length; index++) {
    wire(top[index], bottom[index]);
    if (index) {
      wire(top[index - 1], top[index]);
      wire(bottom[index - 1], bottom[index]);
    }
  }

  return {
    entities,
    wires,
    ports: [
      { role: 'copper', name: 'copper-plate', position: { x: 0.5, y: 0.5 }, direction: east },
      { role: 'iron', name: 'iron-plate', position: { x: 0.5, y: 4.5 }, direction: east },
      { role: 'output', name: 'electronic-circuit', position: { x: 0.5, y: 8.5 }, direction: west },
      { role: 'power', name: power.name, position: power.position, entityNumber: power.entity_number },
    ],
    bounds: { minX: 0, minY: 0, maxX: 22, maxY: 9 },
    ratings: { copperPlatePerMinute: 270, ironPlatePerMinute: 180, circuitPerMinute: 180 },
    pitch: { x: 26, y: 10 },
  };
}
