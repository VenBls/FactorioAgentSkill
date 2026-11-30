import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { designBlueprint } from '../../../../lib/index.mjs';
import { prepareMineExpansion } from '../../commission/mines/prepare-mine.mjs';
import { createCrudeOil, createWater } from '../../industries/sources.mjs';
import { createPowerPlan } from '../../power.mjs';
import { bayLength, buildRailBay } from '../../rails.mjs';
import { createRouter } from '../../routing.mjs';
import { transformLayout, translatePoint } from '../../site-plan.mjs';
import { sourceStops, bayCandidates } from './bays.mjs';
import { depositsFor, labels, terrainProtection } from './terrain.mjs';

const read = (path) => JSON.parse(readFileSync(resolve(path), 'utf8'));
const taxi = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const box = (points, margin = 0) => ({ left: Math.min(...points.map(({ x }) => x)) - margin,
  top: Math.min(...points.map(({ y }) => y)) - margin, right: Math.max(...points.map(({ x }) => x)) + margin,
  bottom: Math.max(...points.map(({ y }) => y)) + margin });
const nativePipe = (position, fluid, direction) => ({ position, fluid, medium: 'pipe', direction });
const powerTypes = new Set(['medium-electric-pole', 'big-electric-pole', 'substation']);
const powerPoints = (entities) => entities.filter(({ name }) => powerTypes.has(name)).map(({ name, position }) => ({ name, position }));
const readTile = ({ x, y }) => Math.floor(x) + ',' + Math.floor(y);
const outlet = ({ ports }) => ports.find(({ role }) => role === 'output');
function fullPlan(site, bay) {
  const stops = sourceStops(site.material);
  const length = bayLength(stops);
  return { id: site.id, origin: bay.origin, turns: bay.turns, from: bay.origin,
    to: translatePoint({ x: length, y: 0 }, bay.origin, bay.turns),
    travel: (4 + bay.turns * 4) % 16, stops, runwayLength: bay.runwayLength ?? 30 };
}

function solidAsset(survey, site, rail, protection, existing, maximumCollector) {
  const area = box([rail.from, rail.to, site.center], maximumCollector + 30);
  const naturalObstacles = protection.obstacles(area, 11);
  const other = Object.entries(survey.ores).filter(([material]) => material !== site.material).flatMap(([, points]) =>
    points.filter(([x, y]) => x >= area.left && x < area.right && y >= area.top && y < area.bottom));
  const patch = prepareMineExpansion({
    site, approach: { anchor: rail.origin, travel: rail.travel }, maximumCollector, existing,
    blockedTiles: naturalObstacles, otherResourcePoints: other, stationLabel: rail.stops[0].label, trainLimit: 1,
  });
  const { manifest, entities, wires, blueprint } = patch;
  const station = { ...manifest.station, rate: manifest.ratings.productPerMinute };
  const acidStation = manifest.acidStation && { ...manifest.acidStation, rate: manifest.ratings.acidUnitsPerMinute };
  const rates = [station.rate, acidStation?.rate];
  const ratedBay = { ...rail, stops: rail.stops.map((stop, index) => ({ ...stop, rate: rates[index] })) };
  return { manifest: { ...manifest, station, acidStation, material: site.material, bay: ratedBay, file: site.id + '.txt',
    poles: powerPoints(entities) }, entities, wires, blueprint };
}

function assembleFluid(site, rail, bay, layouts, routeEntities, blocked, extra) {
  const entities = [...bay.entities, ...layouts.flatMap(({ entities }) => entities), ...routeEntities]
    .map((entity, i) => ({ ...entity, entity_number: i + 1 }));
  const power = createPowerPlan(entities, [], [], createRouter([...entities, ...blocked]).occupied);
  const blueprintOrigin = { x: rail.origin.x - 1, y: rail.origin.y - 1 };
  const relative = power.entities.map(({ position, ...row }) => ({ ...row, position: {
    x: position.x - blueprintOrigin.x, y: position.y - blueprintOrigin.y,
  } }));
  const design = designBlueprint({ label: '天然取料｜' + labels[site.material] + '（1+4）', entities: relative, wires: power.wires });
  const rate = extra.ratings.productPerMinute;
  const station = { ...bay.stations[0], rate };
  const ratedBay = { ...rail, stops: [{ ...rail.stops[0], rate }] };
  return { manifest: {
    id: site.id, material: site.material, blueprintOrigin, bay: ratedBay, station, file: site.id + '.txt',
    entityCount: relative.length, blueprintSha256: createHash('sha256').update(design.blueprint).digest('hex'),
    poles: powerPoints(power.entities), bounds: box(power.entities.map(({ position }) => position), 1), ...extra,
  }, entities: power.entities, wires: power.wires, blueprint: design.blueprint + '\n' };
}

const blockers = (protection, area, mask) => protection.obstacles(area, mask)
  .map(([x, y]) => ({ name: 'protected-terrain', position: { x: x + 0.5, y: y + 0.5 } }));

function oilAssets(site, rail, protection, existing) {
  const bay = buildRailBay({ origin: rail.origin, turns: rail.turns, id: rail.id, stops: rail.stops });
  const station = bay.stations[0].port;
  const area = box([rail.from, rail.to, site.center], 112);
  const initial = [...existing, ...bay.entities, ...blockers(protection, area, 11)];
  const taken = createRouter(initial);
  const layouts = [];
  const wells = [];
  for (const [x, y, amount] of [...site.points].sort((a, b) => b[2] - a[2])) {
    if (layouts.length >= 8) break;
    for (const direction of [(rail.travel + 8) % 16, (rail.travel + 4) % 16, rail.travel, (rail.travel + 12) % 16]) {
      const template = createCrudeOil({ direction, yieldPerSecond: amount / 30_000 });
      const origin = { x: x - template.terrain.position.x, y: y - template.terrain.position.y };
      const layout = transformLayout(template, origin);
      if ([...createRouter(layout.entities).occupied].some((key) => taken.occupied.has(key))) continue;
      for (const entity of layout.entities) taken.reserve(entity);
      layouts.push(layout);
      wells.push({ x, y, amount, direction });
      break;
    }
  }
  if (!layouts.length) throw new Error('No protected pumpjack positions at ' + site.id);
  const headers = [];
  const width = 4 * layouts.length + 2;
  const { minX, minY, maxX, maxY } = site.bounds;
  for (let x = Math.floor(minX) - 14; x <= maxX + 8; x += 4) {
    for (let y = Math.floor(minY) - 18; y <= maxY + 18; y += 3) {
      if (Array.from({ length: width }, (_, i) => x + i).some((xx) => taken.occupied.has(xx + ',' + y))) continue;
      const pipe = { x: x + 0.5, y: y + 0.5 };
      const cost = taxi(pipe, station.position) + layouts.reduce((n, layout) => n + taxi(pipe, outlet(layout).position), 0) / layouts.length;
      headers.push({ x, y, cost });
    }
  }
  headers.sort((a, b) => a.cost - b.cost);
  for (const { x, y } of headers.slice(0, 32)) {
    const header = Array.from({ length: width }, (_, index) => ({ name: 'pipe', position: { x: x + index + 0.5, y: y + 0.5 } }));
    const branches = layouts.map((layout, i) => ({ source: outlet(layout),
      destination: nativePipe(header[4 * i + 2].position, 'crude-oil', 0) }));
    branches.push({ source: nativePipe(header[0].position, 'crude-oil', 12), destination: station });
    const router = createRouter([...initial, ...layouts.flatMap(({ entities }) => entities), ...header]);
    router.protectEndpoints(branches);
    try {
      const links = branches.map(({ source, destination }) => {
        const { distance } = router.route(source, destination);
        return { source, destination, distance };
      });
      return assembleFluid(site, rail, bay, layouts, [...header, ...router.entities], initial, {
        wells, links, deposit: { bounds: site.bounds, center: site.center, tiles: site.tiles, amount: site.amount },
        ratings: { productPerMinute: layouts.reduce((n, layout) => n + layout.ratings.productPerMinute, 0) },
      });
    } catch (error) {
      if (!error.message.startsWith('No pipe link')) throw error;
    }
  }
  throw new Error('No native dry pipe collector fit ' + site.id + ' at ' + JSON.stringify(rail.origin));
}

function waterAsset(survey, site, rail, protection, existing) {
  const bay = buildRailBay({ origin: rail.origin, turns: rail.turns, id: site.id, stops: rail.stops });
  const destination = bay.stations[0].port;
  const nearby = survey.shores.filter((shore) => taxi(shore, destination.position) < 96)
    .sort((a, b) => taxi(a, destination.position) - taxi(b, destination.position));
  const area = box([rail.from, rail.to, destination.position], 110);
  const initial = [...existing, ...bay.entities, ...blockers(protection, area, 15)];
  const taken = createRouter(initial);
  for (const shore of nearby.slice(0, 150)) {
    const template = createWater({ direction: shore.direction });
    const layout = transformLayout(template, { x: shore.x - template.terrain.shore.x, y: shore.y - template.terrain.shore.y });
    if (layout.entities.some(({ name, position }) => name === 'pipe' && taken.occupied.has(readTile(position)))) continue;
    const source = outlet(layout);
    const router = createRouter([...initial, ...layout.entities]);
    try {
      const { distance } = router.route(source, destination);
      return assembleFluid(site, rail, bay, [layout], router.entities, initial, {
        shore, ratings: layout.ratings, links: [{ source, destination, distance }],
      });
    } catch (error) {
      if (!error.message.startsWith('No pipe link')) throw error;
    }
  }
  throw new Error('No surveyed shore with an available short pipe to ' + JSON.stringify(rail.origin));
}

export function buildSite(survey, site, bay, { reservations = [], existing = [], maximumCollector = 100 } = {}) {
  if (!Number.isSafeInteger(bay?.origin?.x) || Math.abs(bay.origin.x % 2) !== 1 ||
      !Number.isSafeInteger(bay?.origin?.y) || Math.abs(bay.origin.y % 2) !== 1 ||
      ![0, 1, 2, 3].includes(bay.turns)) throw new Error('Source bay must use an odd-grid native rail anchor and a cardinal rotation.');
  const protection = terrainProtection(survey, reservations);
  const rail = fullPlan(site, bay);
  const directBay = buildRailBay(rail);
  for (const key of createRouter(directBay.entities).occupied) {
    const [x, y] = key.split(',').map(Number);
    if (protection.flags(x, y)) throw new Error('Protected water, cliff, ore or reserved pad under the bay at ' + key);
  }
  if (site.material === 'crude-oil') return oilAssets(site, rail, protection, existing);
  if (site.material === 'water') return waterAsset(survey, site, rail, protection, existing);
  return solidAsset(survey, site, rail, protection, existing, maximumCollector);
}

export function sourceClearance(sources) {
  return sources.flatMap((source) => [...(source.drills ?? []).map(({ position }) => position), ...(source.wells ?? [])])
    .map(({ x, y }) => ({ left_top: { x: x - 1.5, y: y - 1.5 }, right_bottom: { x: x + 1.5, y: y + 1.5 } }));
}

function distanceRank(site, target) {
  return Math.hypot(site.center.x - target.x, site.center.y - target.y) + Math.min(200, 200 * (400000 / site.amount));
}

export function findSourceCandidates(survey, reservations, target) {
  const protection = terrainProtection(survey, reservations);
  const choices = {};
  for (const [material, points] of Object.entries(survey.ores)) {
    choices[material] = depositsFor(material, points).filter((site) => site.amount >= 90_000)
      .sort((a, b) => distanceRank(a, target) - distanceRank(b, target)).slice(0, 8)
      .map((site) => ({ ...site, bays: bayCandidates(site, protection, { target }) }))
      .filter(({ bays }) => bays.length > 0);
  }
  const used = new Set();
  const waters = [...survey.shores].sort((a, b) => taxi(a, target) - taxi(b, target)).filter(({ x, y }) => {
    const key = Math.floor(x / 40) + ',' + Math.floor(y / 40);
    if (used.has(key)) return false;
    used.add(key);
    return true;
  }).slice(0, 28);
  choices.water = waters.map(({ x, y }) => ({
    id: 'water-' + Math.floor(x) + '_' + Math.floor(y), material: 'water', center: { x, y },
  })).map((site) => ({ ...site, bays: bayCandidates(site, protection, { target, maxOffset: 60, limit: 4 }) }))
    .filter(({ bays }) => bays.length > 0);
  return choices;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    choices: { type: 'string' }, selection: { type: 'string' },
    output: { type: 'string', default: 'out/robot-rail-start/terrain-start/sites' },
  } });
  if (positionals.length !== 1) throw new Error('Usage: node build-sites.mjs SURVEY.json [--choices FILE] [--selection FILE] [--output DIR]');
  const survey = read(positionals[0]);
  const selected = values.selection && read(values.selection);
  const reservations = selected?.reservations ?? [{ left: -288, top: 64, right: -8, bottom: 224 }];
  const target = selected?.anchor ?? { x: -145, y: 145 };
  const choices = values.choices ? read(values.choices) : findSourceCandidates(survey, reservations, target);
  const output = resolve(values.output);
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'candidates.json'), JSON.stringify(choices) + '\n');
  if (selected) {
    const assets = [];
    for (const row of selected.sites) {
      const site = choices[row.material]?.find(({ id }) => id === row.id);
      const bay = row.origin ? row : site?.bays?.[row.option ?? 0];
      if (!site || !bay) throw new Error('No matching surveyed bay for ' + JSON.stringify(row));
      const asset = buildSite(survey, site, bay, { reservations, existing: assets.flatMap(({ entities }) => entities),
        maximumCollector: row.maximumCollector ?? 100 });
      assets.push(asset);
      writeFileSync(join(output, asset.manifest.file), asset.blueprint);
    }
    const report = assets.map(({ manifest }) => manifest);
    writeFileSync(join(output, 'source-plan.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report.map(({ id, station, entityCount, ratings, collector }) => ({
      id, station: station.station.position, entityCount, outputPerMinute: ratings?.productPerMinute, collector: collector?.length,
    }))));
  } else {
    console.log(JSON.stringify(Object.fromEntries(Object.entries(choices).map(([material, sites]) => [material,
      sites.map(({ id, bays }) => ({ id, choices: bays.length })),
    ]))));
  }
}
