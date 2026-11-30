const steps = [
  { x: 0, y: -1, direction: 0 },
  { x: 1, y: 0, direction: 4 },
  { x: 0, y: 1, direction: 8 },
  { x: -1, y: 0, direction: 12 },
];
const point = ({ x, y }) => ({ x: Math.floor(x), y: Math.floor(y) });
const tileKey = ({ x, y }) => x + ',' + y;
const opposite = (direction) => (direction + 8) % 16;
const stepBy = (direction) => steps[direction / 4];
const shifted = (p, d, distance = 1) => ({ x: p.x + d.x * distance, y: p.y + d.y * distance });

const footprints = {
  'straight-rail': [2, 2],
  'curved-rail-a': [7, 5],
  'curved-rail-b': [7, 7],
  'half-diagonal-rail': [5, 5],
  'train-stop': [2, 2],
  'assembling-machine-2': [3, 3],
  'assembling-machine-3': [3, 3],
  'electric-mining-drill': [3, 3],
  'steel-furnace': [2, 2],
  'stone-furnace': [2, 2],
  'electric-furnace': [3, 3],
  'chemical-plant': [3, 3],
  'oil-refinery': [5, 5],
  'steam-engine': [3, 5],
  'steam-turbine': [3, 5],
  'heat-exchanger': [3, 2],
  'nuclear-reactor': [5, 5],
  centrifuge: [3, 3],
  boiler: [3, 2],
  pump: [1, 2],
  pumpjack: [3, 3],
  'offshore-pump': [1, 2],
  'storage-tank': [3, 3],
  'fast-splitter': [2, 1],
  'big-electric-pole': [2, 2],
  substation: [2, 2],
  roboport: [4, 4],
  'arithmetic-combinator': [1, 2],
  'decider-combinator': [1, 2],
};

function boxesFor(entity) {
  let [width, height] = footprints[entity.name] ?? [1, 1];
  if (entity.direction % 8 === 4) [width, height] = [height, width];
  const x = Math.floor(entity.position.x - width / 2 + 0.1);
  const y = Math.floor(entity.position.y - height / 2 + 0.1);
  return { x, y, width, height };
}

class Queue {
  items = [];

  push(item) {
    const { items } = this;
    let at = items.length;
    while (at > 0 && items[(at - 1) >> 1].score > item.score) {
      items[at] = items[(at - 1) >> 1];
      at = (at - 1) >> 1;
    }
    items[at] = item;
  }

  pop() {
    const { items } = this;
    const first = items[0];
    const last = items.pop();
    if (!items.length) return first;
    let at = 0;
    for (;;) {
      let child = at * 2 + 1;
      if (child >= items.length) break;
      if (child + 1 < items.length && items[child + 1].score < items[child].score) child++;
      if (items[child].score >= last.score) break;
      items[at] = items[child];
      at = child;
    }
    items[at] = last;
    return first;
  }
}

export function createRouter(existing, { isAvailable, isolateBelts = false } = {}) {
  const occupied = new Set();
  const pipeConnections = new Map();
  const beltInputs = new Map();
  const tunnels = new Set();
  const reservedEntrances = new Map();
  const entities = [];
  const boosterPoles = [];
  function beltCanReceive(position, ...allowedSources) {
    const arrivals = beltInputs.get(tileKey(point(position)));
    return !arrivals || arrivals.every((cell) => allowedSources.includes(cell));
  }
  function reserve(entity) {
    const { x, y, width, height } = boxesFor(entity);
    for (let xx = x; xx < x + width; xx++) for (let yy = y; yy < y + height; yy++) occupied.add(tileKey({ x: xx, y: yy }));
    const center = tileKey(point(entity.position));
    const beltOutput = entity.name.endsWith('transport-belt') || entity.name.endsWith('splitter') ||
      (entity.name.endsWith('underground-belt') && entity.type === 'output');
    if (isolateBelts && beltOutput) {
      const direction = stepBy(entity.direction ?? 0);
      for (let dx = 0; dx < width; dx++) for (let dy = 0; dy < height; dy++) {
        const cell = { x: x + dx, y: y + dy };
        const ingress = tileKey(shifted(cell, direction));
        const arrivals = beltInputs.get(ingress) ?? [];
        arrivals.push(tileKey(cell));
        beltInputs.set(ingress, arrivals);
      }
    }
    if (entity.name === 'pipe') pipeConnections.set(center, [0, 4, 8, 12]);
    if (entity.name === 'pipe-to-ground') pipeConnections.set(center, [entity.direction]);
    if (entity.name === 'pipe-to-ground' || entity.name.includes('underground-belt')) {
      const belt = entity.name !== 'pipe-to-ground';
      const dir = belt ? entity.direction + (entity.type === 'input' ? 0 : 8) : entity.direction + 8;
      const delta = stepBy(dir % 16);
      for (let d = 0; d <= 1; d++) tunnels.add((belt ? 'belt' : 'pipe') + ':' + (dir % 8) + ':' + tileKey(shifted(point(entity.position), delta, d)));
    }
  }
  for (const entity of existing) reserve(entity);

  function protectEndpoints(links) {
    for (const { source, destination } of links) {
      for (const [port, branch] of [[source, source.direction], [destination, opposite(destination.direction)]]) {
        const center = point(port.position);
        const owner = tileKey(center);
        const outer = tileKey(shifted(center, stepBy(branch)));
        if (!reservedEntrances.has(outer)) reservedEntrances.set(outer, new Set());
        reservedEntrances.get(outer).add(owner);
      }
    }
  }

  function add(name, p, extras = {}) {
    const pos = { x: p.x + 0.5, y: p.y + 0.5 };
    if (occupied.has(tileKey(p))) throw new Error('Link conflicts with a placed entity at ' + tileKey(p));
    const entity = { name, position: pos, ...extras };
    entities.push(entity);
    reserve(entity);
    return entity;
  }

  function route(source, destination) {
    if (source.medium !== destination.medium) throw new Error('Mismatched station and factory interfaces');
    const medium = source.medium;
    const belt = medium === 'belt';
    const sourcePoint = point(source.position);
    const targetPoint = point(destination.position);
    const sourceKey = tileKey(sourcePoint);
    const targetKey = tileKey(targetPoint);
    function safe(p, outward) {
      const k = tileKey(p);
      const allowed = reservedEntrances.get(k);
      if (isAvailable?.(p) === false || occupied.has(k) || (allowed && !allowed.has(sourceKey) && !allowed.has(targetKey))) return false;
      if (belt) return beltCanReceive(p, sourceKey);
      return steps.every((d) => {
        if (outward != null && d.direction !== outward) return true;
        const neighbor = tileKey(shifted(p, d));
        return neighbor === sourceKey || neighbor === targetKey ||
          !pipeConnections.get(neighbor)?.includes(opposite(d.direction));
      });
    }
    const forbiddenStates = new Set();
    function search(margin, budget) {
      const minX = Math.min(sourcePoint.x, targetPoint.x) - margin;
      const maxX = Math.max(sourcePoint.x, targetPoint.x) + margin;
      const minY = Math.min(sourcePoint.y, targetPoint.y) - margin;
      const maxY = Math.max(sourcePoint.y, targetPoint.y) + margin;
      const frontier = new Queue();
      const best = new Map();
      function push(p, heading, mode, cost, previous) {
        if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) return;
        const key = tileKey(p) + ':' + heading + ':' + mode;
        if (forbiddenStates.has(key) || (best.get(key) ?? Infinity) <= cost) return;
        best.set(key, cost);
        frontier.push({
          p, heading, mode, key, cost, previous,
          score: cost + 1.42 * (Math.abs(p.x - targetPoint.x) + Math.abs(p.y - targetPoint.y)),
        });
      }
      push(sourcePoint, source.direction, 'start', 0);
      if (!belt) {
        for (const step of steps) {
          if (step.direction !== source.direction) push(sourcePoint, step.direction, 'start', 1);
        }
      }
      let expanded = 0;
      while (frontier.items.length && expanded < budget) {
        const state = frontier.pop();
        if (best.get(state.key) !== state.cost) continue;
        expanded++;
        if (tileKey(state.p) === targetKey) return state;
        const candidates = state.mode === 'straight' || state.mode === 'start'
          ? [stepBy(state.heading)]
          : steps.filter((d) => d.direction !== opposite(state.heading));
        for (const d of candidates) {
          const candidate = shifted(state.p, d);
          const bend = d.direction === state.heading ? 0 : 0.35;
          if (state.mode !== 'entrance' && tileKey(candidate) === targetKey && (!belt || d.direction === destination.direction)) {
            push(candidate, d.direction, 'end', state.cost + 1 + bend, state);
          } else if (state.mode !== 'entrance' && safe(candidate)) {
            push(candidate, d.direction, 'ground', state.cost + 1 + bend, state);
          } else if (state.mode !== 'entrance' && !belt && safe(candidate, opposite(d.direction))) {
            push(candidate, d.direction, 'entrance', state.cost + 1 + bend, state);
          }
          if ((state.mode !== 'ground' && state.mode !== 'entrance') || d.direction !== state.heading ||
              !safe(state.p, opposite(d.direction))) continue;
          const limit = belt ? 7 : 10;
          let obstruction = state.mode === 'entrance';
          for (let distance = 2; distance <= limit; distance++) {
            const end = shifted(state.p, d, distance);
            const channel = medium + ':' + (d.direction % 8) + ':';
            const traversed = shifted(state.p, d, distance - 1);
            if (tunnels.has(channel + tileKey(traversed))) break;
            if (!safe(traversed)) obstruction = true;
            if (!obstruction || !safe(end, d.direction) || tunnels.has(channel + tileKey(end))) continue;
            push(end, d.direction, 'straight', state.cost + distance + 1.65, state);
          }
        }
      }
    }

    let path;
    for (let retry = 0; retry < 5; retry++) {
      const solved = search(18, 8000) ?? search(54, 18000) ?? search(160, 30000);
      if (!solved) break;
      const candidate = [];
      for (let node = solved; node; node = node.previous) candidate.unshift(node);
      const firstVisits = new Map();
      for (const state of candidate) {
        const key = tileKey(state.p);
        if (firstVisits.has(key)) {
          forbiddenStates.add(firstVisits.get(key).key);
          break;
        }
        firstVisits.set(key, state);
      }
      if (firstVisits.size === candidate.length) {
        path = candidate;
        break;
      }
    }
    if (!path) throw new Error(`No ${medium} link for ${source.item ?? source.fluid}: ${sourceKey} → ${targetKey}`);
    const visited = new Set(path.map(({ p }) => tileKey(p)));
    const boosters = new Map();
    if (!belt) {
      let lastSection = path[0].p;
      for (let i = 2; i < path.length - 3; i++) {
        const a = path[i], b = path[i + 1], c = path[i + 2];
        const diameter = Math.max(Math.abs(a.p.x - lastSection.x), Math.abs(a.p.y - lastSection.y));
        if (diameter < 185 || ![a, b, c].every((step) => step.mode === 'ground') ||
            a.heading !== b.heading || b.heading !== c.heading) continue;
        const side = stepBy((b.heading + 4) % 16);
        const points = [-3, 3, -2, 2].map((n) => shifted(a.p, side, n));
        const pole = points.find((p) => !visited.has(tileKey(p)) && !occupied.has(tileKey(p)));
        if (!pole) continue;
        boosters.set(i, pole);
        visited.add(tileKey(pole));
        lastSection = b.p;
        i++;
      }
    }
    for (let i = 1; i < path.length - 1; i++) {
      const here = path[i];
      const next = path[i + 1];
      if (boosters.has(i)) {
        const entity = { name: 'pump', direction: next.heading, position: {
          x: (here.p.x + next.p.x) / 2 + 0.5,
          y: (here.p.y + next.p.y) / 2 + 0.5,
        } };
        entities.push(entity);
        reserve(entity);
        boosterPoles.push(add('medium-electric-pole', boosters.get(i)).position);
        i++;
        continue;
      }
      if (next.mode === 'straight') {
        add(belt ? 'fast-underground-belt' : 'pipe-to-ground', here.p,
          belt ? { direction: next.heading, type: 'input' } : { direction: opposite(next.heading) });
        const channel = medium + ':' + (next.heading % 8) + ':';
        const delta = stepBy(next.heading);
        const distance = Math.abs(here.p.x - next.p.x) + Math.abs(here.p.y - next.p.y);
        for (let j = 0; j <= distance; j++) tunnels.add(channel + tileKey(shifted(here.p, delta, j)));
      } else if (here.mode === 'straight') {
        add(belt ? 'fast-underground-belt' : 'pipe-to-ground', here.p,
          belt ? { direction: here.heading, type: 'output' } : { direction: here.heading });
      } else {
        add(belt ? 'fast-transport-belt' : 'pipe', here.p, belt ? { direction: next.heading } : {});
      }
    }
    return { distance: Math.abs(sourcePoint.x - targetPoint.x) + Math.abs(sourcePoint.y - targetPoint.y),
      stages: path.length, boosters: boosters.size };
  }
  return { entities, route, occupied, reserve, protectEndpoints, boosterPoles, beltCanReceive };
}
