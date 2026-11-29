import { items } from '../../m01-mall/recipes.mjs';
import { routePipeNetworks } from './pipes.mjs';
import { buildMallPlan, fluidMaterials, solidMaterials } from './plan.mjs';

const north = 0, east = 4, south = 8, west = 12;
const red = 1, green = 2, copper = 5;
const signalEach = { type: 'virtual', name: 'signal-each' };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const between = (a, b) => distance(a.position, b.position);

const stockStacks = Object.freeze({ 'logistic-robot': 2, 'construction-robot': 2 });
const wetOrder = [
  'concrete', 'refined-concrete', 'water-barrel', 'explosives', 'sulfur',
  'sulfuric-acid', 'battery', 'sulfuric-acid-barrel', 'petroleum-gas-barrel',
  'heavy-oil-barrel', 'lubricant', 'electric-engine-unit', 'lubricant-barrel', 'light-oil-barrel', 'solid-fuel',
];
const productionPriority = [
  'iron-gear-wheel', 'pipe', 'copper-cable', 'iron-stick', 'steel-chest', 'engine-unit',
  'transport-belt', 'inserter', 'underground-belt', 'flying-robot-frame', 'construction-robot', 'logistic-robot',
];
const rank = (item) => {
  const index = productionPriority.indexOf(item);
  return index === -1 ? productionPriority.length : index;
};

const slot = (name, count, index) => ({ index, name, quality: 'normal', comparator: '=', count });

function requests(ingredients) {
  return ingredients.map(({ name, amount }, index) => {
    const stack = items[name]?.stackSize ?? 100;
    // Keep shared components moving. A downstream cell should not reserve several batches of a scarce part.
    const batches = solidMaterials.includes(name) ? 2 : 1;
    const count = Math.max(amount, Math.min(batches * amount, 3 * stack));
    return slot(name, count, index + 1);
  });
}

function footprint(x, y, width, height = width) {
  const left = x - width / 2;
  const top = y - height / 2;
  if (left % 1 || top % 1) throw new Error(`Invalid half-tile placement for a ${width}×${height} footprint at ${x},${y}`);
  return Array.from({ length: width * height }, (_, i) => `${left + i % width},${top + Math.floor(i / width)}`);
}

function mallBounds(occupied) {
  const cells = [...occupied.keys()].map((cell) => cell.split(',').map(Number));
  return {
    minX: Math.min(...cells.map(([x]) => x)), minY: Math.min(...cells.map(([, y]) => y)),
    maxX: Math.max(...cells.map(([x]) => x)) + 1, maxY: Math.max(...cells.map(([, y]) => y)) + 1,
  };
}

export function buildRobotMall() {
  const plan = buildMallPlan();
  const occupied = new Map();
  const entities = [];
  const wires = [];
  const outputs = [];
  const fluidPorts = new Map();
  const controls = [];
  const machineAnchors = [];
  const solidInputs = [];
  const fluidInputs = [];
  const controlled = [];

  function add(name, x, y, settings = {}, width = 1, height = width) {
    const tiles = footprint(x, y, width, height);
    for (const tile of tiles) {
      if (occupied.has(tile)) throw new Error(`${name} overlaps ${occupied.get(tile)} at ${tile}`);
      occupied.set(tile, name);
    }
    const entity = { entity_number: entities.length + 1, name, position: { x, y }, ...settings };
    entities.push(entity);
    return entity;
  }

  function free(x, y, width = 1, height = width) {
    return footprint(x, y, width, height).every((tile) => !occupied.has(tile));
  }

  function wire(a, connector, b, other = connector) {
    wires.push([a.entity_number, connector, b.entity_number, other]);
  }

  function fluidPort(fluid, x, y) {
    if (!fluidPorts.has(fluid)) fluidPorts.set(fluid, []);
    fluidPorts.get(fluid).push({ x: Math.floor(x), y: Math.floor(y) });
  }

  const roboports = [[22, 17], [67, 17], [22, 58], [67, 58], [22, 99], [67, 99]]
    .map(([x, y]) => add('roboport', x, y, {}, 4).position);

  for (const [index, item] of solidMaterials.entries()) {
    const y = 2.5 + 2 * index;
    const inlet = add('fast-transport-belt', 0.5, y, { direction: east });
    add('fast-transport-belt', 1.5, y, { direction: east });
    add(item === 'iron-plate' ? 'bulk-inserter' : 'fast-inserter', 2.5, y, { direction: west });
    const provider = add('passive-provider-chest', 3.5, y, { bar: 20 });
    solidInputs.push({ item, position: inlet.position, direction: east, entryFrom: west, buffer: provider.position, slots: 20 });
  }

  // These two parts feed most rows. The iron buffer supplies them directly before robots distribute their output.
  const directIron = ['iron-gear-wheel', 'pipe'];
  const processByItem = new Map(plan.processes.map((entry) => [entry.item, entry]));
  maker(processByItem.get(directIron[0]), 6.5, 2.5, true, false);
  add('fast-inserter', 3.5, 1.5, { direction: south });
  for (let x = 3.5; x <= 13.5; x++) add('fast-transport-belt', x, 0.5, { direction: east });
  maker(processByItem.get(directIron[1]), 13.5, 3.5, false, false);

  for (const [index, fluid] of fluidMaterials.entries()) {
    const position = { x: 0.5, y: 28.5 + 4 * index };
    fluidPort(fluid, position.x, position.y);
    fluidInputs.push({ fluid, position, entryFrom: west, defaultTemperature: fluid === 'water' ? 15 : 25 });
  }

  const wetRows = [10.5, 25.5, 39.5];
  const wetPlans = plan.processes.filter(({ ingredients, outputType }) => outputType === 'fluid' || ingredients.some(({ type }) => type === 'fluid'));
  const wetByProduct = new Map(wetPlans.map((entry) => [entry.item, entry]));
  const wetGrid = wetRows.flatMap((y) => Array.from({ length: 5 }, (_, column) => ({ x: 14.5 + 15 * column, y })));
  for (const [index, item] of wetOrder.entries()) {
    const entry = wetByProduct.get(item);
    if (!entry) throw new Error(`Wet layout recipe ${item} is unavailable`);
    const { x, y } = wetGrid[index];
    wetByProduct.delete(item);
    maker(entry, x, y, true);
  }
  if (wetByProduct.size) throw new Error(`Unplanned wet products: ${[...wetByProduct.keys()].join(', ')}`);

  const wetSet = new Set(wetOrder);
  const dry = plan.processes.filter(({ item }) => !wetSet.has(item) && !directIron.includes(item));
  dry.sort((a, b) => rank(a.item) - rank(b.item));
  const dryCandidates = Array.from({ length: 7 }, (_, row) =>
    Array.from({ length: 16 }, (_, column) => ({ x: 10.5 + 5 * column, y: 50.5 + 8 * row }))).flat();
  let dryIndex = 0;
  for (const { x, y } of dryCandidates) {
    if (!free(x, y, 3, 7)) continue;
    if (dryIndex >= dry.length) break;
    maker(dry[dryIndex++], x, y, false);
  }
  if (dryIndex !== dry.length) throw new Error(`Only ${dryIndex}/${dry.length} dry assembler cells fit`);

  function maker(entry, x, y, horizontal, useLogistics = true) {
    const { machine, recipe, item, stackSize, ingredients, outputType, pickup } = entry;
    const entity = add(machine, x, y, { recipe }, 3);
    const solid = ingredients.filter(({ type }) => type === 'item');
    const fluid = ingredients.filter(({ type }) => type === 'fluid');
    if (fluid.length > (machine === 'chemical-plant' ? 2 : 1)) throw new Error(`Too many fluid inlets for ${recipe}`);
    for (const [index, { name }] of fluid.entries()) {
      const offset = machine === 'chemical-plant' ? (index === 0 ? -1 : 1) : 0;
      fluidPort(name, x + offset, y - 2);
    }
    const position = entity.position;
    let requester = null;
    if (solid.length) {
      if (useLogistics) {
        requester = add('requester-chest', horizontal ? x - 3 : x, horizontal ? y : y - 3,
          { request_filters: { sections: [{ index: 1, filters: requests(solid) }] } });
      }
      add('fast-inserter', horizontal ? x - 2 : x, horizontal ? y : y - 2, { direction: horizontal ? west : north });
    }
    machineAnchors.push({ item, machine, recipe, position, requester: requester?.position ?? null });
    if (outputType === 'fluid') {
      fluidPort(item, machine === 'chemical-plant' ? x - 1 : x, y + 2);
      return;
    }
    const outputX = horizontal ? x + 2 : x;
    const outputY = horizontal ? y : y + 2;
    const arm = add('fast-inserter', outputX, outputY, {
      direction: horizontal ? west : north,
      override_stack_size: 1,
      control_behavior: {
        circuit_enabled: true,
        circuit_condition: { first_signal: { name: item }, comparator: '>', constant: 0 },
      },
    });
    const output = add('passive-provider-chest', horizontal ? x + 3 : x, horizontal ? y : y + 3);
    controlled.push({ item, stackSize, output, arm });
    outputs.push({ item, recipe, stackSize, pickup, position: output.position, defaultStacks: stockStacks[item] ?? 1 });
  }

  const groupMap = new Map();
  for (const entry of controlled) {
    if (!groupMap.has(entry.stackSize)) groupMap.set(entry.stackSize, []);
    groupMap.get(entry.stackSize).push(entry.item);
  }
  const controlY = Math.max(108, Math.ceil(Math.max(...outputs.map(({ position }) => position.y))) + 6);
  const controlEntities = [];
  function multiplier(x, factor) {
    return add('arithmetic-combinator', x, controlY, {
      direction: north,
      control_behavior: { arithmetic_conditions: {
        first_signal: signalEach, operation: '*', second_constant: factor, output_signal: signalEach,
      } },
    }, 1, 2);
  }

  const grouped = [...groupMap.entries()].sort(([a], [b]) => a - b);
  for (const [index, [stackSize, names]] of grouped.entries()) {
    const x = 12.5 + 4 * index;
    const setting = add('constant-combinator', x, controlY + 2.5, {
      direction: north,
      control_behavior: { sections: { sections: [{
        index: 1,
        filters: names.map((name, i) => slot(name, stockStacks[name] ?? 1, i + 1)),
      }] } },
    });
    const compute = multiplier(x, stackSize);
    wire(setting, red, compute, 1);
    controlEntities.push(compute);
    controls.push({ stackSize, position: setting.position, items: names });
  }
  const subtract = multiplier(12.5 + 4 * grouped.length, -1);

  const substations = [];
  const candidates = [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [-1, 1], [1, -1], [1, 1],
    [-2, 0], [2, 0], [0, -2], [0, 2], [-2, -1], [-2, 1], [2, -1], [2, 1], [-2, -2], [2, 2]];
  for (let y = 5; y <= controlY + 4; y += 12) {
    for (let x = 6; x <= 91; x += 12) {
      const location = candidates.map(([dx, dy]) => [x + dx, y + dy]).find(([px, py]) => free(px, py, 2));
      if (location) substations.push(add('substation', ...location, {}, 2));
    }
  }
  const power = substations[0];
  const connected = new Set([power]);
  const remaining = substations.slice(1);
  while (remaining.length) {
    let link;
    let shortest = 18;
    for (const [index, candidate] of remaining.entries()) {
      for (const extension of connected) {
        const span = between(candidate, extension);
        if (span > shortest) continue;
        shortest = span;
        link = { candidate, extension, index };
      }
    }
    if (!link) throw new Error('Mall substations cannot form a single power and circuit network');
    connected.add(link.candidate);
    remaining.splice(link.index, 1);
    for (const connector of [copper, red, green]) wire(link.extension, connector, link.candidate);
  }

  function signalNode(entity) {
    const nearest = substations.reduce((a, b) => between(entity, a) <= between(entity, b) ? a : b);
    if (between(entity, nearest) <= 8.8) return nearest;
    const { x, y } = entity.position;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const position = { x: Math.floor(x) + dx + 0.5, y: Math.floor(y) + dy + 0.5 };
        if (!free(position.x, position.y) || distance(position, nearest.position) > 8.8) continue;
        const pole = add('medium-electric-pole', position.x, position.y);
        wire(pole, red, nearest);
        wire(pole, green, nearest);
        return pole;
      }
    }
    throw new Error(`No signal relay available for ${entity.name} @ ${x},${y}`);
  }

  for (const { arm, output } of controlled) {
    wire(arm, red, signalNode(arm));
    wire(output, green, signalNode(output));
  }
  for (const control of controlEntities) wire(control, 3, signalNode(control), red);
  wire(subtract, 2, signalNode(subtract), green);
  wire(subtract, 3, signalNode(subtract), red);

  const { pipes } = routePipeNetworks({ ports: fluidPorts, occupied, add, bounds: { minX: 0, minY: 0, maxX: 96, maxY: 46 } });
  const poweredPrototypes = new Set(['fast-inserter', 'bulk-inserter', 'chemical-plant', 'assembling-machine-2', 'roboport', 'arithmetic-combinator']);
  for (const entity of entities) {
    const within = (p, radius) => Math.abs(p.x - entity.position.x) <= radius && Math.abs(p.y - entity.position.y) <= radius;
    if (poweredPrototypes.has(entity.name) && !substations.some(({ position }) => within(position, 9))) {
      throw new Error(`${entity.name} is outside power supply at ${JSON.stringify(entity.position)}`);
    }
    if (['requester-chest', 'passive-provider-chest'].includes(entity.name) && !roboports.some((position) => within(position, 25))) {
      throw new Error(`${entity.name} is outside logistics supply at ${JSON.stringify(entity.position)}`);
    }
  }

  return { entities, wires, solidInputs, fluidInputs, outputs, controls, roboports, power: power.position,
    bounds: mallBounds(occupied), machineAnchors, pipes, plan };
}
