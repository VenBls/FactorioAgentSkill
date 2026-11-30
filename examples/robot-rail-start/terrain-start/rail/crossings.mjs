import { directionBetween, distance, moved, opposite, positionKey, railKey, samePosition } from './geometry.mjs';

function interior(point, segment) {
  return distance(point, segment.from) + distance(point, segment.to) === segment.length &&
    !samePosition(point, segment.from) && !samePosition(point, segment.to);
}

export function crossingsOn(paths) {
  const edges = paths.flatMap(path => path.slice(0, -1).map((from, index) => ({
    from, to: path[index + 1], vertical: directionBetween(from, path[index + 1]) % 2 === 1,
    length: distance(from, path[index + 1]),
  })));
  const found = new Map();
  for (const vertical of edges.filter(edge => edge.vertical)) {
    for (const horizontal of edges.filter(edge => !edge.vertical)) {
      const point = { x: vertical.from.x, y: horizontal.from.y };
      if (!interior(point, vertical) || !interior(point, horizontal)) continue;
      const lengths = [vertical.from, vertical.to, horizontal.from, horizontal.to].map(end => distance(point, end));
      if (Math.min(...lengths) < 37) {
        throw new Error('Rail paths cross too close to a bend at ' + positionKey(point));
      }
      found.set(positionKey(point), point);
    }
  }
  return [...found.values()];
}

function isInsideSignalZone(row, center, approach) {
  const vertical = (row.direction ?? 0) % 8 === 0;
  const lateral = vertical ? row.position.x - center.x : row.position.y - center.y;
  const along = vertical ? row.position.y - center.y : row.position.x - center.x;
  return Math.abs(lateral) >= 6.5 && Math.abs(lateral) <= 8.5 && Math.abs(along) < approach;
}

function signal(center, heading, offset, name) {
  return { name, position: moved(center, heading, offset + 0.5, 7.5),
    direction: (heading * 4 + 12) % 16 };
}

const pole = position => ({ name: 'big-electric-pole', position, direction: 0 });
const wire = (from, to) => {
  const length = Math.hypot(from.x - to.x, from.y - to.y);
  if (length > 32) throw new Error('Cannot wire around the rail crossing at ' + positionKey(from));
  return { from, to, distance: length };
};

export function safeguardCrossings(corridor, centers) {
  if (!centers.length) return corridor;
  const entities = corridor.entities.filter(row => !['rail-signal', 'rail-chain-signal'].includes(row.name) ||
    !centers.some(center => isInsideSignalZone(row, center, 56)));
  const nearCrossing = (point) => centers.some(center =>
    (point.x === center.x || point.y === center.y) && distance(point, center) <= 15);
  const power = corridor.power.filter(point => !nearCrossing(point));
  const powerLinks = corridor.powerLinks.filter(({ from, to }) => !nearCrossing(from) && !nearCrossing(to));
  const adjusted = entities.filter(row => row.name !== 'big-electric-pole' || !nearCrossing(row.position));
  for (const center of centers) {
    for (const heading of [0, 1, 2, 3]) {
      adjusted.push(signal(center, heading, -16, 'rail-chain-signal'), signal(center, heading, 16, 'rail-signal'));
    }
    for (const heading of [0, 1]) {
      const before = moved(center, heading, -14);
      const after = moved(center, heading, 14);
      const align = (point, reverse) => {
        const travel = reverse ? opposite(heading) : heading;
        return samePosition(moved(center, travel, distance(center, point)), point);
      };
      const side = (reverse) => power.filter(point => align(point, reverse))
        .sort((a, b) => distance(center, a) - distance(center, b))[0];
      const enter = side(true);
      const exit = side(false);
      if (!enter || !exit) throw new Error('Missing median pole beside crossing ' + positionKey(center));
      powerLinks.push(wire(enter, before), wire(before, after), wire(after, exit));
      power.push(before, after);
      adjusted.push(pole(before), pole(after));
    }
  }
  return { ...corridor, entities: adjusted, power, powerLinks };
}

export function outsideCrossing(row, centers) {
  return !['rail-signal', 'rail-chain-signal'].includes(row.name) ||
    !centers.some(center => isInsideSignalZone(row, center, 19));
}

export function protectShortSignalApproaches(entities) {
  const minimumBlockLength = 36;
  const signalAt = new Map(entities.filter(({ name }) => name === 'rail-signal' || name === 'rail-chain-signal')
    .map((signal) => [`${positionKey(signal.position)}:${signal.direction}`, signal]));
  const straightRails = new Set(entities.filter(({ name }) => name === 'straight-rail').map(railKey));
  const approaches = [];
  let upgraded;
  do {
    upgraded = false;
    for (const signal of signalAt.values()) {
      if (signal.name !== 'rail-signal') continue;
      const heading = ((signal.direction + 4) % 16) / 4;
      const railOrigin = moved(signal.position, heading, -0.5, -1.5);
      const railDirection = (4 + heading * 4) % 8;
      for (let length = 0; length < minimumBlockLength; length += 2) {
        const position = moved(railOrigin, heading, length);
        if (!straightRails.has(railKey({ name: 'straight-rail', position, direction: railDirection }))) break;
        if (length === 0) continue;
        const nextPosition = moved(signal.position, heading, length);
        const next = signalAt.get(`${positionKey(nextPosition)}:${signal.direction}`);
        if (!next) continue;
        if (next.name === 'rail-chain-signal') {
          // A complete 1+4 train cannot wait here without occupying the previous block.
          signal.name = 'rail-chain-signal';
          approaches.push({ signal: signal.position, next: next.position, length });
          upgraded = true;
        }
        break;
      }
    }
  } while (upgraded);
  return approaches;
}
