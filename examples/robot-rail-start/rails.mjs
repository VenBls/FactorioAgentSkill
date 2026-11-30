const east = 4;
const quarter = [
  ['curved-rail-a', 3, 0, 6],
  ['curved-rail-b', 8, 2, 6],
  ['curved-rail-b', 12, 6, 0],
  ['curved-rail-a', 14, 11, 0],
  ['straight-rail', 14, 14, 0],
];
const approach = [6, 6, 0, 0, 8, 14, 14];
const departure = [12, 12, 2, 2, 10, 4, 4];
const wagonCount = 4;
const elbow = 14;
const defaultTrackPitch = 12;
const headroom = 20;
const queueSpace = 36;
const cargoSpace = 44;

function coordinates(x, y, turns) {
  return [[x, y], [-y, x], [-x, -y], [y, -x]][turns];
}

function stationTransform(origin, turns, x, y, direction) {
  const [dx, dy] = coordinates(x, y, turns);
  return { position: { x: origin.x + dx, y: origin.y + dy }, direction: (direction + 4 * turns) % 16 };
}

export function bayLength(stops, trackPitch = defaultTrackPitch) {
  if (![8, 12].includes(trackPitch)) throw new RangeError("Station spacing must be 8 or 12 tiles");
  const widestThroat = 28 + Math.max(0, stops.length - 1) * trackPitch / 2;
  return 2 * widestThroat + 2 * headroom + queueSpace + cargoSpace;
}

function fan(add, anchor, sign, rise) {
  const extra = (rise - 20) / 4;
  const shape = sign === 1 ? approach : departure;
  const at = (name, dx, dy, i) => add(name, anchor + sign * dx, dy, shape[i]);
  at('curved-rail-a', 3, 0, 0);
  at('curved-rail-b', 8, 2, 1);
  at('curved-rail-b', 12, 6, 2);
  for (let index = 0; index <= extra; index++) at('half-diagonal-rail', 14 + 2 * index, 10 + 4 * index, 3);
  at('curved-rail-b', 16 + 2 * extra, 14 + 4 * extra, 4);
  at('curved-rail-b', 20 + 2 * extra, 18 + 4 * extra, 5);
  at('curved-rail-a', 25 + 2 * extra, 20 + 4 * extra, 6);
  return anchor + sign * (28 + 2 * extra);
}

function solidDock(add, trainStopX, railY, unload, item) {
  const wagonXs = Array.from({ length: wagonCount }, (_, i) => trainStopX - 10 - i * 7);
  const splitX = wagonXs[2] + 3.5;
  const left = wagonXs.at(-1) - 8.5;
  const right = wagonXs[0] + 2.5;
  const main = railY + 4.5;
  const branch = railY + 6.5;
  const direction = unload ? 0 : 8;
  const belt = (x, y, facing) => add('fast-transport-belt', x, y, facing);
  const buffers = [];
  const powerPoints = [];
  for (const wagon of wagonXs) {
    for (let offset = -2.5; offset <= 2.5; offset++) {
      const x = wagon + offset;
      add('fast-inserter', x, railY + 1.5, direction, {
        use_filters: true, filters: [{ index: 1, name: item, quality: 'normal', comparator: '=' }],
      });
      add('steel-chest', x, railY + 2.5, 0);
      buffers.push({ x, y: railY + 2.5 });
      add('fast-inserter', x, railY + 3.5, direction);
    }
  }
  for (let x = wagonXs.at(-1) - 3.5; x <= wagonXs[0] + 3.5; x += 7) {
    add('medium-electric-pole', x, railY + 2.5, 0);
    powerPoints.push({ x, y: railY + 2.5 });
  }
  if (unload) {
    for (let x = left + 3; x < splitX; x++) belt(x, main, 12);
    belt(left + 2, main, 8);
    for (let x = splitX + 1; x <= right; x++) belt(x, main, 12);
    belt(splitX, main, 8);
    belt(splitX, main + 1, 8);
    for (let x = left + 3; x <= splitX; x++) belt(x, branch, 12);
    belt(left + 2, branch, 0);
    for (let x = left; x <= left + 2; x++) belt(x, main + 1, 12);
  } else {
    belt(left, main + 1, east);
    add('fast-splitter', left + 1, main + 0.5, east);
    for (let x = left + 2; x < splitX; x++) belt(x, main, east);
    belt(left + 2, main + 1, 8);
    for (let x = left + 2; x < splitX; x++) belt(x, branch, east);
    belt(splitX, branch, 0);
    belt(splitX, main + 1, 0);
    for (let x = splitX; x <= right; x++) belt(x, main, east);
  }
  return { x: left, y: main + 1, direction: unload ? 12 : east, medium: 'belt', item, buffers, powerPoints };
}

function fluidDock(add, trainStopX, railY, unload, fluid) {
  const wagonXs = Array.from({ length: wagonCount }, (_, i) => trainStopX - 10 - i * 7);
  const portX = wagonXs.at(-1) - 8.5;
  const pipeY = railY + 6.5;
  const buffers = [];
  const powerPoints = [];
  for (const wagonX of wagonXs) {
    const x = wagonX - 2.5;
    add('pump', x, railY + 2, unload ? 8 : 0);
    add('storage-tank', x + 1, railY + 4.5, 0);
    add('medium-electric-pole', x + 3, railY + 3.5, 0);
    buffers.push({ x: x + 1, y: railY + 4.5 });
    powerPoints.push({ x: x + 3, y: railY + 3.5 });
  }
  for (let x = portX; x <= wagonXs[0] + 2.5; x++) add('pipe', x, pipeY, 0);
  return { x: portX, y: pipeY, direction: unload ? 12 : east, medium: 'pipe', fluid, buffers, powerPoints };
}

export function buildRailBay({ origin, turns, id, stops, trainLimit = 2, trackPitch = defaultTrackPitch }) {
  const entities = [];
  const marks = new Set();
  function add(name, x, y, direction, extra = {}) {
    const result = stationTransform(origin, turns, x, y, direction);
    if (name === 'straight-rail') result.direction %= 8;
    const key = JSON.stringify([name, result.position.x, result.position.y, result.direction]);
    if (marks.has(key)) return;
    marks.add(key);
    entities.push({ name, ...result, ...extra });
  }
  const length = bayLength(stops, trackPitch);
  const shaft = 28 + (stops.length - 1) * trackPitch / 2;
  const queue = shaft + 6;
  const berth = queue + queueSpace;
  const trainStopX = berth + 36;
  add('rail-chain-signal', -1.5, 1.5, 12);
  add('rail-signal', length + 2.5, 1.5, 12);
  const stations = [];
  for (const [index, stop] of stops.entries()) {
    const y = 20 + index * trackPitch;
    const start = fan(add, 0, 1, y);
    const finish = fan(add, length, -1, y);
    for (let x = start; x <= finish; x += 2) add('straight-rail', x, y, east);
    add('rail-signal', queue + 0.5, y + 1.5, 12);
    add('rail-signal', berth + 0.5, y + 1.5, 12);
    add('rail-chain-signal', trainStopX + 5.5, y + 1.5, 12);
    add('train-stop', trainStopX, y + 2, east, { station: stop.label, manual_trains_limit: trainLimit });
    const unload = stop.mode === 'unload';
    const port = stop.fluid ? fluidDock(add, trainStopX, y, unload, stop.fluid)
      : solidDock(add, trainStopX, y, unload, stop.item);
    const { buffers, powerPoints, x, y: portY, direction, ...material } = port;
    const transform = (position) => stationTransform(origin, turns, position.x, position.y, 0).position;
    stations.push({
      ...stop,
      district: id,
      station: stationTransform(origin, turns, trainStopX, y + 2, east),
      railCenter: stationTransform(origin, turns, trainStopX - 3, y, east),
      port: { ...material, ...stationTransform(origin, turns, x, portY, direction) },
      buffers: buffers.map(transform),
      powerPoints: powerPoints.map(transform),
      waitingLength: berth - queue,
      wagons: wagonCount,
      trainLimit,
    });
  }
  return { entities, stations, length };
}

export function createRailGrid(rectangle, districts, shortcuts = []) {
  const entities = [];
  const stops = [];
  const occupied = new Set();
  const { left, top, right, bottom } = rectangle;
  function put(name, position, direction, settings = {}) {
    if (name === 'straight-rail') direction %= 8;
    const key = JSON.stringify([name, position.x, position.y, direction]);
    if (occupied.has(key)) return;
    occupied.add(key);
    entities.push({ name, position, direction, ...settings });
  }
  function local(origin, turns) {
    return (name, x, y, direction, settings) => {
      const p = stationTransform(origin, turns, x, y, direction);
      put(name, p.position, p.direction, settings);
    };
  }
  function line(origin, steps, turns) {
    if (steps < 0 || steps % 2) throw new Error('Rails must follow the two-tile grid');
    const add = local(origin, turns);
    for (let x = 0; x <= steps; x += 2) add('straight-rail', x, 0, east);
    return add;
  }
  function corner(origin, turns) {
    const add = local(origin, turns);
    for (const [name, x, y, direction] of quarter) add(name, x, y, direction);
  }

  const rails = [
    [{ x: left + elbow, y: top }, right - left - 2 * elbow, 0],
    [{ x: right, y: top + elbow }, bottom - top - 2 * elbow, 1],
    [{ x: right - elbow, y: bottom }, right - left - 2 * elbow, 2],
    [{ x: left, y: bottom - elbow }, bottom - top - 2 * elbow, 3],
  ];
  for (const [origin, length, turns] of rails) {
    const add = line(origin, length, turns);
    corner(stationTransform(origin, turns, length, 0, east).position, turns);
    const intervals = districts.filter(({ side }) => side === ['north', 'east', 'south', 'west'][turns])
      .map((district) => {
        const start = [district.x - origin.x, district.y - origin.y, origin.x - district.x, origin.y - district.y][turns];
        return [start - 10, start + bayLength(district.stops, district.trackPitch) + 10];
      });
    // The district supplies its own entry and exit signals on each approach.
    for (let offset = 42; offset < length - 40; offset += 48) {
      if (turns % 2 && !intervals.some(([a, b]) => offset >= a && offset <= b)) {
        add('rail-signal', offset + 0.5, 1.5, 12);
      }
    }
  }
  for (const { x, reverse = false } of shortcuts) {
    const y = reverse ? bottom : top;
    const turns = reverse ? 2 : 0;
    const start = { x, y };
    local(start, turns)('rail-chain-signal', -1.5, 1.5, 12);
    corner(start, turns);
    const a = stationTransform(start, turns, elbow, elbow, east).position;
    line(a, bottom - top - 2 * elbow, (turns + 1) % 4);
    const b = { x: a.x, y: reverse ? top + elbow : bottom - elbow };
    corner(b, (turns + 1) % 4);
    local({ x, y: reverse ? top : bottom }, (turns + 2) % 4)('rail-signal', 4.5, 1.5, 12);
  }
  for (const district of districts) {
    const turns = { north: 0, east: 1, south: 2, west: 3 }[district.side];
    if (turns === undefined) throw new Error('Unknown district side ' + district.side);
    const origin = [
      { x: district.x, y: top }, { x: right, y: district.y },
      { x: district.x, y: bottom }, { x: left, y: district.y },
    ][turns];
    const bay = buildRailBay({ origin, turns, id: district.id, stops: district.stops,
      trainLimit: district.trainLimit ?? 2, trackPitch: district.trackPitch });
    for (const { name, position, direction, ...extra } of bay.entities) {
      put(name, position, direction, extra);
    }
    stops.push(...bay.stations);
  }
  return { entities, stops };
}
