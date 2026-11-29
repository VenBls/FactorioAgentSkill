import { Builder, east, south, west, north } from '../../industries/builder.mjs';

const uranium235 = 'uranium-235';
const uranium238 = 'uranium-238';
const spent = 'depleted-uranium-fuel-cell';
const rod = 'uranium-fuel-cell';

const itemSignal = (name) => ({ type: 'item', name });
const nativeFilter = (name) => ({ use_filters: true, filters: [{ index: 1, name, quality: 'normal', comparator: '=' }] });

function compare(name, comparator, constant) {
  return { circuit_enabled: true, circuit_condition: { first_signal: itemSignal(name), comparator, constant } };
}

export function createUraniumModule() {
  const builder = new Builder();
  const arm = (x, y, direction, options = {}) => builder.tile('fast-inserter', x, y, { direction, ...options });
  const chest = (x, y) => builder.tile('steel-chest', x, y);
  const machine = (name, recipe, x, y, extra = {}) => builder.add(name, x + 0.5, y + 0.5, { recipe, ...extra }, 3, 3);
  const circuitWire = (a, b, color) => builder.wires.push([a.entity_number, color, b.entity_number, color]);

  builder.belts(0, 8, 24, 8, east);
  const processors = [];
  for (const x of [4, 8, 12, 16, 20, 24]) {
    processors.push(machine('centrifuge', 'uranium-processing', x, 5));
    processors.push(machine('centrifuge', 'uranium-processing', x, 11));
    arm(x, 7, south);
    arm(x, 9, north);
    arm(x, 3, south);
    arm(x, 13, north);
  }
  builder.belts(4, 2, 27, 2, east, south);
  builder.belts(27, 3, 27, 15, south);
  builder.belts(4, 14, 26, 14, east);
  const sorter = builder.add('fast-splitter', 27, 16.5, { direction: south, output_priority: 'right', filter: uranium235 }, 2, 1);

  builder.belts(26, 17, 14, 17, west);
  arm(14, 18, north);
  const seed = chest(14, 19);
  const cycle = machine('centrifuge', 'kovarex-enrichment-process', 14, 22,
    { control_behavior: { read_contents: true, include_in_crafting: true } });
  const seedFeed = arm(14, 20, north, {
    ...nativeFilter(uranium235), override_stack_size: 1,
    control_behavior: { ...compare(uranium235, '<', 40), circuit_read_hand_contents: true, circuit_hand_read_mode: 1 },
  });
  arm(16, 21, west, nativeFilter(uranium235));
  builder.belts(17, 21, 17, 19, north, west);
  builder.belt(16, 19, west);
  arm(15, 19, east);
  const excess = arm(13, 19, east, {
    ...nativeFilter(uranium235), override_stack_size: 1, control_behavior: compare(uranium235, '>', 40),
  });
  builder.tile('fast-underground-belt', 12, 19, { direction: west, type: 'input' });
  builder.tile('fast-underground-belt', 10, 19, { direction: west, type: 'output' });
  builder.belts(9, 19, 6, 19, west);
  circuitWire(seed, cycle, 1);
  circuitWire(seed, excess, 1);
  circuitWire(cycle, seedFeed, 2);

  builder.belts(27, 17, 27, 20, south);
  arm(27, 21, north);
  const heavyReserve = chest(27, 22);
  arm(27, 23, north);
  builder.belt(27, 24, south);
  builder.belt(27, 25, west);
  builder.belts(26, 25, 7, 25, west);
  arm(13, 24, south, nativeFilter(uranium238));
  arm(15, 24, north, nativeFilter(uranium238));

  const heavyOverflow = arm(26, 22, east, { control_behavior: compare(uranium238, '>', 1000), override_stack_size: 1 });
  circuitWire(heavyReserve, heavyOverflow, 1);
  builder.belts(25, 22, 19, 22, west, south);
  for (const x of [23, 20]) {
    arm(x, 23, north);
    chest(x, 24);
  }
  builder.belt(19, 23, south);
  builder.tile('fast-underground-belt', 19, 24, { direction: south, type: 'input' });
  builder.tile('fast-underground-belt', 19, 26, { direction: south, type: 'output' });
  builder.belt(19, 27, south);

  const assembler = machine('assembling-machine-2', rod, 6, 22);
  builder.belts(0, 22, 3, 22, east);
  arm(4, 22, west);
  arm(6, 20, north);
  arm(7, 24, south, nativeFilter(uranium238));
  arm(4, 23, east);
  builder.belts(3, 23, 0, 23, west);

  const recovery = machine('centrifuge', 'nuclear-fuel-reprocessing', 13, 30);
  arm(15, 30, east);
  builder.belts(27, 30, 16, 30, west);
  arm(13, 28, south);
  builder.belts(13, 27, 13, 26, north);

  const poles = new Map();
  const addPoles = (y, xs) => {
    for (const x of xs) poles.set(`${x},${y}`, builder.pole(x, y));
  };
  for (const y of [3, 7, 13]) addPoles(y, [6, 14, 22]);
  addPoles(19, [4, 11, 18, 25]);
  addPoles(24, [10, 17]);
  addPoles(25, [4]);
  addPoles(26, [0, 24, 27]);
  addPoles(29, [16]);
  addPoles(2, [2]);
  addPoles(31, [2]);
  const join = (a, b) => builder.wire(poles.get(a), poles.get(b));
  for (const y of [3, 7, 13]) {
    join(`6,${y}`, `14,${y}`);
    join(`14,${y}`, `22,${y}`);
  }
  join('6,3', '6,7');
  join('6,7', '6,13');
  join('6,13', '4,19');
  join('4,19', '11,19');
  join('11,19', '18,19');
  join('18,19', '25,19');
  join('4,19', '4,25');
  join('11,19', '10,24');
  join('18,19', '17,24');
  join('25,19', '24,26');
  join('4,25', '0,26');
  join('24,26', '27,26');
  join('17,24', '16,29');
  join('2,2', '6,3');
  join('4,25', '2,31');

  builder.port('input', 'belt', 'uranium-ore', 0, 8, east, 600);
  builder.port('input', 'belt', 'iron-plate', 0, 22, east, 10);
  builder.port('output', 'belt', rod, 0, 23, west, 10);
  builder.port('output', 'belt', uranium238, 19, 27, south, 60);
  builder.port('input', 'belt', spent, 27, 30, west, 5);
  builder.power(poles.get('6,7'));
  const connectors = Object.fromEntries(Object.entries({ north: '2,2', south: '2,31', west: '0,26', east: '27,26' })
    .map(([side, key]) => [side, { position: poles.get(key).position, entityNumber: poles.get(key).entity_number }]));
  const marks = { seed: seed.position, cycle: cycle.position, reserve: heavyReserve.position, assembler: assembler.position,
    recovery: recovery.position, sorter: sorter.position, processors: processors.map((entity) => entity.position) };
  return builder.finish({ orePerMinute: 600, centrifuges: 12, minimumU235Catalyst: 40, nominalU238Reserve: 1000,
    averageColdStartOre: 40 * 10 / 0.007, averageColdStartMinutes: 40 / (12 * 5 * 0.007) },
  { marks, connectors, pitch: { x: 32, y: 34 } });
}
