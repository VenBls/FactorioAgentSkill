import { Builder, east, north, south, west } from '../../industries/builder.mjs';
import { createPowerPlan } from '../../power.mjs';
import { createRouter } from '../../routing.mjs';
import { buildMallPlan } from '../../mall/plan.mjs';
import { items, recipes } from '../../../m01-mall/recipes.mjs';

const plan = new Map(buildMallPlan().processes.map(row => [row.item, row]));
const pairs = [
  ['iron-plate', 'copper-plate'], ['steel-plate', 'stone'], ['electronic-circuit', 'advanced-circuit'],
  ['stone-brick', 'coal'], ['plastic-bar', 'processing-unit'], ['wood', 'iron-ore'],
];
const rows = [
  { id: 'gears-transport', item: 'iron-gear-wheel', count: 4 },
  { id: 'gears-machines', item: 'iron-gear-wheel', count: 3 },
  { id: 'copper-cable', count: 1 },
  { id: 'iron-stick', count: 1 },
  { id: 'transport-belt', count: 2, floor: 200, gear: 'gears-transport' },
  { id: 'fast-transport-belt', count: 2, gear: 'gears-transport' },
  { id: 'underground-belt', count: 1, floor: 20 },
  { id: 'fast-underground-belt', count: 1, gear: 'gears-transport' },
  { id: 'splitter', count: 1, floor: 20 },
  { id: 'fast-splitter', count: 1, gear: 'gears-transport' },
  { id: 'rail', count: 2 }, { id: 'rail-signal', count: 1 }, { id: 'rail-chain-signal', count: 1 },
  { id: 'inserter', count: 1, floor: 30 }, { id: 'long-handed-inserter', count: 1 },
  { id: 'fast-inserter', count: 1, floor: 40 }, { id: 'bulk-inserter', count: 1 },
  { id: 'assembling-machine-1', count: 1, floor: 20 }, { id: 'assembling-machine-2', count: 1 },
  { id: 'electric-mining-drill', count: 1 }, { id: 'steel-furnace', count: 1 }, { id: 'stone-furnace', count: 1 },
  { id: 'steel-chest', count: 1 }, { id: 'pipe', count: 2, floor: 100 }, { id: 'pipe-to-ground', count: 1 },
  { id: 'medium-electric-pole', count: 1 }, { id: 'big-electric-pole', count: 1 }, { id: 'stone-wall', count: 1 },
];
const reserves = new Map(Object.entries({
  'transport-belt': 20, 'fast-transport-belt': 20, 'underground-belt': 20, 'fast-underground-belt': 20,
  splitter: 20, 'fast-splitter': 20, rail: 20, 'rail-signal': 20, 'rail-chain-signal': 20,
  inserter: 6, 'long-handed-inserter': 8, 'fast-inserter': 10, 'bulk-inserter': 10,
  'assembling-machine-1': 4, 'assembling-machine-2': 10, 'electric-mining-drill': 10,
  'steel-furnace': 10, 'stone-furnace': 10, 'steel-chest': 10, pipe: 12, 'pipe-to-ground': 8,
  'medium-electric-pole': 10, 'big-electric-pole': 10, 'stone-wall': 12,
}));
const transport = new Set(['gears-transport', 'transport-belt', 'fast-transport-belt',
  'underground-belt', 'fast-underground-belt', 'splitter', 'fast-splitter']);
const ironBudget = {
  'assembling-machine-1': 112, 'electric-mining-drill': 80, pipe: 50, 'rail-signal': 50, 'rail-chain-signal': 40,
  'pipe-to-ground': 34, inserter: 28, 'fast-inserter': 28, 'long-handed-inserter': 18, 'iron-stick': 110,
};
const steadyIronBudget = {
  'assembling-machine-1': 126, 'electric-mining-drill': 70, pipe: 54, 'rail-signal': 36, 'rail-chain-signal': 36,
  'pipe-to-ground': 24, inserter: 28, 'fast-inserter': 32, 'long-handed-inserter': 12, 'iron-stick': 70,
};
const steadyStock = { pipe: 4, rail: 8 };

// Serve the high-frequency work first when rail arrivals replenish the bus in bursts.
// Each value estimates the simultaneous per-minute input that the branch should receive.
const transportGearOrder = ['fast-transport-belt', 'transport-belt', 'fast-underground-belt', 'fast-splitter'];
const machineryGearOrder = ['bulk-inserter', 'inserter', 'long-handed-inserter',
  'assembling-machine-1', 'assembling-machine-2', 'electric-mining-drill'];
const intermittentBudgets = {
  'steel-plate': { rail: 13, 'steel-chest': 8, 'steel-furnace': 6, 'big-electric-pole': 5,
    'medium-electric-pole': 2, 'assembling-machine-2': 2, '': 2 },
  'electronic-circuit': { 'bulk-inserter': 15, 'fast-splitter': 10, splitter: 10, inserter: 12,
    'fast-inserter': 4, 'assembling-machine-1': 6, 'assembling-machine-2': 3, 'electric-mining-drill': 3,
    'rail-signal': 1, 'rail-chain-signal': 1, '': 6 },
  'gears-machines': { 'bulk-inserter': 15, inserter: 12, 'assembling-machine-1': 10,
    'assembling-machine-2': 5, 'electric-mining-drill': 12, 'long-handed-inserter': 1 },
};
const intermittentFloors = { 'underground-belt': 4, splitter: 3, inserter: 8, 'fast-inserter': 4,
  'assembling-machine-1': 2, pipe: 24 };
const intermediateLogisticsFloors = { 'transport-belt': 16, 'underground-belt': 4, splitter: 2, inserter: 4 };
const intermittentCatalogTargets = { 'electronic-circuit': 48, 'advanced-circuit': 8,
  'processing-unit': 20, 'steel-plate': 56, 'plastic-bar': 24 };
const sharedUpgrades = new Set(['transport-belt', 'underground-belt', 'splitter', 'fast-inserter', 'assembling-machine-1']);

const port = (item, position, direction) => ({ item, medium: 'belt', position, direction });

export function buildHybridMall({ steadyLogistics = false, tier2Logistics = steadyLogistics, intermittentSupply = tier2Logistics,
  splitUpgrades = tier2Logistics } = {}) {
  if (splitUpgrades && !intermittentSupply) throw Error('Shared upgrades require the intermittent supply layout');
  if (tier2Logistics && !splitUpgrades) throw Error('Tier 2 logistics requires shared upgrades');
  if (steadyLogistics && !tier2Logistics) throw Error('Steady logistics requires tier 2 logistics');
  const b = new Builder();
  const machines = [], records = [], buffers = [], solidInputs = [], busLanes = [];
  const consumers = new Map();
  const sources = new Map();
  const sourceNames = new Map(rows.map(row => [row.id, row.item ?? row.id]));
  const keyItems = new Set(pairs.flat());
  const downstream = new Set(rows.flatMap(row => plan.get(row.item ?? row.id).ingredients.map(ingredient =>
    ingredient.name === 'iron-gear-wheel' ? row.gear ?? 'gears-machines' : ingredient.name)));
  const wasRouted = new Set();

  function arm(x, y, direction, options = {}) {
    return b.tile('fast-inserter', x, y, { direction, ...options });
  }
  function wire(first, lead, second, terminal = lead) {
    b.wires.push([first.entity_number, lead, second.entity_number, terminal]);
  }
  function loadPort(x, y, item) {
    return port(item, b.belt(x, y, east).position, east);
  }
  function addConsumer(id, destination, weight = 1, requester = '') {
    if (!consumers.has(id)) consumers.set(id, []);
    consumers.get(id).push({ destination, requester, weight });
  }
  function sideFeed(y, x, ingredients, requester) {
    if (!ingredients.length) return;
    for (const [index, ingredient] of ingredients.entries()) {
      const offset = index === 0 ? -2 : 2;
      b.belts(x, y + offset, x + 5, y + offset, east, index === 0 ? south : north);
      b.belt(x + 5, y + offset / 2, index === 0 ? south : north);
      const budget = steadyLogistics ? steadyIronBudget : ironBudget;
      const expected = ingredient.id === 'iron-plate-secondary' ? budget[requester] ?? ingredient.amount : ingredient.amount;
      addConsumer(ingredient.id, port(ingredient.name, { x: x + 0.5, y: y + offset + 0.5 }, east), expected, requester);
    }
    b.belts(x + 5, y, x + 6, y, east);
  }
  const links = [];
  let extraIron, smelterPlates;
  function fourToThree(x, y, item) {
    const entrance = loadPort(x - 1, y, item);
    for (let stage = 0; stage < 3; stage++) {
      b.add('fast-splitter', x + stage * 2 + 0.5, y + stage + 1, { direction: east }, 1, 2);
      if (stage < 2) b.belt(x + stage * 2 + 1, y + stage + 1, east);
    }
    b.belts(x + 1, y, x + 5, y, east);
    const major = loadPort(x + 6, y, item);
    b.belts(x + 3, y + 1, x + 10, y + 1, east);
    b.belts(x + 5, y + 2, x + 8, y + 2, east, north);
    const minor = loadPort(x + 11, y + 1, item);
    b.belts(x + 5, y + 3, x + 6, y + 3, east, south);
    b.belts(x + 6, y + 4, x - 2, y + 4, west, north);
    b.belts(x - 2, y + 3, x - 2, y + 1, north, east);
    b.belt(x - 1, y + 1, east);
    return { entrance, major, minor };
  }
  function mixedInput(index, itemA, itemB, initial = true) {
    const y = initial ? 4 + index * 12 : 114;
    const x = initial ? 0 : 10;
    for (const [slot, item] of [itemA, itemB].entries()) {
      const dy = slot === 0 ? -2 : 2;
      const direction = slot === 0 ? south : north;
      const entry = { x: x + 0.5, y: y + dy + 0.5 };
      if (index === 0 && slot === 0) {
        b.belts(0, y + dy, 1, y + dy, east);
        b.add('fast-splitter', 2.5, y + dy + 1, { direction: east }, 1, 2);
        b.belt(3, y + dy + 1, east);
        extraIron = port(item, b.belt(4, y + dy + 1, south).position, south);
        b.belts(3, y + dy, 5, y + dy, east, direction);
      } else {
        b.belts(x, y + dy, x + 5, y + dy, east, direction);
      }
      b.belt(x + 5, y + Math.sign(dy), direction);
      if (initial) solidInputs.push({ item, position: entry, direction: east, entryFrom: west,
        capacityPerSecond: item === 'iron-plate' ? 30 : 15, bus: index + 1 });
      else if (slot === 0) {
        if (!steadyLogistics) links.push({ source: extraIron, destination: port(item, entry, east) });
        else {
          const plateSplit = fourToThree(8, 119, item);
          sources.set('iron-plate-machinery', plateSplit.major);
          links.push({ source: extraIron, destination: plateSplit.entrance },
            { source: plateSplit.minor, destination: port(item, entry, east) });
        }
      }
      else addConsumer(item, port(item, entry, east));
    }
    b.belts(x + 5, y, x + 26, y, east);
    const filter = b.add('fast-splitter', x + 27.5, y + 1, { direction: east, output_priority: 'right', filter: itemB }, 1, 2);
    let outA = loadPort(x + 28, y, itemA);
    if (steadyLogistics && !initial) {
      // The coal outlet needs its first exit tile. Add local plates on the other lane of the iron belt.
      b.belts(x + 29, y, x + 30, y, east);
      smelterPlates = port('iron-plate', b.belt(x + 30, y + 1, north).position, north);
      outA = loadPort(x + 31, y, itemA);
    }
    const outB = loadPort(x + 28, y + 1, itemB);
    const suffix = initial ? '' : '-secondary';
    sources.set(itemA + suffix, outA);
    sources.set(itemB + suffix, outB);
    busLanes.push({ belt: index + 1, items: [itemA, itemB], sample: { x: x + 12.5, y: y + 0.5 },
      filter: filter.position, capacityPerLanePerSecond: 15 });
  }
  pairs.forEach(([a, b], index) => mixedInput(index, a, b));
  mixedInput(pairs.length, 'iron-plate', 'coal', false);

  if (steadyLogistics) {
    const startY = 136;
    const lastY = startY + 15;
    b.belts(25, startY - 2, 25, lastY, south);
    b.belts(31, lastY, 31, startY - 2, north);
    for (let y = startY; y <= lastY; y += 5) {
      arm(26, y, west);
      b.add('electric-furnace', 28.5, y + 0.5, {}, 3, 3);
      arm(30, y, west);
    }
    const ore = port('iron-ore', { x: 25.5, y: startY - 1.5 }, south);
    const plates = port('iron-plate', { x: 31.5, y: startY - 1.5 }, north);
    addConsumer('iron-ore', ore, 150, 'supplemental-iron-plate');
    links.push({ source: plates, destination: smelterPlates });
  }

  function upgradeHandoff(final, y, product, floor, chest) {
    const started = { type: 'virtual', name: 'signal-L' };
    const gate = b.tile('fast-transport-belt', final, y + 10, { direction: east, control_behavior: {
      circuit_read_hand_contents: false, circuit_contents_read_mode: 0, circuit_enabled: true,
      circuit_condition: { first_signal: started, comparator: '>', constant: 0 },
    } });
    const memory = b.add('decider-combinator', final + 3.5, y + 12, { direction: north, control_behavior: {
      decider_conditions: { conditions: [
        { first_signal: { name: product, type: 'item' }, comparator: '≥', constant: floor },
        { first_signal: started, comparator: '>', constant: 0, compare_type: 'or' },
      ], outputs: [{ signal: started, copy_count_from_input: false, constant: 1 }] },
    } }, 1, 2);
    wire(chest, 1, memory, 1);
    wire(memory, 4, memory, 2);
    wire(memory, 4, gate, 2);
    b.belts(final + 1, y + 10, final + 3, y + 10, east, north);
    b.belt(final + 3, y + 9, east);
    return { gate: gate.position, memory: memory.position };
  }

  function productionRow(row, x, y) {
    const product = row.item ?? row.id;
    const details = plan.get(product);
    const ironSource = steadyLogistics && row.id === 'gears-machines' ? 'iron-plate-machinery' : 'iron-plate-secondary';
    const ingredients = details.ingredients.map(ingredient => ({
      ...ingredient, id: ingredient.name === 'iron-gear-wheel' ? row.gear ?? 'gears-machines'
        : ingredient.name === 'iron-plate' && !transport.has(row.id) ? ironSource : ingredient.name,
    }));
    if (ingredients.length > 4 || ingredients.some(entry => entry.type !== 'item')) throw Error('Only four solid inputs fit ' + row.id);
    const top = ingredients.slice(0, 2);
    const bottom = ingredients.slice(2);
    const count = tier2Logistics && reserves.has(product) ? 1 : row.count;
    // Preserve chest and belt endpoint grid positions when reducing finished-product machines.
    const final = x + 15 + (row.count - 1) * 5;
    let craftingSpeedPerMinute = 0;
    sideFeed(y, x, top, row.id);
    sideFeed(y + 6, x, bottom, row.id);
    if (top.length) b.belts(x + 7, y, final, y, east);
    if (bottom.length) b.belts(x + 7, y + 6, final, y + 6, east);
    for (let n = 0; n < count; n++) {
      const a = x + 9 + 5 * n;
      // This gear group caps at 240/min, leaving the rest of the iron for finished products.
      const machine = steadyLogistics && row.id === 'gears-machines' && n === 2 ? 'assembling-machine-1' : details.machine;
      const entity = b.add(machine, a + 0.5, y + 3.5, { recipe: details.recipe }, 3, 3);
      machines.push({ item: product, key: row.id, recipe: details.recipe, name: machine, position: entity.position });
      craftingSpeedPerMinute += machine === 'assembling-machine-1' ? 30 : 45;
      for (const offset of [-1, 0, 1]) {
        if (top.length) arm(a + offset, y + 1, north);
        if (bottom.length) arm(a + offset, y + 5, south);
        arm(a + 2, y + 3 + offset, west);
      }
      b.belts(a + 3, y + 2, a + 3, y + 4, south);
      if (bottom.length) b.beltTunnel(a + 3, y + 5, y + 7);
      else b.belts(a + 3, y + 5, a + 3, y + 7, south);
      b.belt(a + 3, y + 8, south);
    }
    const privateFloor = tier2Logistics ? intermediateLogisticsFloors[row.id] : undefined;
    const pickup = reserves.has(product) && privateFloor === undefined;
    const sharing = splitUpgrades && pickup && (sharedUpgrades.has(row.id) || (steadyLogistics && row.id === 'pipe'));
    // One blue arm cannot export all four gear assemblers' output through the buffer.
    const gearBypass = steadyLogistics && row.id === 'gears-transport';
    b.belts(x + 12, y + 9, sharing || gearBypass ? final - 2 : final, y + 9, east);
    if (sharing || gearBypass) {
      b.add('fast-splitter', final - 0.5, y + 10, { direction: east }, 1, 2);
      b.belt(final, y + 9, east);
    }
    if (gearBypass) b.belts(final, y + 10, final + 4, y + 10, east, north);
    const inArm = arm(final + 1, y + 9, west);
    const stacks = (steadyLogistics ? steadyStock[product] : undefined) ?? reserves.get(product) ?? 8;
    const quantity = stacks * items[product].stackSize;
    const chest = b.tile(pickup ? 'passive-provider-chest' : 'steel-chest', final + 2, y + 9);
    inArm.control_behavior = { circuit_enabled: true, circuit_condition: { first_signal: { name: product },
      comparator: '<', constant: quantity } };
    wire(inArm, 1, chest);
    const floor = privateFloor ?? (intermittentSupply ? intermittentFloors[row.id] : undefined) ?? row.floor ?? 0;
    let handoff;
    if (sharing) {
      handoff = upgradeHandoff(final, y, product, floor, chest);
      sources.set(row.id, loadPort(final + 4, y + 9, product));
    } else if (downstream.has(row.id)) {
      const outArm = arm(final + 3, y + 9, west, { control_behavior: {
        circuit_enabled: true, circuit_condition: { first_signal: { name: product }, comparator: '>', constant: floor },
      } });
      wire(outArm, 1, chest);
      sources.set(row.id, loadPort(final + 4, y + 9, product));
    }
    records.push({ key: row.id, item: product, machineCount: count, recipe: details.recipe,
      stock: chest.position, quotaInserter: inArm.position, pickup, ...(privateFloor !== undefined && { internalOnly: true }), pickupFloor: floor,
      maxCount: quantity, stackSize: items[product].stackSize, ...(handoff && { handoff }),
      rate: (details.amount ?? recipes[details.recipe].products[0].amount) * craftingSpeedPerMinute /
        (recipes[details.recipe].seconds ?? 0.5) });
  }
  // Keep the transport and machinery trees concentrated in separate columns. Rows may be extended independently.
  for (const [index, row] of rows.entries()) {
    const column = [0, 4, 5, 6, 7, 8, 9].includes(index) ? 0
      : [1, 13, 14, 15, 16, 17, 18, 19].includes(index) ? 1 : 2;
    const prior = rows.slice(0, index).filter((_, j) => {
      return ([0, 4, 5, 6, 7, 8, 9].includes(j) ? 0 : [1, 13, 14, 15, 16, 17, 18, 19].includes(j) ? 1 : 2) === column;
    }).length;
    productionRow(row, 72 + column * 63, 8 + prior * 13);
  }

  function provider(x, y, item) {
    const input = loadPort(x, y, item);
    const feeder = arm(x + 1, y, west);
    const chest = b.tile('passive-provider-chest', x + 2, y, { bar: 20 });
    const target = steadyLogistics && item === 'iron-plate' ? 80
      : intermittentSupply ? intermittentCatalogTargets[item] : undefined;
    if (target !== undefined) {
      feeder.control_behavior = { circuit_enabled: true, circuit_condition: { first_signal: { name: item },
        comparator: '<', constant: target } };
      wire(feeder, 1, chest);
    }
    buffers.push({ item, position: chest.position, inlet: input.position, stacks: 20,
      ...(target === undefined ? {} : { target }) });
    return input;
  }
  pairs.flat().forEach((item, i) => addConsumer(item === 'coal' || item === 'iron-plate' ? item + '-secondary' : item,
    provider(10 + (i % 2) * 9, 84 + Math.floor(i / 2) * 3, item)));
  function fan(source, sinks) {
    const { x, y } = { x: source.position.x - 0.5, y: source.position.y - 0.5 };
    let from = source;
    for (const [index, sink] of sinks.entries()) {
      if (index === sinks.length - 1) {
        links.push({ source: from, destination: sink.destination });
        continue;
      }
      // For the second raw material, spread its fan on the opposite side of the first raw fan.
      const side = (x === 28 && y % 12 === 5) || (x === 38 && y === 115) ? 1 : -1;
      const left = x + 1 + index * 3;
      b.add('fast-splitter', left + 0.5, y + 0.5 + side / 2, { direction: east }, 1, 2);
      b.belt(left + 1, y + side, east);
      const branch = b.belt(left + 2, y + side, side === 1 ? south : north);
      links.push({ source: port(source.item, branch.position, side === 1 ? south : north), destination: sink.destination });
      b.belts(left + 1, y, left + 2, y, east);
      from = port(source.item, { x: left + 2.5, y: y + 0.5 }, east);
    }
  }
  const panels = {
    'iron-plate': [40, 8], 'iron-plate-secondary': [42, 128],
    'gears-transport': [41, 34], 'gears-machines': [42, 168],
    'electronic-circuit': [41, 66], 'steel-plate': [101, 113],
    ...(steadyLogistics && { 'iron-stick': [168, 137], inserter: [142, 127] }),
  };
  function distribute(id, source, targets) {
    if (!panels[id] || targets.length < 2) return fan(source, targets);
    const [x0, y0] = panels[id];
    const transportGears = intermittentSupply && id === 'gears-transport';
    const machineryGears = splitUpgrades && id === 'gears-machines';
    const budget = intermittentSupply ? intermittentBudgets[id] : undefined;
    const weight = (target) => budget?.[target.requester] ?? target.weight;
    if (transportGears) {
      targets.sort((a, b) => transportGearOrder.indexOf(a.requester) - transportGearOrder.indexOf(b.requester));
    }
    if (machineryGears) {
      targets.sort((a, b) => machineryGearOrder.indexOf(a.requester) - machineryGearOrder.indexOf(b.requester));
    } else if (budget) targets.sort((a, b) => weight(b) - weight(a));
    const special = id === 'iron-plate' || (id === 'iron-plate-secondary' && !steadyLogistics);
    const maker = special ? targets.findIndex(target => target.requester.startsWith('gears-')) : -1;
    if (maker > 0) targets.unshift(...targets.splice(maker, 1));
    if (id === 'iron-plate-secondary') {
      const start = steadyLogistics ? 0 : 1;
      targets.splice(start, targets.length - start, ...targets.slice(start).toSorted((a, b) => b.weight - a.weight));
    }
    // Two equal splits with the final quarter recirculated give the branches two thirds and one third.
    function twoToOne(x, y) {
      const entrance = loadPort(x - 1, y, source.item);
      b.add('fast-splitter', x + 0.5, y + 1, { direction: east }, 1, 2);
      b.belts(x + 1, y, x + 5, y, east);
      const major = loadPort(x + 6, y, source.item);
      b.belt(x + 1, y + 1, east);
      b.add('fast-splitter', x + 2.5, y + 2, { direction: east }, 1, 2);
      const minor = loadPort(x + 3, y + 1, source.item);
      b.belts(x + 3, y + 2, x + 4, y + 2, east, south);
      b.belts(x + 4, y + 3, x - 2, y + 3, west, north);
      b.belt(x - 2, y + 2, north);
      b.belts(x - 2, y + 1, x - 1, y + 1, east);
      return { entrance, major, minor };
    }

    // Return the final eighth to the splitter input. The miner takes four shares and both signals share three.
    function greenMinerRatio(x, first, last) {
      const { entrance, major, minor } = fourToThree(57, 101, source.item);
      links.push({ source: major, destination: targets[first].destination },
        { source: minor, destination: partition(x + 4, first + 1, last) });
      return entrance;
    }

    // Recombine one of the second splitter outputs onto the larger output lane.
    function threeToOne(x, y) {
      const entrance = loadPort(x - 1, y, source.item);
      b.add('fast-splitter', x + 0.5, y + 1, { direction: east }, 1, 2);
      b.belts(x + 1, y, x + 6, y, east);
      const major = loadPort(x + 7, y, source.item);
      b.belt(x + 1, y + 1, east);
      b.add('fast-splitter', x + 2.5, y + 2, { direction: east }, 1, 2);
      b.belts(x + 3, y + 1, x + 5, y + 1, east, north);
      const minor = loadPort(x + 3, y + 2, source.item);
      return { entrance, major, minor };
    }

    function partition(x, first, last, root = false) {
      if (splitUpgrades && id === 'electronic-circuit' && last - first === 2 &&
          targets[first].requester === 'electric-mining-drill' &&
          targets.slice(first + 1, last + 1).every(target => target.requester.startsWith('rail-'))) {
        return greenMinerRatio(x, first, last);
      }
      if (splitUpgrades && root && id === 'iron-plate') {
        const y = y0 + first * 3 + 1;
        let ironSplit;
        if (steadyLogistics) {
          const entrance = loadPort(x - 1, y, source.item);
          b.add('fast-splitter', x + 0.5, y + 1, { direction: east, output_priority: 'left' }, 1, 2);
          const major = loadPort(x + 1, y, source.item);
          const minor = loadPort(x + 1, y + 1, source.item);
          ironSplit = { entrance, major, minor };
        } else ironSplit = (tier2Logistics ? threeToOne : twoToOne)(x, y);
        const { entrance, major, minor } = ironSplit;
        links.push({ source: major, destination: targets[first].destination },
          { source: minor, destination: partition(x + 10, first + 1, last) });
        return entrance;
      }
      if (splitUpgrades && transportGears && first === 2 && last === 3) {
        const { entrance, major, minor } = twoToOne(x, y0 + first * 3 + 1);
        links.push({ source: major, destination: targets[first].destination },
          { source: minor, destination: targets[last].destination });
        return entrance;
      }
      if (first === last) {
        const output = loadPort(x, y0 + first * 3, source.item);
        links.push({ source: output, destination: targets[first].destination });
        return output;
      }
      const isolateFirst = (root && special) || (transportGears && (root || first === 1));
      let middle = machineryGears ? first + (root && !steadyLogistics ? 2 : 0) : isolateFirst ? first : (first + last) >> 1;
      if (!machineryGears && (budget || ((!root || steadyLogistics) && id === 'iron-plate-secondary'))) {
        const total = targets.slice(first, last + 1).reduce((sum, target) => sum + weight(target), 0);
        let bestError = Infinity;
        let side = 0;
        for (let i = first; i < last; i++) {
          side += weight(targets[i]);
          const error = Math.abs(total - side * 2);
          if (error > bestError || (!budget && error === bestError)) break;
          bestError = error;
          middle = i;
        }
      }
      const y = y0 + middle * 3 + 1;
      const entrance = loadPort(x - 1, y, source.item);
      b.add('fast-splitter', x + 0.5, y + 1, { direction: east }, 1, 2);
      const childX = x + (budget ? 4 : 6);
      for (const [section, from] of [
        [partition(childX, first, middle), y],
        [partition(childX, middle + 1, last), y + 1],
      ]) {
        const to = section.position.y - 0.5;
        const turn = to > from ? south : north;
        b.belt(x + 1, from, east);
        if (to === from) b.belt(x + 2, from, east);
        else b.belts(x + 2, from, x + 2, to, turn, east);
        if (x + 3 <= section.position.x - 1.5) b.belts(x + 3, to, section.position.x - 1.5, to, east);
      }
      return entrance;
    }
    if (id === 'inserter') {
      const arms = twoToOne(x0, y0);
      links.push({ source, destination: arms.entrance },
        { source: arms.major, destination: targets.find(({ requester }) => requester === 'fast-inserter').destination },
        { source: arms.minor, destination: targets.find(({ requester }) => requester === 'long-handed-inserter').destination });
    } else if (id === 'iron-stick') {
      const polesFeed = twoToOne(x0, y0);
      const poles = twoToOne(x0 + 12, y0);
      links.push({ source, destination: polesFeed.entrance },
        { source: polesFeed.major, destination: poles.entrance },
        { source: polesFeed.minor, destination: targets.find(({ requester }) => requester === 'rail').destination },
        { source: poles.major, destination: targets.find(({ requester }) => requester === 'big-electric-pole').destination },
        { source: poles.minor, destination: targets.find(({ requester }) => requester === 'medium-electric-pole').destination });
    } else if (steadyLogistics && machineryGears) {
      const y = y0 + 1;
      const entrance = loadPort(x0 - 1, y, source.item);
      b.add('fast-splitter', x0 + 0.5, y + 1, { direction: east }, 1, 2);
      const armGears = loadPort(x0 + 1, y, source.item);
      const machineGears = loadPort(x0 + 1, y + 1, source.item);
      const inserters = threeToOne(x0 + 8, y);
      const basicArms = twoToOne(x0 + 19, y);
      links.push({ source, destination: entrance },
        { source: armGears, destination: inserters.entrance },
        { source: inserters.major, destination: targets[0].destination },
        { source: inserters.minor, destination: basicArms.entrance },
        { source: basicArms.major, destination: targets[1].destination },
        { source: basicArms.minor, destination: targets[2].destination },
        { source: machineGears, destination: partition(x0 + 8, 3, 5) });
    } else if (tier2Logistics && transportGears) {
      const top = y0 + 1;
      const entrance = loadPort(x0 - 1, top, source.item);
      b.add('fast-splitter', x0 + 0.5, top + 1, { direction: east }, 1, 2);
      const beltsBranch = loadPort(x0 + 1, top, source.item);
      const remainder = loadPort(x0 + 1, top + 1, source.item);
      const belts = steadyLogistics ? threeToOne(x0 + 8, y0 + 1) : twoToOne(x0 + 8, y0 + 7);
      const fittings = twoToOne(x0 + 19, y0 + 7);
      links.push({ source, destination: entrance });
      if (steadyLogistics) {
        // Half of 360 gears/min feeds the fittings: 120 for underground belts and 60 for splitters.
        links.push({ source: beltsBranch, destination: belts.entrance },
          { source: remainder, destination: fittings.entrance },
          { source: belts.major, destination: targets[0].destination },
          { source: belts.minor, destination: targets[1].destination });
      } else {
        links.push({ source: beltsBranch, destination: targets[0].destination },
          { source: remainder, destination: belts.entrance },
          { source: belts.minor, destination: targets[1].destination },
          { source: belts.major, destination: fittings.entrance });
      }
      links.push(
        { source: fittings.major, destination: targets[2].destination },
        { source: fittings.minor, destination: targets[3].destination });
    } else links.push({ source, destination: partition(x0, 0, targets.length - 1, true) });
  }
  for (const [id, requesters] of consumers) {
    const source = sources.get(id);
    if (!source) throw new Error('No source for ' + id);
    const targets = requesters.slice().sort((a, b) =>
      Math.abs(a.destination.position.y - source.position.y) - Math.abs(b.destination.position.y - source.position.y));
    try { distribute(id, source, targets); } catch (error) { throw new Error('Distributor ' + id + ' failed: ' + error.message); }
    wasRouted.add(id);
  }
  if ([...sourceNames].some(([id]) => downstream.has(id) && !wasRouted.has(id))) throw Error('A declared producer was never connected');

  const length = ({ source, destination }) => Math.hypot(source.position.x - destination.position.x, source.position.y - destination.position.y);
  const order = links.toSorted((a, b) => length(b) - length(a));
  const attempts = [order, links.toSorted((a, b) => length(a) - length(b)), links];
  let seed = 473921;
  function random(max) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  }
  let router, blocked;
  for (let attempt = 0, paths = order; attempt < 80; attempt++) {
    const trial = createRouter(b.entities);
    trial.protectEndpoints(links);
    let next = 0;
    try {
      for (; next < paths.length; next++) {
        const link = paths[next];
        trial.route(link.source, link.destination);
      }
      router = trial;
      break;
    } catch (error) {
      blocked = error;
      if (process.env.FACTORIO_MALL_DEBUG) console.log(attempt, next, error.message, trial.entities.length);
      if (attempt < 2) paths = attempts[attempt + 1];
      else if (attempt % 7 === 0) {
        paths = order.slice();
        for (let index = paths.length - 1; index > 0; index--) {
          const destination = random(index + 1);
          [paths[index], paths[destination]] = [paths[destination], paths[index]];
        }
      } else if (next > 0) {
        paths = paths.slice();
        const [failed] = paths.splice(next, 1);
        paths.splice(random(Math.max(1, next / 3 | 0)), 0, failed);
      }
    }
  }
  if (!router) {
    if (process.env.FACTORIO_MALL_DEBUG) {
      for (const link of links) {
        const probe = createRouter(b.entities);
        probe.protectEndpoints(links);
        try { probe.route(link.source, link.destination); } catch(error) { console.log('unroutable alone',error.message); }
      }
    }
    throw blocked;
  }
  for (const { name, position, ...rest } of router.entities) b.add(name, position.x, position.y, rest);

  const { bounds } = b.finish({});
  const power = [], roboports = [];
  const close = (x, y, size, offsets) => offsets.find(([dx, dy]) => Array.from({ length: size }, (_, a) =>
    Array.from({ length: size }, (_, i) => [x + dx - size / 2 + a, y + dy - size / 2 + i]))
    .flat().every(([a, c]) => !b.occupied.has(a + ',' + c)));
  const offsets = [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [1, 1], [-1, -1], [-1, 1], [1, -1],
    [0, -2], [0, 2], [-2, 0], [2, 0], [0, -3], [0, 3], [-3, 0], [3, 0]];
  const candidates = Array.from({ length: 17 }, (_, y) =>
    Array.from({ length: 17 }, (_, x) => [x - 8, y - 8])).flat()
    .toSorted((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const within = (a, c, range) => Math.max(Math.abs(a.x - c.x), Math.abs(a.y - c.y)) <= range;
  function placeAround(name, x, y, size, choices) {
    const patch = close(x, y, size, choices);
    return patch && b.add(name, x + patch[0], y + patch[1], {}, size, size);
  }
  for (let y = 14; y < bounds.maxY + 13; y += 36) {
    for (let x = 11; x < bounds.maxX + 12; x += 36) {
      const cell = placeAround('roboport', x, y, 4, candidates);
      if (cell) roboports.push(cell.position);
    }
  }
  const pickups = b.entities.filter(({ name }) => name === 'passive-provider-chest');
  for (const { position } of pickups) {
    if (roboports.some(p => within(p, position, 24))) continue;
    const cell = placeAround('roboport', Math.floor(position.x), Math.floor(position.y), 4, candidates);
    if (!cell) throw Error('No logistics coverage for ' + JSON.stringify(position));
    roboports.push(cell.position);
  }
  for (let y = bounds.minY + 5; y < bounds.maxY + 8; y += 12) {
    for (let x = bounds.minX + 5; x < bounds.maxX + 8; x += 12) {
      const cell = placeAround('substation', x, y, 2, offsets);
      if (cell) power.push(cell);
    }
  }
  const electricalLoads = b.entities.filter(({ name }) => /assembling-machine|inserter|roboport|decider-combinator/.test(name));
  for (const { position } of electricalLoads) {
    if (power.some(row => within(row.position, position, 8.8))) continue;
    const cell = placeAround('substation', Math.floor(position.x), Math.floor(position.y), 2,
      candidates.filter(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) <= 8));
    if (!cell) throw Error('No electrical coverage for ' + JSON.stringify(position));
    power.push(cell);
  }
  const root = power.toSorted((a, c) => a.position.x - c.position.x || a.position.y - c.position.y)[0];
  const electrical = createPowerPlan(b.entities, b.wires, [root], new Set(b.occupied.keys()));
  for (const { position } of electrical.addedPoles) b.add('big-electric-pole', position.x, position.y, {}, 2, 2);
  b.wires.splice(0, b.wires.length, ...electrical.wires);
  b.power(root);
  return b.finish({ pickupCount: records.filter(row => row.pickup).length, rawMaterials: keyItems.size, busCount: busLanes.length },
    { solidInputs, busLanes, machines, outputs: records, rawProviders: buffers, roboports, power: root.position });
}
