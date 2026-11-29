const east = 4, south = 8, west = 12, north = 0;
const raw = [
  { item: 'iron-plate', cap: 180, injectors: 5 },
  { item: 'copper-plate', cap: 115, injectors: 4 },
  { item: 'steel-plate', cap: 100, injectors: 4 },
  { item: 'coal', cap: 70, injectors: 2 },
  { item: 'stone', cap: 108, injectors: 4 },
];
const transportRows = [0.5, 6.5, 14.5, 22.5];
const workRows = [-2.5, 9.5, 17.5, 25.5];
const each = { type: 'virtual', name: 'signal-each' };
const wideIntakes = new Set(['copper-cable', 'electronic-circuit', 'iron-gear-wheel', 'engine-unit']);

export function buildMallLayout(deliveries, intermediates) {
  const entities = [];
  const wires = [];
  const ports = [];
  const outputs = [];
  const controls = [];
  const manualInputs = [];
  const occupied = new Map();
  const wireKeys = new Set();
  function add(name, x, y, settings = {}, width = 1, height = 1) {
    const entity = { entity_number: entities.length + 1, name, position: { x, y }, ...settings };
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        const tile = `${x - width / 2 + dx},${y - height / 2 + dy}`;
        if (occupied.has(tile)) throw new Error(`${name} overlaps ${occupied.get(tile)} at ${tile}`);
        occupied.set(tile, name);
      }
    }
    entities.push(entity);
    return entity;
  }
  function wire(from, connector, to, other = connector) {
    if (Math.hypot(from.position.x - to.position.x, from.position.y - to.position.y) > 9) {
      throw new Error(`Wire out of reach: ${from.name} ${JSON.stringify(from.position)} → ${to.name} ${JSON.stringify(to.position)}`);
    }
    const first = `${from.entity_number}:${connector}`;
    const second = `${to.entity_number}:${other}`;
    const key = [first, second].sort().join('/');
    if (wireKeys.has(key)) return;
    wireKeys.add(key);
    wires.push([from.entity_number, connector, to.entity_number, other]);
  }
  function connectRow(row, ...ids) {
    for (let i = 1; i < row.length; i++) {
      for (const connector of ids) wire(row[i - 1], connector, row[i]);
    }
  }
  const belt = (x, y, direction, settings = {}) => add('fast-transport-belt', x, y, { direction, ...settings });
  const pole = (x, y) => add('medium-electric-pole', x, y);
  const arm = (x, y, direction, extras = {}, name = 'fast-inserter') => add(name, x, y, { direction, ...extras });
  const filter = (item) => ({ use_filters: true, filters: [{ index: 1, name: item, quality: 'normal', comparator: '=' }] });
  const condition = (item, comparator, constant) => ({
    circuit_enabled: true,
    circuit_condition: { first_signal: { name: item }, comparator, constant },
  });
  const gate = (item, comparator, constant) => ({
    override_stack_size: 1,
    control_behavior: condition(item, comparator, constant),
  });
  const groupMap = new Map();
  for (const delivery of deliveries) {
    const group = groupMap.get(delivery.stackSize) ?? [];
    group.push(delivery.item);
    groupMap.set(delivery.stackSize, group);
  }
  const groups = [...groupMap.entries()].sort(([a], [b]) => a - b);
  const slots = Math.max(
    intermediates.length, Math.ceil((deliveries.length + 3) / 4), groups.length + 2, 6,
  );
  const slotX = (index) => 7.5 + index * 4;
  const right = slotX(slots - 1) + 5;
  let deliveriesPlaced = 0;
  const stockRows = workRows.map((_, row) => {
    const start = row === 0 ? 5 : 0;
    const rowSize = Math.min(slots - start, Math.ceil((deliveries.length - deliveriesPlaced) / (workRows.length - row)));
    const members = deliveries.slice(deliveriesPlaced, deliveriesPlaced + rowSize);
    deliveriesPlaced += rowSize;
    return members.map((delivery, index) => ({ ...delivery, x: slotX(index + start) }));
  });
  if (deliveriesPlaced !== deliveries.length) throw new Error('Mall rows do not fit all deliveries');

  const returnY = transportRows.at(-1);
  for (let y = 1.5; y <= returnY; y++) belt(0.5, y, north);
  belt(0.5, 0.5, east);
  for (let x = 1.5; x < 3.5; x++) belt(x, 0.5, east);
  const readerSettings = { control_behavior: {
    circuit_read_hand_contents: true,
    circuit_contents_read_mode: 2,
  } };
  for (const [index, y] of transportRows.entries()) {
    const rightward = index % 2 === 0;
    const endY = transportRows[index + 1];
    if (rightward) {
      for (let x = 3.5; x < right; x++) belt(x, y, east, index === 0 && x === 4.5 ? readerSettings : {});
      for (let yy = y; yy < endY; yy++) belt(right, yy, south);
    } else {
      for (let x = right; x > 3.5; x--) belt(x, y, west);
      if (endY !== undefined) {
        for (let yy = y; yy < endY; yy++) belt(3.5, yy, south);
      } else {
        for (let x = 1.5; x <= 3.5; x++) belt(x, y, west);
      }
    }
  }
  const reader = entities.find(({ position }) => position.x === 4.5 && position.y === 0.5);
  const powerXs = [];
  for (let x = 5.5; x <= right; x += 8) powerXs.push(x);
  const edgeX = right + 2;
  const physicalRows = [-2.5, 3.5, 9.5, 17.5, 25.5, 31.5];
  const power = physicalRows.map((y) => [...powerXs, edgeX].map((x) => pole(x, y)));
  const shortestPole = (row, x) => row.reduce((previous, current) =>
    Math.abs(previous.position.x - x) <= Math.abs(current.position.x - x) ? previous : current);
  const edge = power.map((row) => row.at(-1));
  for (const r of power) connectRow(r, 5);
  connectRow(edge, 5, 1, 2);
  for (const index of [0, 2, 3, 4, 5]) connectRow(power[index], 1, 2);
  const rawPoles = power[1].slice(0, -1);
  connectRow(rawPoles, 1);
  wire(reader, 1, rawPoles[0]);

  let inletStart = 3.5;
  for (const [index, { item, cap, injectors }] of raw.entries()) {
    const y = -1.5 - 2 * index;
    const x = inletStart;
    inletStart += injectors + 1;
    for (let current = 0.5; current < x; current++) belt(current, y, east);
    for (let current = y; current < -1.5; current++) belt(x, current, south);
    for (let point = x; point < x + injectors; point++) {
      belt(point, -1.5, east);
      const inlet = arm(point, -0.5, north, { ...gate(item, '<', cap), ...filter(item) });
      wire(inlet, 1, shortestPole(rawPoles, point));
      const supplyPole = shortestPole(power[0], point);
      if (Math.abs(supplyPole.position.x - point) === 4) wire(pole(point, 1.5), 5, supplyPole);
    }
    ports.push({ role: 'input', item, itemsPerMinute: 500, position: { x: 0.5, y }, direction: east });
  }

  for (const [index, { item, recipe, maxOnBelt }] of intermediates.entries()) {
    const x = slotX(index);
    let returnArm;
    if (recipe === 'stone-brick') {
      add('steel-furnace', x + 0.5, 3, {}, 2, 2);
      arm(x, 1.5, north, filter('stone'));
      arm(x + 1, 1.5, north, filter('coal'));
      returnArm = arm(x, 4.5, north, gate(item, '<', maxOnBelt), 'long-handed-inserter');
    } else {
      arm(x - 1, 1.5, north);
      if (wideIntakes.has(item)) arm(x, 1.5, north);
      add('assembling-machine-2', x, 3.5, { recipe }, 3, 3);
      returnArm = arm(x + 1, 1.5, south, gate(item, '<', maxOnBelt));
    }
    wire(returnArm, 1, shortestPole(rawPoles, x));
  }

  // Several high-use intermediates enter again near the later pickup rows.
  const localSuppliers = [
    [1, slots - 1, 'copper-cable'],
    [1, slots - 2, 'electronic-circuit'],
    [2, slots - 2, 'copper-cable'],
    [2, slots - 1, 'electronic-circuit'],
    [3, slots - 1, 'iron-gear-wheel'],
    [3, slots - 2, 'engine-unit'],
  ];
  const parts = new Map(intermediates.map((entry) => [entry.item, entry]));
  for (const [row, slot, item] of localSuppliers) {
    const part = parts.get(item);
    const x = slotX(slot);
    if (!part || stockRows[row].some((entry) => entry.x === x)) continue;
    const y = workRows[row];
    const source = entities.find((entity) =>
      entity.name === 'fast-transport-belt' && entity.position.x === x + 1 && entity.position.y === transportRows[row]);
    Object.assign(source, readerSettings);
    arm(x - 1, y - 2, north);
    arm(x, y - 2, north);
    add('assembling-machine-2', x, y, { recipe: part.recipe }, 3, 3);
    wire(arm(x + 1, y - 2, south, gate(item, '<', part.maxOnBelt)), 1, source);
  }

  for (const [row, deliveriesAtRow] of stockRows.entries()) {
    const y = workRows[row];
    const side = row === 0 ? -1 : 1;
    const direction = row === 0 ? south : north;
    const poles = power[[0, 2, 3, 4][row]];
    for (const { x, item, recipe, stackSize, technologies, section, manual } of deliveriesAtRow) {
      const nearest = shortestPole(poles, x);
      const intakeY = y - 2 * side;
      const intake = { control_behavior: condition(item, '>', 0) };
      const furnace = recipe === 'stone-brick';
      if (furnace) {
        wire(arm(x, intakeY, direction, { ...intake, ...filter('stone') }), 1, nearest);
        wire(arm(x + 1, intakeY, direction, { ...intake, ...filter('coal') }), 1, nearest);
        add('steel-furnace', x + 0.5, y - 0.5 * side, {}, 2, 2);
      } else {
        wire(arm(x, intakeY, direction, intake), 1, nearest);
        add('assembling-machine-2', x, y, { recipe }, 3, 3);
      }
      const behindMachine = furnace ? 1 : 2;
      const loader = arm(x, y + behindMachine * side, direction, gate(item, '>', 0));
      const chest = add('steel-chest', x, y + (behindMachine + 1) * side);
      wire(chest, 2, nearest);
      wire(loader, 1, nearest);
      outputs.push({ item, position: chest.position, stackSize, defaultStacks: 1, technologies, section, ...(manual ? { manual: true } : {}) });
      if (manual) {
        wire(arm(x + 2, y + 1, east, { ...intake, ...filter(manual.item) }), 1, nearest);
        const supply = add('steel-chest', x + 3, y + 1);
        wire(pole(x + 3, y + 2), 5, nearest);
        manualInputs.push({ ...manual, feeds: item, position: supply.position });
      }
    }
  }

  function arithmetic(x, factor) {
    return add('arithmetic-combinator', x, 34, {
      direction: north,
      control_behavior: { arithmetic_conditions: {
        first_signal: each, operation: '*', second_constant: factor, output_signal: each,
      } },
    }, 1, 2);
  }
  const controlBus = power.at(-1);
  for (const [index, [stackSize, items]] of groups.entries()) {
    const x = slotX(index);
    const setting = add('constant-combinator', x, 36.5, {
      direction: north,
      control_behavior: { sections: { sections: [{
        index: 1,
        filters: items.map((name, i) => ({ index: i + 1, name, quality: 'normal', comparator: '=', count: 1 })),
      }] } },
    });
    const multiplier = arithmetic(x, stackSize);
    wire(setting, 1, multiplier, 1);
    wire(multiplier, 3, shortestPole(controlBus, x), 1);
    controls.push({ stackSize, position: setting.position, items });
  }
  const subtract = arithmetic(slotX(groups.length), -1);
  const busPole = shortestPole(controlBus, subtract.position.x);
  wire(busPole, 2, subtract, 2);
  wire(subtract, 3, busPole, 1);
  ports.push({ role: 'power', position: power[0][0].position });
  return { entities, wires, ports, outputs, controls, manualInputs, reader: reader.position };
}
