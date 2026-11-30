import { buildRailBay } from '../../rails.mjs';
import { createRouter } from '../../routing.mjs';
import { rotatePoint, translatePoint } from '../../site-plan.mjs';
import { labels } from './terrain.mjs';

export function sourceStops(material) {
  const fluid = material === 'crude-oil' || material === 'water';
  const stops = [{ [fluid ? 'fluid' : 'item']: material, label: labels[material] + '|输出', mode: 'load' }];
  if (material === 'uranium-ore') stops.push({ fluid: 'sulfuric-acid', label: '铀矿|硫酸|输入', mode: 'unload' });
  return stops;
}

function runway(length, turns, margin) {
  const result = new Set();
  for (const center of [0, -12]) {
    for (let x = -margin - 1; x <= length + margin; x++) {
      for (let y = center - 2; y <= center + 1; y++) {
        const point = rotatePoint({ x: x + 0.5, y: y + 0.5 }, turns);
        result.add(Math.floor(point.x) + ',' + Math.floor(point.y));
      }
    }
  }
  for (let x = -margin; x <= length + margin; x++) {
    for (let y = -8; y <= -5; y++) {
      const point = rotatePoint({ x: x + 0.5, y: y + 0.5 }, turns);
      result.add(Math.floor(point.x) + ',' + Math.floor(point.y));
    }
  }
  return result;
}

const keyPoints = (set) => [...set].map((tile) => tile.split(',').map(Number));
const odd = (n) => 2 * Math.floor(n / 2) + 1;
const taxi = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const origins = new Map();

function offsets(material, turns) {
  const key = material + ':' + turns;
  const saved = origins.get(key);
  if (saved) return saved;
  const bay = buildRailBay({ origin: { x: 0, y: 0 }, turns, id: material, stops: sourceStops(material) });
  const footprint = createRouter(bay.entities).occupied;
  const long = runway(bay.length, turns, 54);
  const short = runway(bay.length, turns, 30);
  const result = {
    port: bay.stations[0].port.position, length: bay.length, footprint: keyPoints(footprint),
    short: keyPoints(short), long: keyPoints(long),
  };
  origins.set(key, result);
  return result;
}

export function bayCandidates(site, protection, { target, maxOffset = 86, limit = 12 } = {}) {
  const result = [];
  const center = site.center;
  for (let turns = 0; turns < 4; turns++) {
    const geometry = offsets(site.material, turns);
    const seen = new Set();
    const local = [];
    for (let tangent = -maxOffset; tangent <= maxOffset; tangent += 8) {
      for (let lateral = 10; lateral <= maxOffset; lateral += 4) {
        const displacement = rotatePoint({ x: tangent, y: -lateral }, turns);
        const x = odd(center.x + displacement.x - geometry.port.x);
        const y = odd(center.y + displacement.y - geometry.port.y);
        if (seen.has(x + ',' + y)) continue;
        seen.add(x + ',' + y);
        if (geometry.short.some(([dx, dy]) => protection.flags(x + dx, y + dy)) ||
            geometry.footprint.some(([dx, dy]) => protection.flags(x + dx, y + dy))) continue;
        const from = { x, y };
        const to = translatePoint({ x: geometry.length, y: 0 }, from, turns);
        const port = { x: x + geometry.port.x, y: y + geometry.port.y };
        const collectorEstimate = taxi(center, port);
        const runwayLength = geometry.long.some(([dx, dy]) => protection.flags(x + dx, y + dy)) ? 30 : 54;
        const score = collectorEstimate + (target ? 0.12 * Math.min(taxi(target, from), taxi(target, to)) : 0) + (54 - runwayLength);
        local.push({ from, to, origin: from, turns, travel: (4 + turns * 4) % 16, port, collectorEstimate, runwayLength, score });
      }
    }
    local.sort((a, b) => a.score - b.score);
    for (const candidate of local) {
      if (result.some((entry) => entry.turns === candidate.turns && taxi(entry.origin, candidate.origin) < 14)) continue;
      result.push(candidate);
      if (result.filter((entry) => entry.turns === turns).length === Math.ceil(limit / 4)) break;
    }
  }
  return result.sort((a, b) => a.score - b.score);
}
