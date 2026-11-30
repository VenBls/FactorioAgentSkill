import { createRouter } from './routing.mjs';

const copper = 5;
const maximumLinks = 5;
const reach = Object.freeze({
  'small-electric-pole': 7.5,
  'medium-electric-pole': 9,
  'big-electric-pole': 32,
  substation: 18,
});
const relayName = 'big-electric-pole';
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const key = ({ x, y }) => `${x},${y}`;

class Components {
  parents = new Map();
  count = 0;

  add(id) {
    this.parents.set(id, id);
    this.count++;
  }

  find(id) {
    const parent = this.parents.get(id);
    if (id === parent) return id;
    const root = this.find(parent);
    this.parents.set(id, root);
    return root;
  }

  join(a, b) {
    const first = this.find(a);
    const second = this.find(b);
    if (first === second) return;
    this.parents.set(second, first);
    this.count--;
  }
}

class Frontier {
  values = [];

  push(value) {
    const { values } = this;
    let index = values.length;
    while (index > 0 && values[(index - 1) >> 1].score > value.score) {
      values[index] = values[(index - 1) >> 1];
      index = (index - 1) >> 1;
    }
    values[index] = value;
  }

  pop() {
    const { values } = this;
    const first = values[0];
    const last = values.pop();
    if (values.length) {
      let index = 0;
      for (;;) {
        let child = 2 * index + 1;
        if (child >= values.length) break;
        if (child + 1 < values.length && values[child + 1].score < values[child].score) child++;
        if (values[child].score >= last.score) break;
        values[index] = values[child];
        index = child;
      }
      values[index] = last;
    }
    return first;
  }
}

function tilesOfRelay({ x, y }) {
  return [`${x - 1},${y - 1}`, `${x - 1},${y}`, `${x},${y - 1}`, `${x},${y}`];
}

function eligibleRelays(pole, stride, isFree) {
  const center = pole.position;
  const radius = reach[pole.name];
  const points = [];
  for (let x = Math.ceil((center.x - radius) / stride) * stride; x <= center.x + radius; x += stride) {
    for (let y = Math.ceil((center.y - radius) / stride) * stride; y <= center.y + radius; y += stride) {
      const candidate = { x, y };
      if (distance(candidate, center) <= radius && isFree(candidate)) points.push(candidate);
    }
  }
  return points;
}

function makeSteps(stride) {
  const steps = [];
  const max = Math.floor(reach[relayName] / stride) * stride;
  for (let dx = -max; dx <= max; dx += stride) {
    for (let dy = -max; dy <= max; dy += stride) {
      if ((Math.abs(dx) < 2 && Math.abs(dy) < 2) || Math.hypot(dx, dy) > reach[relayName]) continue;
      steps.push({ dx, dy });
    }
  }
  return steps;
}

const stepsByStride = new Map([4, 2, 1].map((stride) => [stride, makeSteps(stride)]));

function findRelays(first, last, occupied, stride, margin, budget) {
  const free = (position) => tilesOfRelay(position).every((tile) => !occupied.has(tile));
  const starts = eligibleRelays(first, stride, free);
  if (!starts.length || !eligibleRelays(last, stride, free).length) return null;
  const endReach = reach[last.name];
  const left = Math.min(first.position.x, last.position.x) - margin;
  const right = Math.max(first.position.x, last.position.x) + margin;
  const top = Math.min(first.position.y, last.position.y) - margin;
  const bottom = Math.max(first.position.y, last.position.y) + margin;
  const best = new Map();
  const queued = new Frontier();
  const freeByCenter = new Map();
  const steps = stepsByStride.get(stride);

  function enqueue(position, hops, previous) {
    if (position.x < left || position.x > right || position.y < top || position.y > bottom) return;
    const id = key(position);
    if ((best.get(id) ?? Infinity) <= hops) return;
    if (!freeByCenter.has(id)) freeByCenter.set(id, free(position));
    if (!freeByCenter.get(id)) return;
    const remainingDistance = Math.max(0, distance(position, last.position) - endReach);
    best.set(id, hops);
    queued.push({ position, id, hops, previous, score: hops + 1.06 * remainingDistance / reach[relayName] });
  }

  for (const point of starts) enqueue(point, 1, null);
  let expanded = 0;
  while (queued.values.length && expanded < budget) {
    const current = queued.pop();
    if (best.get(current.id) !== current.hops) continue;
    if (distance(current.position, last.position) <= endReach) {
      const points = [];
      for (let node = current; node; node = node.previous) points.push(node.position);
      return points.reverse();
    }
    expanded++;
    const { x, y } = current.position;
    for (const { dx, dy } of steps) enqueue({ x: x + dx, y: y + dy }, current.hops + 1, current);
  }
  return null;
}

function closestUnconnected(poles, connectedTo, components, counts, abandoned, exposed) {
  const connected = [];
  const outside = [];
  for (const pole of poles) {
    if ((counts.get(pole.entity_number) ?? 0) >= maximumLinks || !exposed(pole)) continue;
    (components.find(pole.entity_number) === connectedTo ? connected : outside).push(pole);
  }
  let best;
  let minimum = Infinity;
  for (const first of connected) {
    for (const last of outside) {
      const cost = distance(first.position, last.position);
      if (cost >= minimum || abandoned.has(`${first.entity_number},${last.entity_number}`)) continue;
      minimum = cost;
      best = { first, last };
    }
  }
  return best;
}

export function createPowerPlan(entities, wires = [], anchors = [], occupiedTiles, { isAvailable } = {}) {
  const occupied = new Set(occupiedTiles ?? createRouter(entities).occupied);
  const relayObstacles = {
    has(key) {
      if (occupied.has(key)) return true;
      if (!isAvailable) return false;
      const [x, y] = key.split(",").map(Number);
      return !isAvailable({ x, y });
    },
  };
  const all = [...entities];
  const joinedWires = [...wires];
  const addedPoles = [];
  const addedWires = [];
  const poles = entities.filter(({ name }) => Object.hasOwn(reach, name));
  const indexed = new Map(poles.map((pole) => [pole.entity_number, pole]));
  if (poles.length !== indexed.size || poles.some(({ entity_number }) => !Number.isSafeInteger(entity_number))) {
    throw new Error('Each existing pole requires a distinct global entity number.');
  }
  const points = new Map(poles.map((pole) => [key(pole.position), pole]));
  const resolvedAnchors = anchors.map((anchor) => {
    const id = typeof anchor === 'number' ? anchor : anchor.entityNumber ?? anchor.entity_number;
    const byPosition = typeof anchor === 'object' && (anchor.position ?? anchor);
    const resolved = (byPosition ? points.get(key(byPosition)) : null) ?? indexed.get(id);
    if (!resolved) throw new Error(`Cannot locate power anchor ${JSON.stringify(anchor)}.`);
    return resolved.entity_number;
  });
  const root = resolvedAnchors[0] ?? poles[0]?.entity_number;
  if (!root) throw new Error('The plan has no existing electrical pole.');
  const counts = new Map();
  const union = new Components();
  for (const { entity_number } of poles) union.add(entity_number);
  for (const [first, connectorA, last, connectorB] of wires) {
    if (connectorA !== copper || connectorB !== copper) continue;
    if (!indexed.has(first) || !indexed.has(last)) continue;
    if (distance(indexed.get(first).position, indexed.get(last).position) > Math.min(reach[indexed.get(first).name], reach[indexed.get(last).name])) {
      throw new Error(`Existing copper wire ${first}–${last} exceeds pole reach.`);
    }
    counts.set(first, (counts.get(first) ?? 0) + 1);
    counts.set(last, (counts.get(last) ?? 0) + 1);
    union.join(first, last);
  }
  const networksBefore = union.count;

  function connect(first, last) {
    const a = first.entity_number;
    const b = last.entity_number;
    if ((counts.get(a) ?? 0) >= maximumLinks || (counts.get(b) ?? 0) >= maximumLinks) return false;
    if (distance(first.position, last.position) > Math.min(reach[first.name], reach[last.name])) return false;
    if (union.find(a) === union.find(b)) return true;
    const wire = [a, copper, b, copper];
    addedWires.push(wire);
    joinedWires.push(wire);
    counts.set(a, (counts.get(a) ?? 0) + 1);
    counts.set(b, (counts.get(b) ?? 0) + 1);
    union.join(a, b);
    return true;
  }

  // Connect adjacent warehouse poles and distinct branches that already have wire reach.
  for (let first = 0; first < poles.length; first++) {
    for (let last = first + 1; last < poles.length; last++) {
      if (union.find(poles[first].entity_number) !== union.find(poles[last].entity_number)) connect(poles[first], poles[last]);
    }
  }

  let nextId = all.reduce((greatest, entry) => Math.max(greatest, entry.entity_number ?? 0), 0) + 1;
  const abandoned = new Set();
  const exposure = new Map();
  function exposed(pole) {
    if (!exposure.has(pole.entity_number)) {
      const free = (position) => tilesOfRelay(position).every((tile) => !relayObstacles.has(tile));
      exposure.set(pole.entity_number, eligibleRelays(pole, 1, free).length > 0);
    }
    return exposure.get(pole.entity_number);
  }

  while (union.count > 1) {
    const pair = closestUnconnected(poles, union.find(root), union, counts, abandoned, exposed);
    if (!pair) {
      const remaining = poles.filter((pole) => union.find(pole.entity_number) !== union.find(root));
      throw new Error(`Could not join ${union.count - 1} electrical networks with available pole sites. Example: ${key(remaining[0].position)}.`);
    }
    const { first, last } = pair;
    const route = findRelays(first, last, relayObstacles, 4, 72, 3000)
      ?? findRelays(first, last, relayObstacles, 2, 112, 3500)
      ?? findRelays(first, last, relayObstacles, 1, 144, 1600);
    if (!route) {
      abandoned.add(`${first.entity_number},${last.entity_number}`);
      continue;
    }
    let previous = first;
    for (const position of route) {
      const tiles = tilesOfRelay(position);
      if (tiles.some((tile) => relayObstacles.has(tile))) throw new Error(`Relay overlaps occupied tile near ${key(position)}.`);
      for (const tile of tiles) occupied.add(tile);
      const relay = { entity_number: nextId++, name: relayName, position };
      all.push(relay);
      poles.push(relay);
      addedPoles.push(relay);
      union.add(relay.entity_number);
      if (!connect(previous, relay)) throw new Error(`Copper relay ${relay.entity_number} cannot reach its neighbor.`);
      previous = relay;
    }
    if (!connect(previous, last)) throw new Error(`Copper relay cannot reach endpoint ${last.entity_number}.`);
  }

  const maximumCopperDegree = Math.max(0, ...counts.values());
  if (maximumCopperDegree > maximumLinks) throw new Error(`An existing electrical pole has ${maximumCopperDegree} copper links.`);
  return { entities: all, wires: joinedWires, addedPoles, addedWires, networksBefore, networksAfter: union.count,
    root, anchorIds: resolvedAnchors, occupiedTiles: occupied, maximumCopperDegree };
}
