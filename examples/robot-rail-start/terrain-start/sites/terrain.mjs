const solid = new Set(['iron-ore', 'copper-ore', 'coal', 'stone', 'uranium-ore']);
const centers = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const pointKey = (x, y) => Math.floor(x) + ',' + Math.floor(y);

export const labels = {
  'iron-ore': '铁矿', 'copper-ore': '铜矿', coal: '煤炭', stone: '石矿',
  'uranium-ore': '铀矿', 'crude-oil': '原油', water: '水',
};

function field(survey) {
  const { left, top, right, bottom } = survey.bounds;
  const width = right - left;
  const height = bottom - top;
  const cells = new Uint8Array(width * height);
  const set = (x, y, mask) => {
    if (x >= left && x < right && y >= top && y < bottom) cells[(y - top) * width + x - left] |= mask;
  };
  for (let y = 0; y < height; y++) {
    const row = survey.waterRows[y];
    for (let x = 0; x < width; x++) if (row.charCodeAt(x) === 126) cells[y * width + x] = 1;
  }
  for (const [x, y, , x1 = x - 2, y1 = y - 2, x2 = x + 2, y2 = y + 2] of survey.cliffs) {
    for (let yy = Math.floor(y1); yy < Math.ceil(y2); yy++) {
      for (let xx = Math.floor(x1); xx < Math.ceil(x2); xx++) set(xx, yy, 2);
    }
  }
  for (const points of Object.values(survey.ores)) {
    for (const [x, y] of points) set(Math.floor(x), Math.floor(y), 4);
  }
  return function flags(x, y) {
    if (x < left || x >= right || y < top || y >= bottom) return 1;
    return cells[(y - top) * width + x - left];
  };
}

export function terrainProtection(survey, reservations = []) {
  const cell = field(survey);
  function flags(x, y) {
    const a = cell(x, y);
    if (reservations.some((r) => x >= r.left && x < r.right && y >= r.top && y < r.bottom)) return a | 8;
    return a;
  }
  function clear({ left, top, right, bottom }, mask = 15) {
    for (let y = Math.floor(top); y < Math.ceil(bottom); y++) {
      for (let x = Math.floor(left); x < Math.ceil(right); x++) if (flags(x, y) & mask) return false;
    }
    return true;
  }
  function obstacles({ left, top, right, bottom }, mask = 15) {
    const result = [];
    for (let y = Math.floor(top); y < Math.ceil(bottom); y++) {
      for (let x = Math.floor(left); x < Math.ceil(right); x++) if (flags(x, y) & mask) result.push([x, y]);
    }
    return result;
  }
  return { flags, clear, obstacles };
}

function describe(material, points) {
  const minX = Math.min(...points.map(([x]) => x));
  const maxX = Math.max(...points.map(([x]) => x));
  const minY = Math.min(...points.map(([, y]) => y));
  const maxY = Math.max(...points.map(([, y]) => y));
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  return { id: material + '-' + Math.round(center.x) + '_' + Math.round(center.y),
    material, center, points, bounds: { minX, maxX, minY, maxY }, amount: points.reduce((n, p) => n + p[2], 0),
    tiles: points.length, coveredTiles: 0, nearestPower: [] };
}

export function depositsFor(material, rows) {
  if (!solid.has(material)) {
    const unvisited = new Set(rows);
    const results = [];
    while (unvisited.size) {
      const queue = [unvisited.values().next().value];
      unvisited.delete(queue[0]);
      for (const [x, y] of queue) {
        for (const p of unvisited) {
          if (Math.hypot(x - p[0], y - p[1]) > 24) continue;
          unvisited.delete(p);
          queue.push(p);
        }
      }
      results.push(describe(material, queue));
    }
    return results;
  }
  const points = new Map(rows.map((row) => [pointKey(...row), row]));
  const results = [];
  while (points.size > 0) {
    const [key, root] = points.entries().next().value;
    points.delete(key);
    const queue = [root];
    for (const [x, y] of queue) {
      for (const [dx, dy] of centers) {
        const neighbor = pointKey(x + dx, y + dy);
        const entry = points.get(neighbor);
        if (!entry) continue;
        points.delete(neighbor);
        queue.push(entry);
      }
    }
    if (queue.length >= 60) results.push(describe(material, queue));
  }
  return results;
}
