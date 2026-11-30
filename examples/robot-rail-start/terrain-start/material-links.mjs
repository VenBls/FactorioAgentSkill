import { createRouter } from "../routing.mjs";

const directions = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const directionsForJunction = [4, 8, 12, 0];
const tileKey = ({ x, y }) => Math.floor(x) + "," + Math.floor(y);

function positionAt({ x, y }, [dx, dy], distance = 1) {
  return { x: x + dx * distance, y: y + dy * distance };
}

function createTransfer(input, direction, favorRight) {
  const vector = directions[direction / 4];
  const right = directions[(direction / 4 + 1) % 4];
  const create = (name, position, direction) => ({ name, position, direction });
  const withPosition = (position) => ({ ...input, position, direction });
  if (input.medium === "pipe") {
    const ahead = positionAt(input.position, vector);
    const side = positionAt(input.position, right);
    return { inlet: withPosition(input.position), left: withPosition(ahead), right: withPosition(side),
      entries: [input.position, ahead, side].map((position) => create("pipe", position, 0)) };
  }
  const first = positionAt(input.position, vector);
  const last = positionAt(first, right);
  const ahead = positionAt(first, vector);
  const side = positionAt(last, vector);
  const spur = create("fast-splitter", positionAt(first, right, 0.5), direction);
  if (favorRight) {
    const second = positionAt(first, vector, 2);
    const secondary = create("fast-splitter", positionAt(second, right, -0.5), direction);
    const merge = positionAt(second, vector);
    const left = positionAt(merge, right, -1);
    const rightOutlet = positionAt(merge, right);
    return { inlet: withPosition(input.position), left: withPosition(left), right: withPosition(rightOutlet),
      entries: [spur, secondary,
        ...[input.position, ahead, side, positionAt(side, vector), left, rightOutlet]
          .map((position) => create("fast-transport-belt", position, direction)),
        create("fast-transport-belt", merge, (direction + 4) % 16)] };
  }
  return { inlet: withPosition(input.position), left: withPosition(ahead), right: withPosition(side),
    entries: [spur, ...[input.position, ahead, side].map((position) => create("fast-transport-belt", position, direction))] };
}

function junction(router, source, terminals, mask, favorRight) {
  const toward = terminals.reduce((sum, { position }) =>
    ({ x: sum.x + position.x / terminals.length, y: sum.y + position.y / terminals.length }), { x: 0, y: 0 });
  const free = ({ x, y }) => !router.occupied.has(tileKey({ x, y })) &&
    (!mask || mask.blocked({ left: Math.floor(x), top: Math.floor(y), right: Math.ceil(x), bottom: Math.ceil(y) }) === 0);
  const center = { x: Math.floor((source.position.x + toward.x) / 2) + 0.5,
    y: Math.floor((source.position.y + toward.y) / 2) + 0.5 };
  const choices = [];
  for (const [start, maxOffset] of [[center, 18], [source.position, 12]]) {
    for (let x = -maxOffset; x <= maxOffset; x += 3) {
      for (let y = -maxOffset; y <= maxOffset; y += 3) {
        const position = { x: start.x + x, y: start.y + y };
        for (const direction of directionsForJunction) {
          const candidate = createTransfer({ ...source, position }, direction, favorRight);
          const outletExtension = [candidate.left.position, candidate.right.position]
            .map((point) => positionAt(point, directions[direction / 4]));
          if (![...candidate.entries.map((row) => row.position), ...outletExtension].every(free)) continue;
          if (source.medium === "belt" && candidate.entries.some(({ position }) => !router.beltCanReceive(position))) continue;
          const occupied = createRouter(candidate.entries).occupied;
          if ([...occupied].some((key) => router.occupied.has(key))) continue;
          const [incomingX, incomingY] = directions[direction / 4];
          const penalty = (position.x - source.position.x) * incomingX + (position.y - source.position.y) * incomingY < 0 ? 12 : 0;
          const score = Math.hypot(position.x - center.x, position.y - center.y) +
            0.15 * Math.hypot(position.x - source.position.x, position.y - source.position.y) + penalty;
          choices.push({ candidate, score });
        }
      }
    }
  }
  choices.sort((a, b) => a.score - b.score);
  const result = choices[0]?.candidate;
  if (!result) throw new Error("No dry distribution point for " + (source.item ?? source.fluid));
  for (const row of result.entries) router.reserve(row);
  return result;
}

export function routeMaterialNetwork(entities, links, { mask } = {}) {
  const router = createRouter(entities, { isAvailable: mask?.isAvailable, isolateBelts: true });
  const connections = [], fixtures = [];
  for (const { source, destinations, favored } of links) {
    if (!destinations.length) continue;
    let upstream = source;
    const work = destinations.toSorted(({ position: a }, { position: b }) =>
      Math.hypot(a.x - source.position.x, a.y - source.position.y) - Math.hypot(b.x - source.position.x, b.y - source.position.y));
    if (favored) {
      const index = work.indexOf(favored);
      if (index < 0 || source.medium !== "belt") throw new Error("Favored branch must be a belt destination");
      work.unshift(...work.splice(index, 1));
    }
    for (let index = 0; index < work.length - 1; index++) {
      const transfer = junction(router, upstream, work.slice(index), mask, index === 0 && Boolean(favored));
      fixtures.push(...transfer.entries);
      connections.push({ source: upstream, destination: transfer.inlet }, { source: transfer.right, destination: work[index] });
      upstream = transfer.left;
    }
    connections.push({ source: upstream, destination: work.at(-1) });
  }
  router.protectEndpoints(connections);
  const measurements = [];
  for (const connection of connections) {
    if (tileKey(connection.source.position) === tileKey(connection.destination.position)) continue;
    measurements.push({ ...connection, ...router.route(connection.source, connection.destination) });
  }
  return { entities: [...fixtures, ...router.entities], measurements };
}
