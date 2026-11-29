const east = 4;
const south = 8;
const west = 12;
const approach = [6, 6, 0, 0, 8, 14, 14];
const departure = [12, 12, 2, 2, 10, 4, 4];
const lanePitch = 8;
const entranceClearance = 12;
const groupGap = 14;
const wagonCount = 4;
const travel = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];

export const serviceStationNames = Object.freeze({
  waiting: '候车|等待', fueling: '煤炭|加油', coal: '加油场|煤炭|输入',
});

function checkedInteger(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${label} must be an integer from ${minimum} to ${maximum}.`);
  }
}

function transformPosition(x, y, origin, turns) {
  const [dx, dy] = [[x, y], [-y, x], [-x, -y], [y, -x]][turns];
  return { x: origin.x + dx, y: origin.y + dy };
}

function throat(add, anchor, sign, height) {
  const diagonals = (height - 20) / 4;
  const turns = sign === 1 ? approach : departure;
  const rail = (name, x, y, index) => add(name, anchor + sign * x, y, turns[index]);
  rail('curved-rail-a', 3, 0, 0);
  rail('curved-rail-b', 8, 2, 1);
  rail('curved-rail-b', 12, 6, 2);
  for (let index = 0; index <= diagonals; index++) rail('half-diagonal-rail', 14 + 2 * index, 10 + 4 * index, 3);
  rail('curved-rail-b', 16 + 2 * diagonals, 14 + 4 * diagonals, 4);
  rail('curved-rail-b', 20 + 2 * diagonals, 18 + 4 * diagonals, 5);
  rail('curved-rail-a', 25 + 2 * diagonals, height, 6);
  return anchor + sign * (28 + 2 * diagonals);
}

function dockCoal(add, stopX, y, seed, localPoint) {
  const beltY = y + 4.5;
  const firstX = stopX - 32.5;
  const buffers = [];
  const powerPoints = [];
  for (let wagon = 0; wagon < wagonCount; wagon++) {
    const center = stopX - 10 - wagon * 7;
    for (const offset of [-1.5, 1.5]) {
      const x = center + offset;
      add('fast-inserter', x, y + 1.5, 0, {
        use_filters: true, filters: [{ index: 1, name: 'coal', quality: 'normal', comparator: '=' }],
      });
      add('steel-chest', x, y + 2.5, 0);
      add('fast-inserter', x, y + 3.5, 0);
      buffers.push(localPoint(x, y + 2.5));
      seed(x, y + 2.5);
    }
    add('medium-electric-pole', center + 0.5, y + 2.5, 0);
    powerPoints.push(localPoint(center + 0.5, y + 2.5));
  }
  return { firstX, beltY, buffers, powerPoints };
}

function dockFuel(add, stopX, y, seed, localPoint) {
  const buffers = [];
  for (const x of [stopX - 4.5, stopX - 2.5]) {
    add('fast-inserter', x, y + 1.5, south);
    add('steel-chest', x, y + 2.5, 0);
    add('fast-inserter', x, y + 3.5, south);
    buffers.push(localPoint(x, y + 2.5));
    seed(x, y + 2.5);
  }
  add('medium-electric-pole', stopX - 3.5, y + 3.5, 0);
  return { buffers, powerPoints: [localPoint(stopX - 3.5, y + 3.5)] };
}

function connectFuelBelt(add, coal, stopX, rows) {
  const trunkX = stopX + 10.5;
  const belt = (x, y, direction) => add('fast-transport-belt', x, y, direction);
  for (let x = coal.firstX; x < trunkX; x++) belt(x, coal.beltY, east);
  belt(trunkX, coal.beltY, south);
  let nextY = coal.beltY + 1;
  for (const [index, row] of rows.entries()) {
    const tunnelIn = row - 1.5;
    const tunnelOut = row + 1.5;
    const fuelBelt = row + 4.5;
    for (let y = nextY; y < tunnelIn; y++) belt(trunkX, y, south);
    add('fast-underground-belt', trunkX, tunnelIn, south, { type: 'input' });
    add('fast-underground-belt', trunkX, tunnelOut, south, { type: 'output' });
    for (let y = tunnelOut + 1; y < fuelBelt; y++) belt(trunkX, y, south);
    if (index === rows.length - 1) {
      belt(trunkX, fuelBelt, west);
      for (let x = trunkX - 1; x >= stopX - 4.5; x--) belt(x, fuelBelt, west);
      continue;
    }
    add('fast-splitter', trunkX - 0.5, fuelBelt, south);
    belt(trunkX, fuelBelt + 1, south);
    belt(trunkX - 1, fuelBelt + 1, west);
    belt(trunkX - 2, fuelBelt + 1, west);
    belt(trunkX - 3, fuelBelt + 1, 0);
    for (let x = trunkX - 3; x >= stopX - 4.5; x--) belt(x, fuelBelt, west);
    nextY = fuelBelt + 2;
  }
}

export function createTrainServices({ origin = { x: 1, y: 1 }, turns = 0, parking = 40, groupSize = parking > 48 ? 9 : 8,
  fuelBerths = 2, coalPerRefillChest = 250, coalPerFuelChest = 200 } = {}) {
  checkedInteger(turns, 0, 3, 'turns');
  checkedInteger(parking, 1, 54, 'parking');
  checkedInteger(groupSize, 1, 10, 'groupSize');
  checkedInteger(fuelBerths, 1, 5, 'fuelBerths');
  checkedInteger(coalPerRefillChest, 0, 2400, 'coalPerRefillChest');
  checkedInteger(coalPerFuelChest, 0, 2400, 'coalPerFuelChest');
  if (![origin.x, origin.y].every((coordinate) => Number.isInteger(coordinate) && Math.abs(coordinate % 2) === 1)) {
    throw new Error('The rail-yard origin must use odd tile coordinates on both axes.');
  }

  const entities = [];
  const stops = [];
  const parkingSlots = [];
  const fuelStocks = [];
  const known = new Set();
  const localPoint = (x, y) => transformPosition(x, y, origin, turns);
  const directionOf = (direction) => (direction + 4 * turns) % 16;
  const point = (x, y, direction) => ({ position: localPoint(x, y), direction: directionOf(direction) });
  function add(name, x, y, direction, attributes = {}) {
    const place = point(x, y, direction);
    if (name === 'straight-rail') place.direction %= 8;
    const key = `${name},${place.position.x},${place.position.y},${place.direction}`;
    if (known.has(key)) return;
    known.add(key);
    entities.push({ entity_number: entities.length + 1, name, ...place, ...attributes });
  }
  function seed(count) {
    return (x, y) => {
      if (count > 0) fuelStocks.push({ name: 'steel-chest', position: localPoint(x, y), item: 'coal', count });
    };
  }

  function group(start, count, groupId, service = false) {
    const shaft = 28 + 4 * (count - 1);
    const trainStopX = start + shaft + 42;
    const end = start + 2 * shaft + 54;
    let coal;
    const fuelRows = [];
    add('rail-chain-signal', start - 1.5, 1.5, west);
    add('rail-signal', end + 2.5, 1.5, west);
    for (let index = 0; index < count; index++) {
      const y = 20 + index * lanePitch;
      const entry = throat(add, start, 1, y);
      const exit = throat(add, end, -1, y);
      for (let x = entry; x <= exit; x += 2) add('straight-rail', x, y, east);
      add('rail-signal', start + shaft + 4.5, y + 1.5, west);
      add('rail-chain-signal', trainStopX + 5.5, y + 1.5, west);

      const kind = service ? (index === 0 ? 'coal' : 'fueling') : 'waiting';
      const label = serviceStationNames[kind];
      add('train-stop', trainStopX, y + 2, east, { station: label, manual_trains_limit: 1 });
      const status = { id: `${groupId}-${index + 1}`, group: groupId, label, kind, trainLimit: 1, wagons: wagonCount,
        waitingLength: 43, station: point(trainStopX, y + 2, east), railCenter: point(trainStopX - 3, y, east) };
      if (kind === 'waiting') parkingSlots.push(status);
      if (kind === 'coal') {
        coal = dockCoal(add, trainStopX, y, seed(coalPerRefillChest), localPoint);
        Object.assign(status, { item: 'coal', mode: 'unload', buffers: coal.buffers, powerPoints: coal.powerPoints });
      }
      if (kind === 'fueling') {
        Object.assign(status, dockFuel(add, trainStopX, y, seed(coalPerFuelChest), localPoint));
        fuelRows.push(y);
      }
      stops.push(status);
    }
    if (service) connectFuelBelt(add, coal, trainStopX, fuelRows);
    return end;
  }

  let x = entranceClearance;
  for (let capacity = parking, bank = 1; capacity > 0; bank++) {
    const count = Math.min(capacity, groupSize);
    x = group(x, count, `wait-${bank}`) + groupGap;
    capacity -= count;
  }
  const lastX = group(x, fuelBerths + 1, 'service', true) + entranceClearance;
  for (let offset = 0; offset <= lastX; offset += 2) add('straight-rail', offset, 0, east);
  const centers = entities.map(({ position }) => position);
  const bounds = {
    minX: Math.min(...centers.map(({ x }) => x)) - 2,
    maxX: Math.max(...centers.map(({ x }) => x)) + 2,
    minY: Math.min(...centers.map(({ y }) => y)) - 2,
    maxY: Math.max(...centers.map(({ y }) => y)) + 2,
  };
  return { entities, wires: [], stops, parking: parkingSlots, fuelStocks, bounds,
    ports: stops.flatMap(({ powerPoints }) => (powerPoints ?? []).map((position) => ({ role: 'power', position }))),
    entry: point(0, 0, east), exit: point(lastX, 0, east),
    refillRoute: { id: 'fuel-coal-supply', item: 'coal', source: '煤炭|输出', destination: serviceStationNames.coal },
    capacity: { waitingTrains: parkingSlots.length, fuelTrains: fuelBerths, coalSupplyTrains: 1,
      wagonsPerTrain: wagonCount, initialDepotCoal: fuelStocks.reduce((total, { count }) => total + count, 0),
      fuelConveyorDesignMaxPerMinute: 900 },
  };
}

export function createParkedFleet(yard, fleet, { coalPerLocomotive = 25 } = {}) {
  checkedInteger(coalPerLocomotive, 0, 150, 'coalPerLocomotive');
  if (!Array.isArray(fleet) || fleet.length > yard.parking.length) throw new Error('The fleet must fit inside the waiting berths.');
  const entities = [];
  const assignments = [];
  const ids = new Set();
  for (const [index, route] of fleet.entries()) {
    const berth = yard.parking[index];
    const { position, direction } = berth.railCenter;
    const id = route.id ?? `service-train-${index + 1}`;
    if (ids.has(id)) throw new Error(`Duplicate rolling stock id ${id}.`);
    ids.add(id);
    const wagonName = route.wagonType ?? (route.fluid || route.medium === 'fluid' ? 'fluid-wagon' : 'cargo-wagon');
    if (wagonName !== 'cargo-wagon' && wagonName !== 'fluid-wagon') throw new Error(`Unknown fleet wagon type ${wagonName}.`);
    entities.push({ id, name: 'locomotive', position, direction,
      ...(coalPerLocomotive && { inventories: { fuel: { coal: coalPerLocomotive } } }) });
    const { x: dx, y: dy } = travel[direction / 4];
    for (let index = 1; index <= wagonCount; index++) {
      entities.push({ id: `${id}-wagon-${index}`, name: wagonName, direction,
        position: { x: position.x - dx * 7 * index, y: position.y - dy * 7 * index } });
    }
    assignments.push({ id, berth: berth.id, station: berth.label, railCenter: berth.railCenter, wagonName, wagons: wagonCount,
      manual: true, scheduledStops: 0, material: route.item ?? route.fluid ?? null });
  }
  return { entities, assignments };
}
