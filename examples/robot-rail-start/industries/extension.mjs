import { Builder } from './builder.mjs';

const clearance = 8;
const straightAccess = 3;
const beltLanePerMinute = 900;
const cardinal = {
  0: { side: 'north', x: 0, y: -1 },
  4: { side: 'east', x: 1, y: 0 },
  8: { side: 'south', x: 0, y: 1 },
  12: { side: 'west', x: -1, y: 0 },
};
const tileId = ({ x, y }) => `${Math.floor(x)},${Math.floor(y)}`;
const positionId = ({ x, y }) => `${x},${y}`;
const translate = ({ x, y }, offset) => ({ x: x + offset.x, y: y + offset.y });

function inside({ x, y }, bounds) {
  return x >= bounds.minX && x < bounds.maxX && y >= bounds.minY && y < bounds.maxY;
}

function blueprintTiles(industry) {
  const occupancy = new Builder();
  occupancy.append(industry, 0, 0);
  const tiles = new Set(occupancy.occupied.keys());
  for (const tile of tiles) {
    const [x, y] = tile.split(',').map(Number);
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inside({ x, y }, industry.bounds)) {
      throw new Error(`Tile ${tile} is outside the grid bounds of ${industry.name}.`);
    }
  }
  return tiles;
}

function measuredLanes(industry, port, evidence) {
  const output = evidence?.entries?.find(({ name, pass }) => name === industry.name && pass)
    ?.outputs?.find(({ name, lanes }) => name === port.item && lanes?.length === 2);
  if (!output || !evidence.measuredGameMinutes) return undefined;
  return output.lanes.map((delivered) => delivered / evidence.measuredGameMinutes);
}

function inspectMaterialPort(industry, port, occupied, entitiesByPosition, evidence) {
  const expectedPrototype = port.medium === 'belt' ? 'fast-transport-belt' : 'pipe';
  const entity = entitiesByPosition.get(positionId(port.position));
  if (entity?.name !== expectedPrototype || (port.medium === 'belt' && (entity.direction ?? 0) !== port.direction)) {
    throw new Error(`Material port ${industry.name}/${port.item ?? port.fluid} does not match the component entity.`);
  }
  const outward = port.role === 'input' ? (port.direction + 8) % 16 : port.direction;
  const { x: dx, y: dy, side } = cardinal[outward];
  const reserved = [];
  let exterior = 0;
  for (let step = 1; exterior < straightAccess; step++) {
    const point = { x: port.position.x + step * dx, y: port.position.y + step * dy };
    if (occupied.has(tileId(point))) throw new Error(`Blocked access to ${industry.name}/${port.item ?? port.fluid} at ${tileId(point)}.`);
    if (!inside(point, industry.bounds)) exterior++;
    reserved.push(point);
  }
  const access = { side, outwardDirection: outward, firstConnectTile: reserved[0],
    firstOutsideTile: reserved.find((point) => !inside(point, industry.bounds)), straightExteriorTiles: straightAccess };
  if (port.medium === 'belt') {
    const laneRates = port.role === 'output' ? measuredLanes(industry, port, evidence) : undefined;
    const bandwidth = { perLanePerMinute: beltLanePerMinute, totalPerMinute: beltLanePerMinute * 2,
      ...(port.role === 'input' && { minimumRateEquivalentLanes: Math.ceil(port.rate / beltLanePerMinute) }),
      ...(laneRates && { measuredPerLanePerMinute: laneRates }) };
    return { port: { ...port, access, bandwidth }, reserved };
  }
  return { port: { ...port, access, bandwidth: { ratedFluidPerSecond: port.rate == null ? null : port.rate / 60 } }, reserved };
}

function powerDropOptions(industry, reserved, occupied) {
  const nominal = industry.ports.find(({ role }) => role === 'power');
  if (!nominal) return [];
  const neighbors = new Map(industry.entities.filter(({ name }) => name === 'medium-electric-pole')
    .map(({ entity_number }) => [entity_number, []]));
  for (const [first, firstConnector, second, secondConnector] of industry.wires) {
    if (firstConnector !== 5 || secondConnector !== 5 || !neighbors.has(first) || !neighbors.has(second)) continue;
    neighbors.get(first).push(second);
    neighbors.get(second).push(first);
  }
  if (!neighbors.has(nominal.entityNumber)) throw new Error(`Invalid power anchor for ${industry.name}.`);
  const supplied = new Set([nominal.entityNumber]);
  for (const pole of supplied) for (const neighbor of neighbors.get(pole)) supplied.add(neighbor);
  const poles = industry.entities.filter(({ entity_number }) => supplied.has(entity_number));
  const { minX, minY, maxX, maxY } = industry.bounds;
  const edges = {
    north: Array.from({ length: maxX - minX }, (_, i) => ({ x: minX + i + 0.5, y: minY - 0.5 })),
    east: Array.from({ length: maxY - minY }, (_, i) => ({ x: maxX + 0.5, y: minY + i + 0.5 })),
    south: Array.from({ length: maxX - minX }, (_, i) => ({ x: minX + i + 0.5, y: maxY + 0.5 })),
    west: Array.from({ length: maxY - minY }, (_, i) => ({ x: minX - 0.5, y: minY + i + 0.5 })),
  };
  const options = [];
  for (const [side, row] of Object.entries(edges)) {
    let best;
    for (const point of row) {
      const key = tileId(point);
      if (occupied.has(key) || reserved.has(key)) continue;
      for (const pole of poles) {
        const distance = Math.hypot(point.x - pole.position.x, point.y - pole.position.y);
        const preferred = pole.entity_number === nominal.entityNumber;
        if (distance > 9 || (best && Number(preferred) < Number(best.preferred)) ||
            (best && preferred === best.preferred && distance >= best.wireTiles)) continue;
        best = { side, addMediumPoleAt: point, connectTo: { entityNumber: pole.entity_number, position: pole.position },
          wireTiles: distance, preferred };
      }
    }
    if (best) {
      const { preferred, ...option } = best;
      options.push(option);
    }
  }
  if (!options.length) throw new Error(`No external power drop reaches the component ${industry.name}.`);
  return options;
}

function checkCopies(occupied, reserved, pitch, name) {
  const used = new Set();
  const routes = new Set();
  for (let row = -1; row <= 1; row++) {
    for (let column = -1; column <= 1; column++) {
      const offset = { x: column * pitch.x, y: row * pitch.y };
      for (const key of occupied) {
        const [x, y] = key.split(',').map(Number);
        const next = tileId(translate({ x, y }, offset));
        if (used.has(next) || routes.has(next)) throw new Error(`Copy of ${name} overlaps an entity or access lane at ${next}.`);
        used.add(next);
      }
      for (const position of reserved) {
        const next = tileId(translate(position, offset));
        if (used.has(next) || routes.has(next)) throw new Error(`Copy of ${name} blocks access at ${next}.`);
        routes.add(next);
      }
    }
  }
  return { verified: true, rows: 3, columns: 3, entityTiles: used.size, accessTiles: routes.size };
}

export function describeExtension(industry, evidence) {
  const occupied = blueprintTiles(industry);
  const entitiesByPosition = new Map(industry.entities.map((entity) => [positionId(entity.position), entity]));
  const parts = industry.ports.filter(({ role }) => role !== 'power')
    .map((port) => inspectMaterialPort(industry, port, occupied, entitiesByPosition, evidence));
  const reserved = parts.flatMap((part) => part.reserved);
  if (industry.terrain?.type === 'shoreline') {
    const { shore, direction } = industry.terrain;
    const { x: dx, y: dy } = cardinal[direction];
    for (let depth = 0; depth <= 2; depth++) {
      for (let across = -1; across <= 1; across++) {
        const point = { x: shore.x + dx * depth - dy * across, y: shore.y + dy * depth + dx * across };
        if (!occupied.has(tileId(point))) reserved.push(point);
      }
    }
  }
  const drops = powerDropOptions(industry, new Set(reserved.map(tileId)), occupied);
  const materialPorts = new Map(parts.map(({ port }) => [positionId(port.position), port]));
  const ports = industry.ports.map((port) => port.role === 'power'
    ? { ...port, access: { wireReachTiles: 9, externalDropOptions: drops } }
    : materialPorts.get(positionId(port.position)));
  const { minX, minY, maxX, maxY } = industry.bounds;
  const pitch = { x: maxX - minX + clearance, y: maxY - minY + clearance };
  const geometryCheck = checkCopies(occupied, [...reserved, ...drops.map(({ addMediumPoleAt }) => addMediumPoleAt)], pitch, industry.name);
  return { ports, repeat: { pitch, clearAisleTiles: clearance,
    offsets: { east: { x: pitch.x, y: 0 }, west: { x: -pitch.x, y: 0 },
      south: { x: 0, y: pitch.y }, north: { x: 0, y: -pitch.y } },
    requiresMatchingTerrain: industry.terrain?.type ?? null, geometryCheck } };
}
