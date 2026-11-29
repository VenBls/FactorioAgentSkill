const moves = [
  { x: 1, y: 0, direction: 4 }, { x: 0, y: 1, direction: 8 },
  { x: -1, y: 0, direction: 12 }, { x: 0, y: -1, direction: 0 },
];

const key = ({ x, y }) => `${x},${y}`;
const offset = (p, delta, distance = 1) => ({ x: p.x + delta.x * distance, y: p.y + delta.y * distance });
const opposite = (direction) => (direction + 8) % 16;

export function routePipeNetworks({ ports, occupied, add, bounds }) {
  const placed = new Map();
  const underground = [];
  function within({ x, y }) {
    return x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY;
  }

  function addPipe(fluid, point, direction) {
    const existing = placed.get(key(point));
    if (existing) {
      if (existing.fluid !== fluid || existing.direction !== direction) throw new Error(`Pipe conflict at ${key(point)}`);
      return;
    }
    const entity = add(direction === undefined ? 'pipe' : 'pipe-to-ground', point.x + 0.5, point.y + 0.5,
      direction === undefined ? {} : { direction });
    const pipe = { ...point, direction, fluid, entity };
    placed.set(key(point), pipe);
    if (direction !== undefined) underground.push(pipe);
  }

  function exposes(pipe, direction) {
    return pipe.direction === undefined || pipe.direction === direction;
  }

  function canPlace(fluid, point, direction) {
    if (!within(point) || occupied.has(key(point))) return false;
    return moves.every((delta) => {
      if (direction !== undefined && direction !== delta.direction) return true;
      const other = placed.get(key(offset(point, delta)));
      return !other || other.fluid === fluid || !exposes(other, opposite(delta.direction));
    });
  }

  function canTunnel(point, direction) {
    const delta = moves.find((candidate) => candidate.direction === opposite(direction));
    return underground.every((other) => {
      if (other.direction !== opposite(direction)) return true;
      for (let length = 1; length <= 10; length++) {
        if (key(offset(point, delta, length)) === key(other)) return false;
      }
      return true;
    });
  }

  function route(fluid, source, targetKeys, useUnderground) {
    const origin = key(source);
    const frontier = [source];
    const previous = new Map([[origin, null]]);
    for (const point of frontier) {
      if (targetKeys.has(key(point))) {
        const steps = [];
        for (let edge = previous.get(key(point)); edge; edge = previous.get(key(edge.from))) steps.unshift(edge);
        return steps;
      }
      for (const delta of moves) {
        const adjacent = offset(point, delta);
        const neighbor = placed.get(key(adjacent));
        const connects = neighbor?.fluid === fluid && exposes(neighbor, opposite(delta.direction)) && neighbor.direction === undefined;
        if (!previous.has(key(adjacent)) && (connects || canPlace(fluid, adjacent))) {
          previous.set(key(adjacent), { from: point, to: adjacent });
          frontier.push(adjacent);
        }
        if (!useUnderground || !canPlace(fluid, adjacent, opposite(delta.direction)) || !canTunnel(adjacent, opposite(delta.direction))) continue;
        for (let length = 10; length >= 2; length--) {
          const other = offset(adjacent, delta, length);
          const landing = offset(other, delta);
          if (previous.has(key(landing)) || !canPlace(fluid, other, delta.direction) || !canTunnel(other, delta.direction)) continue;
          const peer = placed.get(key(landing));
          if (peer?.fluid !== fluid && !canPlace(fluid, landing)) continue;
          if (peer?.direction !== undefined) continue;
          previous.set(key(landing), { from: point, to: landing, tunnel: { from: adjacent, to: other, direction: delta.direction } });
          frontier.push(landing);
        }
      }
    }
    return null;
  }

  for (const [fluid, points] of ports) {
    for (const point of points) {
      const existing = placed.get(key(point));
      if (existing?.fluid === fluid) continue;
      if (!canPlace(fluid, point)) throw new Error(`Blocked ${fluid} connector at ${key(point)}`);
      addPipe(fluid, point);
    }
  }

  for (const [fluid, points] of ports) {
    const known = new Set([key(points[0])]);
    for (const point of points.slice(1)) {
      if (known.has(key(point))) continue;
      const path = route(fluid, point, known, false) ?? route(fluid, point, known, true);
      if (!path) throw new Error(`Cannot route ${fluid} from ${key(point)}`);
      for (const { from, to, tunnel } of path) {
        if (tunnel) {
          addPipe(fluid, tunnel.from, opposite(tunnel.direction));
          addPipe(fluid, tunnel.to, tunnel.direction);
        }
        addPipe(fluid, to);
        known.add(key(from));
        known.add(key(to));
      }
    }
  }

  for (const pipe of placed.values()) {
    for (const delta of moves) {
      if (!exposes(pipe, delta.direction)) continue;
      const neighbor = placed.get(key(offset(pipe, delta)));
      if (neighbor && neighbor.fluid !== pipe.fluid && exposes(neighbor, opposite(delta.direction))) {
        throw new Error(`Pipes for ${pipe.fluid} and ${neighbor.fluid} cross at ${key(pipe)}`);
      }
    }
  }
  return { pipes: [...placed.values()].map(({ entity, fluid }) => ({ name: entity.name, position: entity.position, fluid })) };
}
