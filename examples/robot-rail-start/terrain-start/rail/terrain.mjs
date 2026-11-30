import { buildCorridor, directionBetween, distance, laneOffset, moved, positionKey, simplify } from './geometry.mjs';

const halfWidth = laneOffset + 2;
const turnDistance = 42;

export class TileField {
  constructor(survey, extras = []) {
    const { left, top, right, bottom } = survey.bounds;
    this.bounds = survey.bounds;
    this.width = right - left;
    this.height = bottom - top;
    const width = this.width;
    const height = this.height;
    if (survey.waterRows.length !== height || survey.waterRows.some((row) => row.length !== width)) {
      throw new RangeError('Rail routing needs a complete, rectangular terrain survey');
    }
    const cells = new Uint8Array(width * height);
    this.marked = cells;
    const mark = (minX, minY, maxX, maxY) => {
      minX = Math.max(left, Math.floor(minX));
      minY = Math.max(top, Math.floor(minY));
      maxX = Math.min(right - 1, Math.floor(maxX));
      maxY = Math.min(bottom - 1, Math.floor(maxY));
      for (let y = minY; y <= maxY; y++) cells.fill(1, (y - top) * width + minX - left, (y - top) * width + maxX - left + 1);
    };
    for (const [index, row] of survey.waterRows.entries()) {
      for (let x = 0; x < width; x++) cells[index * width + x] = row[x] !== '.';
    }
    for (const [x, y, , minX = x - 2, minY = y - 2, maxX = x + 2, maxY = y + 2] of survey.cliffs ?? []) {
      mark(minX, minY, maxX - 0.001, maxY - 0.001);
    }
    for (const deposit of Object.values(survey.ores ?? {})) {
      for (const [x, y] of deposit) mark(x, y, x, y);
    }
    for (const group of extras) for (const rect of group) mark(...rect);
    const stride = width + 1;
    const sums = new Uint32Array(stride * (height + 1));
    for (let y = 0; y < height; y++) {
      let row = 0;
      for (let x = 0; x < width; x++) {
        row += cells[y * width + x];
        sums[(y + 1) * stride + x + 1] = row + sums[y * stride + x + 1];
      }
    }
    this.sums = sums;
  }

  hit(minX, minY, maxX, maxY) {
    const { left, top, right, bottom } = this.bounds;
    const x0 = Math.floor(minX) - left;
    const y0 = Math.floor(minY) - top;
    const x1 = Math.floor(maxX) - left + 1;
    const y1 = Math.floor(maxY) - top + 1;
    if (x0 < 0 || y0 < 0 || maxX >= right || maxY >= bottom) return true;
    const stride = this.width + 1;
    const sums = this.sums;
    return sums[y1 * stride + x1] - sums[y0 * stride + x1] - sums[y1 * stride + x0] + sums[y0 * stride + x0] !== 0;
  }

  countCell(x, y) {
    const { left, top, right, bottom } = this.bounds;
    if (x < left || x >= right || y < top || y >= bottom) return -1;
    return this.marked[(y - top) * this.width + x - left];
  }
}

export function corridorSection(a, b, heading, width = halfWidth) {
  return [
    Math.min(a.x, b.x) - (heading % 2 ? width : 1),
    Math.min(a.y, b.y) - (heading % 2 ? 1 : width),
    Math.max(a.x, b.x) + (heading % 2 ? width : 1),
    Math.max(a.y, b.y) + (heading % 2 ? 1 : width),
  ];
}

export function clearStraight(field, a, b, heading) {
  if (heading % 2 === 0) {
    const minX = Math.min(a.x, b.x) - 1;
    const maxX = Math.max(a.x, b.x) + 1;
    for (const offset of [-laneOffset, 0, laneOffset]) {
      const y = a.y + offset;
      if (field.hit(minX, y - 1.999, maxX, y + 1.999)) return false;
    }
  } else {
    const minY = Math.min(a.y, b.y) - 1;
    const maxY = Math.max(a.y, b.y) + 1;
    for (const offset of [-laneOffset, 0, laneOffset]) {
      const x = a.x + offset;
      if (field.hit(x - 1.999, minY, x + 1.999, maxY)) return false;
    }
  }
  return true;
}

// Match the surveyed rail and depot clearance envelopes from the material router.
const dimensions = { 'straight-rail': [2, 2], 'curved-rail-a': [7, 5], 'curved-rail-b': [7, 7],
  'half-diagonal-rail': [5, 5], 'big-electric-pole': [2, 2], 'train-stop': [2, 2], 'storage-tank': [3, 3],
  'electric-mining-drill': [3, 3], 'pumpjack': [3, 3], 'offshore-pump': [1, 2], 'pump': [1, 2],
  'fast-splitter': [2, 1] };

export function footprint(row) {
  let [width, height] = dimensions[row.name] ?? [1, 1];
  if (row.direction % 8 === 4) [width, height] = [height, width];
  const { x, y } = row.position;
  const left = Math.floor(x - width / 2 + 0.1);
  const top = Math.floor(y - height / 2 + 0.1);
  return [left, top, left + width - 0.001, top + height - 0.001];
}

const cornerOffsets = new Map();
for (let incoming = 0; incoming < 4; incoming++) {
  for (const outgoing of [(incoming + 1) % 4, (incoming + 3) % 4]) {
    const origin = { x: 0, y: 0 };
    const path = [moved(origin, incoming, -44), origin, moved(origin, outgoing, 44)];
    cornerOffsets.set(incoming * 4 + outgoing, buildCorridor(path, { terminal: false })
      .entities.filter(({ name }) => name.startsWith('curved-rail')).map(footprint));
  }
}

function cornerIsClear(field, point, incoming, outgoing) {
  for (const [left, top, right, bottom] of cornerOffsets.get(incoming * 4 + outgoing)) {
    if (field.hit(point.x + left, point.y + top, point.x + right, point.y + bottom)) return false;
  }
  return true;
}

class Queue {
  rows = [];

  add(value) {
    const rows = this.rows;
    let at = rows.length;
    rows.push(value);
    while (at) {
      const parent = (at - 1) >> 1;
      if (rows[parent].score <= value.score) break;
      rows[at] = rows[parent];
      at = parent;
    }
    rows[at] = value;
  }

  shift() {
    const rows = this.rows;
    const smallest = rows[0];
    const last = rows.pop();
    if (!rows.length) return smallest;
    let at = 0;
    while (at * 2 + 1 < rows.length) {
      let child = at * 2 + 1;
      if (child + 1 < rows.length && rows[child + 1].score < rows[child].score) child++;
      if (rows[child].score >= last.score) break;
      rows[at] = rows[child];
      at = child;
    }
    rows[at] = last;
    return smallest;
  }
}

export function routeTerrain(field, source, target, incoming, outgoing, options = {}) {
  const guarded = options.guarded ?? [];
  function clearApproach(a, b, heading) {
    if (!clearStraight(field, a, b, heading)) return false;
    const vertical = heading % 2 === 1;
    for (const { position, direction } of guarded) {
      if (direction % 2 === heading % 2) continue;
      const across = vertical ? a.x - position.x : a.y - position.y;
      if (Math.abs(across) > 14) continue;
      const x = vertical ? a.y : a.x;
      const y = vertical ? b.y : b.x;
      const center = vertical ? position.y : position.x;
      if (Math.min(x, y) - 9 <= center && Math.max(x, y) + 9 >= center) return false;
    }
    return true;
  }
  const lead = moved(source, incoming, 22);
  const firstDistance = distance(source, target);
  if (incoming === outgoing && firstDistance > 0 &&
      positionKey(moved(source, incoming, firstDistance)) === positionKey(target) &&
      clearApproach(source, target, incoming)) {
    return { points: [source, target], length: firstDistance, expanded: 0 };
  }
  if (!clearApproach(source, lead, incoming)) return null;
  const queue = new Queue();
  const reached = new Map();
  const size = field.width;
  const { left, top } = field.bounds;
  const maxLength = options.maxLength ?? firstDistance * 2.5 + 300;
  function add(point, dir, cost, from) {
    const remaining = distance(point, target);
    if (cost + remaining > maxLength) return;
    const key = ((point.x - left + (point.y - top) * size) * 4) + dir;
    if ((reached.get(key) ?? Infinity) <= cost) return;
    reached.set(key, cost);
    const score = cost + 1.25 * remaining;
    queue.add({ ...point, dir, cost, from, key, score });
  }
  add(lead, incoming, 22, null);
  let expanded = 0;
  while (queue.rows.length && expanded < 180_000) {
    const current = queue.shift();
    if (current.cost !== reached.get(current.key)) continue;
    expanded++;
    if (current.x === target.x && current.y === target.y && current.dir === outgoing) {
      const trail = [];
      for (let next = current; next; next = next.from) trail.push({ x: next.x, y: next.y });
      const points = simplify([source, ...trail.reverse()]);
      return { points, length: points.slice(1).reduce((sum, p, index) => sum + distance(points[index], p), 0), expanded };
    }
    const next = moved(current, current.dir, 2);
    if (clearApproach(current, next, current.dir)) add(next, current.dir, current.cost + 2, current);
    for (const turn of [(current.dir + 1) % 4, (current.dir + 3) % 4]) {
      const direct = distance(current, target);
      if (turn === outgoing && direct >= 22 && direct < turnDistance &&
          positionKey(moved(current, turn, direct)) === positionKey(target) &&
          clearApproach(current, target, turn) && cornerIsClear(field, current, current.dir, turn)) {
        add(target, turn, current.cost + direct + 10, current);
      }
      const afterBend = moved(current, turn, turnDistance);
      if (clearApproach(current, afterBend, turn) && cornerIsClear(field, current, current.dir, turn)) {
        add(afterBend, turn, current.cost + turnDistance + 10, current);
      }
    }
  }
  return null;
}

export function reserveRoute(points, { lead = 10, tail = 10 } = {}) {
  return points.slice(1).map((b, index) => {
    const a = points[index];
    const dir = directionBetween(a, b);
    const length = distance(a, b);
    const x = moved(a, dir, index === 0 ? Math.min(lead, length / 3) : 0);
    const y = moved(b, dir, index === points.length - 2 ? -Math.min(tail, length / 3) : 0);
    return corridorSection(x, y, dir, halfWidth + 1);
  });
}
