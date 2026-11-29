import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCityRoads } from '../../city-grid.mjs';
import { buildRailBay } from '../../rails.mjs';

const out = process.argv[2] ?? fileURLToPath(new URL('../../../../out/robot-rail-start/commission-test/', import.meta.url));
const json = (name) => JSON.parse(readFileSync(join(out, name), 'utf8'));
const terrain = json('native-campus-terrain.json');
const resource = json('raw-central-mines.json');
const [start, end] = terrain.area;
const directions = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const rails = new Set(['straight-rail', 'curved-rail-a', 'curved-rail-b', 'half-diagonal-rail']);
const planned = [
  { x: 1136, y: -77, w: 192, h: 62 },
  { x: 1499, y: -480, w: 65, h: 203 },
];

function field(points, margin = 0) {
  const width = end[0] - start[0] + 2;
  const height = end[1] - start[1] + 2;
  const totals = new Uint32Array(width * height);
  for (const [xx, yy] of points) {
    const x = Math.floor(xx) - start[0] + 1;
    const y = Math.floor(yy) - start[1] + 1;
    for (let dx = -margin; dx <= margin; dx++) {
      for (let dy = -margin; dy <= margin; dy++) {
        if (x + dx > 0 && x + dx < width && y + dy > 0 && y + dy < height) totals[(y + dy) * width + x + dx] = 1;
      }
    }
  }
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const at = y * width + x;
      totals[at] += totals[at - 1] + totals[at - width] - totals[at - width - 1];
    }
  }
  return ({ x, y, w, h }) => {
    const x0 = Math.floor(x) - start[0];
    const y0 = Math.floor(y) - start[1];
    const x1 = x0 + w;
    const y1 = y0 + h;
    if (x0 < 0 || y0 < 0 || x1 >= width || y1 >= height) return Infinity;
    return totals[y1 * width + x1] - totals[y0 * width + x1] - totals[y1 * width + x0] + totals[y0 * width + x0];
  };
}

const water = field(terrain.water);
const cliffs = field(terrain.cliffs, 2);
const construction = field(terrain.structures, 2);
const ores = field(Object.values(resource.ore).flat());
const contains = (box, x, y) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
const center = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });
const range = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const wet = (x, y) => water({ x, y, w: 1, h: 1 }) === 1;
const clear = (box) => !water(box) && !cliffs(box) && !construction(box) && !ores(box)
  && !planned.some((area) => box.x < area.x + area.w && box.x + box.w > area.x && box.y < area.y + area.h && box.y + box.h > area.y);

function rotated(x, y, turns) {
  return [[x, y], [-y, x], [-x, -y], [y, -x]][turns];
}

function translatedBox(x, y, w, h, turns) {
  const [dx, dy] = rotated(w, h, turns);
  return { x: x + Math.min(0, dx), y: y + Math.min(0, dy), w: Math.abs(dx), h: Math.abs(dy) };
}

function dockingOptions() {
  const result = [];
  for (const lane of createCityRoads().lanes.filter((lane) => lane.outer)) {
    const { longitudinal: along, lateral, travel } = lane;
    for (let length = 18; length < lane.length - 206; length += 8) {
      const origin = { x: lane.start.x + length * along.x, y: lane.start.y + length * along.y };
      const sample = { x: origin.x + 91 * along.x + 25 * lateral.x, y: origin.y + 91 * along.y + 25 * lateral.y };
      if (sample.x < start[0] + 10 || sample.x > end[0] - 10 || sample.y < start[1] + 10 || sample.y > end[1] - 10) continue;
      const turns = ((travel + 12) % 16) / 4;
      const dock = buildRailBay({ origin, turns, id: 'campus-site-test', trainLimit: 1, stops: [
        { label: '铀矿|输入', mode: 'unload', item: 'uranium-ore' },
        { label: '核燃料|铁板|输入', mode: 'unload', item: 'iron-plate' },
      ] });
      let wet_centers = 0, conflicts = 0, cliff_centers = 0;
      for (const { name, position: { x, y } } of dock.entities) {
        const across = (x - origin.x) * lateral.x + (y - origin.y) * lateral.y;
        if (across < 3 && (rails.has(name) || name.includes('signal'))) continue;
        const box = { x, y, w: 1, h: 1 };
        if (water(box)) wet_centers++;
        if (construction(box) || planned.some((area) => contains(area, x, y))) conflicts++;
        if (cliffs(box)) cliff_centers++;
      }
      if (conflicts > 0 || wet_centers > 12 || cliff_centers > 8) continue;
      result.push({ origin, turns, sample, length: dock.length, ports: dock.stations.map(({ label, port }) => ({ label, ...port })),
        road: lane.id, travel, mainLineStart: lane.start, mainLineEnd: lane.end, wet_centers, cliff_centers });
    }
  }
  return result;
}

const docks = dockingOptions();
const candidates = [];
for (const [x, y, tile] of terrain.water) {
  if (tile === 'out-of-map' || x < 750 || y < start[1] + 10 || y > end[1] - 40) continue;
  for (const [side, [dx, dy]] of directions.entries()) {
    const shore = { x: x - dx + 0.5, y: y - dy + 0.5, direction: side * 4 };
    if (wet(shore.x, shore.y) || !wet(x + dx, y + dy) || !wet(x - dy, y + dx) || !wet(x + dy, y - dx)) continue;
    if (construction({ x: shore.x, y: shore.y, w: 1, h: 1 })) continue;
    const turns = (side + 1) % 4;
    for (const gap of [5, 8, 11, 14, 17, 20]) {
      const waterPort = { x: shore.x - dx * gap, y: shore.y - dy * gap };
      const [offsetX, offsetY] = rotated(0.5, 12.5, turns);
      const origin = { x: waterPort.x - offsetX, y: waterPort.y - offsetY };
      const reactor = translatedBox(origin.x, origin.y, 22, 21, turns);
      if (!clear(reactor)) continue;
      const pumpOut = { x: shore.x - 2 * dx, y: shore.y - 2 * dy };
      const channel = { x: Math.min(pumpOut.x, waterPort.x), y: Math.min(pumpOut.y, waterPort.y),
        w: Math.abs(pumpOut.x - waterPort.x) + 1, h: Math.abs(pumpOut.y - waterPort.y) + 1 };
      if (water(channel) || cliffs(channel) || construction(channel)) continue;
      const factory_options = [
        { x: reactor.x - 37, y: reactor.y - 5 }, { x: reactor.x + reactor.w + 6, y: reactor.y - 5 },
        { x: reactor.x - 3, y: reactor.y - 39 }, { x: reactor.x - 3, y: reactor.y + reactor.h + 6 },
      ].map((space) => ({ ...space, w: 32, h: 34 })).filter(clear);
      if (!factory_options.length) continue;
      const [poleX, poleY] = rotated(0.5, 13.5, turns);
      const pole = { x: origin.x + poleX, y: origin.y + poleY };
      const neighboring = resource.poles.map(([x, y, prototype, network]) => ({ x, y, prototype, network, distance: range({ x, y }, pole) }))
        .sort((a, b) => a.distance - b.distance).slice(0, 3);
      if (neighboring[0].distance > 260) continue;
      const connections = [];
      for (const factory of factory_options) {
        for (const dock of docks) {
          const distance = range(center(factory), dock.sample);
          if (distance > 230 || distance < 25) continue;
          connections.push({ factory, dock, distance,
            score: distance + 5 * dock.wet_centers + 7 * dock.cliff_centers });
        }
      }
      connections.sort((a, b) => a.score - b.score);
      if (!connections.length) continue;
      const connection = connections[0];
      candidates.push({ shore, pumpOut, origin, turns, reactor, waterPort, powerPort: pole,
        nearestPower: neighboring, ...connection, score: connection.score + neighboring[0].distance * 0.4 + gap * 2 });
    }
  }
}
candidates.sort((a, b) => a.score - b.score);
const localized = [];
for (const candidate of candidates) {
  if (!localized.some((match) => range(match.origin, candidate.origin) < 50)) localized.push(candidate);
}
const result = { nativeVersion: terrain.version, tick: terrain.tick, testedRailWindows: docks.length, candidates: localized.slice(0, 12) };
writeFileSync(join(out, 'nuclear-campus-shortlist.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
