const bendRadius = 14;
export const laneOffset = 6;
const quarter = [
  ['curved-rail-a', 3, 0, 6],
  ['curved-rail-b', 8, 2, 6],
  ['curved-rail-b', 12, 6, 0],
  ['curved-rail-a', 14, 11, 0],
  ['straight-rail', 14, 14, 0],
];
const flare = [
  ['curved-rail-a', 3, 0, 6],
  ['curved-rail-b', 8, 2, 6],
  ['curved-rail-b', 12, 6, 0],
  ['half-diagonal-rail', 14, 10, 0],
  ['curved-rail-b', 16, 14, 8],
  ['curved-rail-b', 20, 18, 14],
  ['curved-rail-a', 25, 20, 14],
  ['straight-rail', 28, 20, 4],
];
export const samePosition = (a, b) => a.x === b.x && a.y === b.y;
export const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const opposite = (heading) => (heading + 2) % 4;
export const positionKey = ({ x, y }) => x + ',' + y;
export const railKey = ({ name, position, direction }) => name + ':' + positionKey(position) + ':' + (direction ?? 0);
export const rotate = ({ x, y }, heading) => [{ x, y }, { x: -y, y: x }, { x: -x, y: -y }, { x: y, y: -x }][heading];
export const moved = (position, heading, along, right = 0) => {
  const offset = rotate({ x: along, y: right }, heading);
  return { x: position.x + offset.x, y: position.y + offset.y };
};
export function directionBetween(a, b) {
  if (a.y === b.y && a.x !== b.x) return a.x < b.x ? 0 : 2;
  if (a.x === b.x && a.y !== b.y) return a.y < b.y ? 1 : 3;
  throw new Error('Rail waypoints do not extend along a cardinal direction: ' + positionKey(a) + ' → ' + positionKey(b));
}

function entityFrom(position, heading, [name, x, y, direction]) {
  return { name, position: moved(position, heading, x, y),
    direction: (direction + heading * 4) % (name === 'straight-rail' ? 8 : 16) };
}

function bend(origin, heading, turn) {
  if (turn === 1) return quarter.map((point) => entityFrom(origin, heading, point));
  // A physical left turn is the corresponding right-hand curve traversed backwards.
  const destination = moved(origin, heading, bendRadius, -bendRadius);
  return quarter.map((point) => entityFrom(destination, (heading + 1) % 4, point));
}

function straight(start, end, heading) {
  const length = distance(start, end);
  if (length % 2 || !samePosition(moved(start, heading, length), end)) {
    throw new Error('Invalid two-tile straight ' + positionKey(start) + ' → ' + positionKey(end));
  }
  const rails = [];
  for (let step = 0; step <= length; step += 2) {
    rails.push(entityFrom(start, heading, ['straight-rail', step, 0, 4]));
  }
  return rails;
}

export function simplify(points) {
  const result = [];
  for (const point of points) {
    if (result.length && samePosition(result.at(-1), point)) continue;
    if (result.length >= 2 && directionBetween(result.at(-2), result.at(-1)) === directionBetween(result.at(-1), point)) result.pop();
    result.push(point);
  }
  if (result.length < 2) throw new Error('A road requires at least two points');
  return result;
}

function driveLane(points, noSignal) {
  const headings = points.slice(1).map((point, index) => directionBetween(points[index], point));
  const corners = points.map((point, index) => {
    const incoming = headings[index - 1];
    const outgoing = headings[index];
    if (incoming == null) return moved(point, outgoing, 0, laneOffset);
    if (outgoing == null) return moved(point, incoming, 0, laneOffset);
    if (incoming === opposite(outgoing)) throw new Error('A corridor cannot reverse at one point');
    return moved(moved(point, incoming, 0, laneOffset), outgoing, 0, laneOffset);
  });
  const entities = [];
  for (const [index, heading] of headings.entries()) {
    const start = moved(corners[index], heading, index > 0 ? bendRadius : 0);
    const end = moved(corners[index + 1], heading, index + 1 < headings.length ? -bendRadius : 0);
    const main = straight(start, end, heading);
    entities.push(...main);
    const length = distance(start, end);
    for (let step = 40; step <= length - 38; step += 48) {
      const signal = entityFrom(start, heading, ['rail-signal', step + 0.5, 1.5, 12]);
      if (!noSignal(signal.position)) entities.push(signal);
    }
    if (index + 1 < headings.length) {
      const right = (headings[index + 1] - heading + 4) % 4 === 1;
      entities.push(...bend(end, heading, right ? 1 : -1));
    }
  }
  return entities;
}

export function turnaround(center, heading, mirrored = false) {
  const incoming = moved(center, heading, 0, laneOffset);
  const flareEnd = moved(incoming, heading, 28, mirrored ? 0 : 20);
  const firstBend = bend(flareEnd, heading, -1);
  const far = moved(flareEnd, heading, bendRadius, -bendRadius);
  const returnHeading = (heading + 3) % 4;
  const next = moved(far, returnHeading, 4);
  const returning = moved(next, returnHeading, bendRadius, -bendRadius);
  const oppositeLane = moved(center, heading, 0, -laneOffset);
  const reflected = [4, 4, 10, 10, 2, 12, 12, 4];
  return {
    entities: [
      ...(mirrored ? straight(incoming, flareEnd, heading) : flare.map((row) => entityFrom(incoming, heading, row))),
      ...firstBend,
      ...straight(far, next, returnHeading),
      ...bend(next, returnHeading, -1),
      ...(mirrored ? flare.map(([name, x, y], index) => entityFrom(oppositeLane, heading, [name, x, -y, reflected[index]]))
        : straight(returning, oppositeLane, opposite(heading))),
    ],
    power: [moved(center, heading, 24, 0), moved(center, heading, 35, mirrored ? -4 : 4)],
  };
}

function median(points) {
  const sequence = [];
  for (const [index, point] of points.slice(0, -1).entries()) {
    const target = points[index + 1];
    const heading = directionBetween(point, target);
    const length = distance(point, target);
    const first = index > 0 ? 16 : 0;
    const last = length - (index + 2 < points.length ? 16 : 0);
    if (last < first) throw new Error('Rail bends leave no room for a safe median power pole');
    const intervals = Math.ceil((last - first) / 24);
    for (let step = 0; step <= intervals; step++) {
      const along = intervals ? Math.round(first + step * (last - first) / intervals) : first;
      sequence.push(moved(point, heading, along));
    }
  }
  return sequence;
}

export function buildCorridor(waypoints, { terminal = true, terminals = [terminal, terminal], mirrors = [], noSignal = () => false } = {}) {
  const path = simplify(waypoints);
  const entities = new Map();
  const firstHeading = directionBetween(path[0], path[1]);
  const finalHeading = directionBetween(path.at(-2), path.at(-1));
  const first = terminals[0] && turnaround(path[0], opposite(firstHeading), mirrors[0]);
  const last = terminals[1] && turnaround(path.at(-1), finalHeading, mirrors[1]);
  for (const row of [...driveLane(path, noSignal), ...driveLane([...path].reverse(), noSignal),
    ...(first?.entities ?? []), ...(last?.entities ?? [])]) entities.set(railKey(row), row);
  const power = [...(first?.power?.toReversed() ?? []), ...median(path), ...(last?.power ?? [])];
  const powerLinks = [];
  for (const [index, point] of power.entries()) {
    const row = { name: 'big-electric-pole', position: point, direction: 0 };
    entities.set(railKey(row), row);
    if (index === 0) continue;
    const previous = power[index - 1];
    const wireReach = Math.hypot(previous.x - point.x, previous.y - point.y);
    if (wireReach > 32) throw new Error('Median wire exceeds 32 tiles at ' + positionKey(point));
    if (!samePosition(previous, point)) powerLinks.push({ from: previous, to: point, distance: wireReach });
  }
  return { entities: [...entities.values()], path, power, powerLinks };
}

export function buildTee(center, heading) {
  const branch = (heading + 1) % 4;
  const connectors = [
    [heading, -20, 6, 1],
    [opposite(branch), 6, 20, 1],
    [opposite(heading), 8, -6, -1],
    [opposite(branch), 6, 8, -1],
  ];
  const entities = [];
  for (const [travel, x, y, turn] of connectors) entities.push(...bend(moved(center, heading, x, y), travel, turn));
  for (const separation of [-laneOffset, laneOffset]) {
    const start = moved(center, branch, 8, separation);
    entities.push(...straight(start, moved(start, branch, 36), branch));
  }
  for (const outbound of [heading, opposite(heading), branch]) {
    const out = moved(center, outbound, 26, laneOffset);
    const incoming = opposite(outbound);
    const entry = moved(center, outbound, 26, -laneOffset);
    entities.push(entityFrom(entry, incoming, ['rail-chain-signal', 0.5, 1.5, 12]));
    entities.push(entityFrom(out, outbound, ['rail-signal', 0.5, 1.5, 12]));
  }
  const power = [[-24, 0], [24, 0], [0, -12], [0, 16], [0, 32]]
    .map(([x, y]) => moved(center, heading, x, y));
  const powerLinks = [[0, 2], [2, 1], [0, 3], [3, 4]].map(([a, b]) => ({
    from: power[a], to: power[b], distance: Math.hypot(power[a].x - power[b].x, power[a].y - power[b].y),
  }));
  return { entities, power, powerLinks, branch, branchStart: moved(center, branch, 36) };
}
