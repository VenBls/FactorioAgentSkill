const north = 0;
const east = 4;
const south = 8;
const redBelt = 'fast-transport-belt';
const blueInserter = 'fast-inserter';
const mediumPole = 'medium-electric-pole';
const furnace = 'steel-furnace';

const types = {
  iron: { raw: 'iron-ore', output: 'iron-plate', cycleSeconds: 3.2, inputEach: 1 },
  copper: { raw: 'copper-ore', output: 'copper-plate', cycleSeconds: 3.2, inputEach: 1 },
  steel: { raw: 'iron-plate', output: 'steel-plate', cycleSeconds: 16, inputEach: 5 },
};

function createSingleCell(profile) {
  const recipe = types[profile];
  const entities = [];
  const wires = [];
  const occupied = new Map();

  function place(name, x, y, width = 1, height = 1, settings = {}) {
    const entity_number = entities.length + 1;
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        const key = JSON.stringify([x + dx, y + dy]);
        if (occupied.has(key)) {
          throw new Error(name + ' overlaps ' + occupied.get(key) + ' at ' + key);
        }
        occupied.set(key, name);
      }
    }
    const entity = { entity_number, name, position: { x: x + width / 2, y: y + height / 2 }, ...settings };
    entities.push(entity);
    return entity;
  }

  const belt = (x, y, direction) => place(redBelt, x, y, 1, 1, { direction });
  const arm = (x, y, direction) => place(blueInserter, x, y, 1, 1, { direction });
  const pole = (x, y) => place(mediumPole, x, y);
  const connect = (a, b) => wires.push([a.entity_number, 5, b.entity_number, 5]);

  // Two separate supply ports join as opposing side-loads on the shared center belt.
  for (let x = 0; x < 3; x++) {
    belt(x, 4, east);
    belt(x, 6, east);
  }
  belt(3, 4, south);
  belt(3, 6, north);
  for (let x = 3; x <= 15; x++) belt(x, 5, east);

  for (let x = 5; x < 17; x++) {
    belt(x, 0, east);
    belt(x, 10, east);
  }
  for (let y = 0; y < 5; y++) belt(17, y, south);
  for (let y = 6; y <= 10; y++) belt(17, y, north);
  // Each outer belt supplies its own output lane via the same joining tile.
  for (let x = 17; x <= 19; x++) belt(x, 5, east);

  for (let x = 5; x <= 15; x += 2) {
    place(furnace, x - 1, 2, 2, 2);
    place(furnace, x - 1, 7, 2, 2);
    arm(x, 1, south);
    arm(x, 4, south);
    arm(x, 6, north);
    arm(x, 9, north);
  }

  const westTop = pole(0, 2);
  const westBottom = pole(0, 8);
  const eastRelay = pole(19, 4);
  connect(westTop, westBottom);
  let previousTop = westTop;
  let previousBottom = westBottom;
  for (const x of [4, 10, 16]) {
    const top = pole(x, 4);
    const bottom = pole(x, 6);
    connect(previousTop, top);
    connect(previousBottom, bottom);
    connect(top, bottom);
    previousTop = top;
    previousBottom = bottom;
  }
  connect(previousTop, eastRelay);

  const furnaces = 12;
  const productPerMinute = 60 * furnaces * 2 / recipe.cycleSeconds;
  const fuelPerMinute = 60 * furnaces * 90 / 4000;

  return {
    entities,
    wires,
    ports: [
      { role: 'raw', item: recipe.raw, position: { x: 0.5, y: 4.5 }, direction: east },
      { role: 'fuel', item: 'coal', position: { x: 0.5, y: 6.5 }, direction: east },
      { role: 'output', item: recipe.output, position: { x: 19.5, y: 5.5 }, direction: east },
      { role: 'power', position: westTop.position, entityNumber: westTop.entity_number },
    ],
    repeatPower: {
      westTop: westTop.entity_number,
      westBottom: westBottom.entity_number,
      east: eastRelay.entity_number,
    },
    bounds: { minX: 0, minY: 0, maxX: 20, maxY: 11 },
    ratings: { stages: 1, furnaces, rawPerMinute: productPerMinute * recipe.inputEach, fuelPerMinute, productPerMinute },
    pitch: { x: 24, y: 12 },
  };
}

function createSteelChain() {
  const first = createSingleCell('iron');
  const second = createSingleCell('steel');
  const offset = { x: first.bounds.maxX + 2, y: 1 };
  const offsetId = first.entities.length;
  const { x, y } = first.ports.find(({ role }) => role === 'fuel').position;
  const entities = first.entities.map((entity) => (
    entity.position.x === x && entity.position.y === y
      ? { ...entity, name: 'fast-splitter', position: { x, y: y + 0.5 } }
      : entity
  ));
  for (const entity of second.entities) {
    entities.push({
      ...entity,
      entity_number: entity.entity_number + offsetId,
      position: { x: entity.position.x + offset.x, y: entity.position.y + offset.y },
    });
  }
  const wires = [
    ...first.wires,
    ...second.wires.map(([source, a, target, b]) => [source + offsetId, a, target + offsetId, b]),
    [first.repeatPower.east, 5, second.repeatPower.westTop + offsetId, 5],
  ];
  function belt(x, y, direction) {
    entities.push({ entity_number: entities.length + 1, name: redBelt, position: { x: x + 0.5, y: y + 0.5 }, direction });
  }

  belt(20, 5, east);
  belt(21, 5, east);
  // Split a small fuel supply from the lower output of the coal inlet.
  belt(1, 7, east);
  for (let y = 7; y <= 10; y++) belt(2, y, south);
  for (let x = 2; x < 21; x++) belt(x, 11, east);
  for (let y = 8; y <= 11; y++) belt(21, y, north);
  belt(21, 7, east);

  const finalOutput = second.ports.find(({ role }) => role === 'output');
  return {
    entities,
    wires,
    ports: [
      ...first.ports.filter(({ role }) => role !== 'output'),
      {
        ...finalOutput,
        position: { x: finalOutput.position.x + offset.x, y: finalOutput.position.y + offset.y },
      },
    ],
    repeatPower: { ...first.repeatPower, east: second.repeatPower.east + offsetId },
    bounds: { minX: 0, minY: 0, maxX: 42, maxY: 12 },
    ratings: {
      stages: 2,
      furnaces: first.ratings.furnaces + second.ratings.furnaces,
      rawPerMinute: first.ratings.rawPerMinute,
      fuelPerMinute: first.ratings.fuelPerMinute + second.ratings.fuelPerMinute,
      productPerMinute: second.ratings.productPerMinute,
    },
    pitch: { x: 46, y: 13 },
  };
}

export function createSmeltingCell({ profile = 'iron' } = {}) {
  if (profile === 'steel-chain') return createSteelChain();
  if (!Object.hasOwn(types, profile)) {
    throw new RangeError('Choose iron, copper, steel, or steel-chain.');
  }
  return createSingleCell(profile);
}
