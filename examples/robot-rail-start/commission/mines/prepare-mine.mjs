import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { designBlueprint } from '../../../../lib/index.mjs';
import { createMining } from '../../industries/sources.mjs';
import { createPowerPlan } from '../../power.mjs';
import { buildRailBay } from '../../rails.mjs';
import { createRouter } from '../../routing.mjs';
import { transformLayout, translatePoint } from '../../site-plan.mjs';

const materials = { 'iron-ore': '铁矿', 'copper-ore': '铜矿', 'uranium-ore': '铀矿', coal: '煤', stone: '石矿' };
const direction = { 0: { x: 0, y: -1 }, 4: { x: 1, y: 0 }, 8: { x: 0, y: 1 }, 12: { x: -1, y: 0 } };
const railPrototypes = new Set(['straight-rail', 'half-diagonal-rail', 'curved-rail-a', 'curved-rail-b']);
const shapes = [[24, 8], [20, 10], [18, 9], [16, 8], [14, 7], [12, 6], [10, 10], [8, 8], [6, 6], [4, 4]];
const cardinals = new Set([0, 4, 8, 12]);
const cell = (p) => `${Math.floor(p.x)},${Math.floor(p.y)}`;
const samePoint = (a, b) => a.x === b.x && a.y === b.y;
const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const at = (anchor, vector, n) => ({ x: anchor.x + vector.x * n, y: anchor.y + vector.y * n });

function loadedTiles(points) {
  const scores = new Map();
  for (const [x, y, quantity] of points) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const key = cell({ x: x + dx, y: y + dy });
        scores.set(key, (scores.get(key) ?? 0) + quantity);
      }
    }
  }
  return scores;
}

function footprintOf(layout) {
  return createRouter(layout).occupied;
}

function intersects(footprint, protectedTiles) {
  for (const tile of footprint) if (protectedTiles.has(tile)) return true;
  return false;
}

function prepareBlocked(existing, blockedTiles) {
  return [...existing, ...blockedTiles.map(([x, y]) => ({ name: 'protected-terrain', position: { x: x + 0.5, y: y + 0.5 } }))];
}

function sameMainline(entity, approach, length) {
  if (entity.name !== 'straight-rail' || entity.direction % 8 !== approach.travel % 8) return false;
  const vector = direction[approach.travel];
  const delta = { x: entity.position.x - approach.anchor.x, y: entity.position.y - approach.anchor.y };
  const extent = delta.x * vector.x + delta.y * vector.y;
  return delta.x * vector.y === delta.y * vector.x && extent >= -4 && extent <= length + 4;
}

export function createWetMining(pairs, maxPairsPerRow) {
  const layout = createMining('stone', { pairs, maxPairsPerRow });
  const { entities, ports, terrain, ratings } = layout;
  const fluid = 'sulfuric-acid';
  // Adjacent stock drills share lateral fluid ports. Feed the left end of every row.
  const inlet = { role: 'input', medium: 'pipe', fluid, position: { x: -0.5, y: 1.5 }, direction: 8 };
  const bottom = Math.max(...terrain.positions.map(({ y }) => y));
  const header = [];
  for (let y = inlet.position.y; y <= bottom; y++) {
    header.push({ name: 'pipe', position: { x: inlet.position.x, y } });
  }
  const productPerMinute = ratings.productPerMinute / 2;
  return { ...layout, entities: [...entities, ...header], terrain: { ...terrain, item: 'uranium-ore' },
    ports: [...ports.map((port) => port.role === 'output' ? { ...port, item: 'uranium-ore', rate: productPerMinute } : port), inlet],
    ratings: { ...ratings, productPerMinute, acidUnitsPerMinute: productPerMinute,
      context: 'Normal electric drills at 0.25 uranium ore/s with sulfuric acid. No productivity bonuses.' },
  };
}

const pathLength = (source, route, destination) => {
  const positions = [source.position, ...route.map(({ position }) => position), destination.position];
  return positions.slice(1).reduce((sum, point, i) => sum + distance(positions[i], point), 0);
};

function candidateMines({ item, points, otherResourcePoints, station, acidStation, protectedTiles, exclusions, maximumCollector }) {
  const ore = loadedTiles(points);
  const other = loadedTiles(otherResourcePoints);
  for (const [pairs, maxPairsPerRow] of shapes) {
    const mining = acidStation ? createWetMining(pairs, maxPairsPerRow) : createMining(item, { pairs, maxPairsPerRow });
    const outlet = mining.ports.find(({ role }) => role === 'output');
    const options = [];
    for (let turns = 0; turns < 4; turns++) {
      const rotated = mining.terrain.positions.map((p) => translatePoint(p, { x: 0, y: 0 }, turns));
      const rotatedOutlet = translatePoint(outlet.position, { x: 0, y: 0 }, turns);
      for (const key of ore.keys()) {
        const [x, y] = key.split(',').map(Number);
        const origin = { x: x + 0.5 - rotated[0].x, y: y + 0.5 - rotated[0].y };
        const absoluteOutlet = translatePoint(rotatedOutlet, origin);
        const length = distance(absoluteOutlet, station.port.position);
        if (length > maximumCollector) continue;
        let score = 0;
        for (const relative of rotated) {
          const drill = cell(translatePoint(relative, origin));
          const resource = ore.get(drill);
          if (!resource || other.has(drill)) { score = 0; break; }
          score += Math.min(resource, 15_000);
        }
        if (score) options.push({ origin, turns, score, length });
      }
    }
    options.sort((a, b) => a.length - b.length || b.score - a.score);
    for (const option of options) {
      const layout = transformLayout(mining, option.origin, option.turns);
      if (intersects(footprintOf(layout.entities), protectedTiles)) continue;
      const source = layout.ports.find(({ role }) => role === 'output');
      const router = createRouter([...exclusions, ...layout.entities]);
      const acidInlet = acidStation && layout.ports.find(({ role, fluid }) => role === 'input' && fluid === 'sulfuric-acid');
      const connections = [{ source, destination: station.port }];
      if (acidInlet) connections.push({ source: acidStation.port, destination: acidInlet });
      router.protectEndpoints(connections);
      try {
        router.route(source, station.port);
      } catch (error) {
        if (!error.message.startsWith('No belt link')) throw error;
        continue;
      }
      const collectorEntities = [...router.entities];
      const beltLength = pathLength(source, collectorEntities, station.port);
      if (beltLength > maximumCollector) continue;
      let acid;
      if (acidInlet) {
        try {
          router.route(acidStation.port, acidInlet);
        } catch (error) {
          if (!error.message.startsWith('No pipe link')) throw error;
          continue;
        }
        const pipes = router.entities.slice(collectorEntities.length);
        const length = pathLength(acidStation.port, pipes, acidInlet);
        if (length > maximumCollector + 30) continue;
        acid = { from: acidStation.port, to: acidInlet, length, pipes };
      }
      return { layout, source, beltLength, collectorEntities, acid };
    }
  }
  throw new Error(`No fresh ${item} drill layout and collector fit within ${maximumCollector} tiles of ${station.label}`);
}

export function prepareMineExpansion({ site, approach = site.approaches[0], existing = [], blockedTiles = [], natural = [],
  otherResourcePoints = [], maximumCollector = 65, poweredAnchor = site.nearestPower[0], stationLabel, trainLimit = 2 } = {}) {
  const item = site.material;
  if (!materials[item] || !site.points?.length || site.coveredTiles !== 0 || !cardinals.has(approach.travel)) {
    throw new Error('Select one surveyed, previously undeveloped patch of solid ore and its cardinal mainline approach');
  }
  const label = stationLabel ?? `新矿｜${materials[item]}|输出`;
  const origin = approach.anchor;
  const turns = (approach.travel + 12) % 16 / 4;
  const stopSpecs = [{ item, label, mode: 'load' }];
  if (item === 'uranium-ore') stopSpecs.push({ fluid: 'sulfuric-acid', label: '铀矿|硫酸|输入', mode: 'unload' });
  const bay = buildRailBay({ origin, turns, id: site.id, stops: stopSpecs, trainLimit });
  const [station, acidStation] = bay.stations;
  const end = at(origin, direction[approach.travel], bay.length);
  if (approach.mainLineEnd && distance(approach.mainLineEnd, origin) < bay.length + 6) {
    throw new Error('Mine bay would run beyond the surveyed straight section');
  }

  const obstructions = prepareBlocked(existing, blockedTiles);
  const protectedAll = footprintOf(obstructions);
  const protectedSpur = footprintOf(obstructions.filter((entity) => !sameMainline(entity, approach, bay.length)));
  const spurRails = bay.entities.filter(({ name }) => railPrototypes.has(name));
  const stationEntities = bay.entities.filter(({ name }) => !railPrototypes.has(name));
  if (intersects(footprintOf(spurRails), protectedSpur) || intersects(footprintOf(stationEntities), protectedAll)) {
    throw new Error(`The new station or its naturally curved spur overlaps a protected object near ${JSON.stringify(origin)}`);
  }
  const exclusions = [...obstructions, ...bay.entities];
  const mine = candidateMines({ item, points: site.points, otherResourcePoints, station, acidStation,
    protectedTiles: footprintOf(exclusions), exclusions, maximumCollector });

  const mineCount = mine.layout.entities.length;
  const numbered = [...mine.layout.entities, ...bay.entities, ...mine.collectorEntities, ...(mine.acid?.pipes ?? [])]
    .map((entity, i) => ({ ...entity, entity_number: i + 1 }));
  const anchorPosition = poweredAnchor && (poweredAnchor.position ?? { x: poweredAnchor.x, y: poweredAnchor.y });
  let powerRoot;
  if (anchorPosition) {
    powerRoot = { name: poweredAnchor.name, position: anchorPosition, entity_number: numbered.length + 1 };
    numbered.push(powerRoot);
  }
  const power = createPowerPlan(numbered, mine.layout.wires, powerRoot ? [powerRoot] : [], footprintOf([...numbered, ...obstructions]));
  const patchEntities = power.entities.filter((entity) => entity !== powerRoot);
  const byId = new Map(power.entities.map((entity) => [entity.entity_number, entity]));
  const externalWires = [];
  const internalWires = [];
  for (const wire of power.wires) {
    if (powerRoot && (wire[0] === powerRoot.entity_number || wire[2] === powerRoot.entity_number)) {
      const other = byId.get(wire[0] === powerRoot.entity_number ? wire[2] : wire[0]);
      externalWires.push({ from: { name: powerRoot.name, position: powerRoot.position }, to: { name: other.name, position: other.position } });
    } else internalWires.push(wire);
  }
  if (powerRoot && !externalWires.length) throw new Error('Missing planned electrical attachment to the existing grid');
  if (patchEntities.some((entity) => powerRoot && samePoint(entity.position, powerRoot.position))) throw new Error('Patch repeats its existing power anchor');

  const blueprintOrigin = { x: 2 * Math.floor(origin.x / 2), y: 2 * Math.floor(origin.y / 2) };
  const local = patchEntities.map(({ position, ...entity }) => ({
    ...entity, position: { x: position.x - blueprintOrigin.x, y: position.y - blueprintOrigin.y },
  }));
  const design = designBlueprint({ label: `自然矿点｜${materials[item]}（1+4）`,
    description: acidStation ? '硫酸经 1+4 液罐车卸入缓冲，经独立短管给矿机供酸。矿石由 1+4 货车装运。' :
      '现有主轨外侧自然曲线接入。矿机经短带进入独立装车缓存。按清单接电。', entities: local, wires: internalWires });
  const blueprint = `${design.blueprint}\n`;
  const drills = patchEntities.slice(0, mineCount).filter(({ name }) => name === 'electric-mining-drill')
    .map(({ position, direction }) => ({ position, direction, miningResource: item }));
  const excavation = footprintOf(patchEntities);
  const naturalCandidates = natural.filter(({ position }) => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (excavation.has(cell({ x: position.x + dx, y: position.y + dy }))) return true;
      }
    }
    return false;
  });
  const bounds = { minX: Math.min(...patchEntities.map(({ position }) => position.x)), maxX: Math.max(...patchEntities.map(({ position }) => position.x)),
    minY: Math.min(...patchEntities.map(({ position }) => position.y)), maxY: Math.max(...patchEntities.map(({ position }) => position.y)) };
  const manifest = {
    id: site.id, item, blueprintOrigin, blueprintSha256: createHash('sha256').update(design.blueprint).digest('hex'),
    blueprintFileSha256: createHash('sha256').update(blueprint).digest('hex'), entityCount: local.length,
    bounds, drills, station,
    reference: { name: 'train-stop', position: station.station.position, stationLabel: label },
    receiver: `${materials[item]}|输入`,
    attachment: { mainline: [origin, end], road: approach.road, direction: approach.travel, spurRailCentersLength: bay.length },
    powerConnection: externalWires[0],
    power: { connectors: station.powerPoints, existingAnchor: powerRoot ? { name: powerRoot.name, position: powerRoot.position } : null,
      expectedNetwork: poweredAnchor?.network ?? null, externalWires,
      newRelays: power.addedPoles.map(({ name, position }) => ({ name, position })), addedRelayPoles: power.addedPoles.length },
    collector: { length: mine.beltLength, from: mine.source, to: station.port, beltEntityCount: mine.collectorEntities.length },
    ...(mine.acid ? { acidStation, acid: { sourceStation: '硫酸|输出', from: mine.acid.from, to: mine.acid.to, length: mine.acid.length,
      pipeEntityCount: mine.acid.pipes.length } } : {}),
    naturalCandidates,
    ratings: mine.layout.ratings,
    deposit: { bounds: site.bounds, center: site.center, tiles: site.tiles, amount: site.amount, existingDrills: site.miningDrills?.length ?? 0 },
  };
  return { blueprint, manifest, entities: patchEntities, wires: internalWires };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    id: { type: 'string', default: 'stone-1235_-55' }, output: { type: 'string', default: 'out/robot-rail-start/commission-test/mine' },
    terrain: { type: 'string' }, label: { type: 'string' },
  } });
  if (positionals.length !== 1) throw new Error('Usage: node prepare-mine.mjs <native survey JSON> [--id SITE] [--terrain JSON] [--output DIRECTORY]');
  const read = (file) => JSON.parse(readFileSync(resolve(file), 'utf8'));
  const survey = read(positionals[0]);
  const site = survey.candidates.find((entry) => entry.id === values.id);
  if (!site) throw new Error(`No surveyed candidate ${values.id}`);
  const terrain = values.terrain ? read(values.terrain) : {};
  const plan = prepareMineExpansion({ site, ...terrain, stationLabel: values.label });
  const target = resolve(values.output);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, 'mine.txt'), plan.blueprint);
  writeFileSync(join(target, 'mine.json'), `${JSON.stringify(plan.manifest, null, 2)}\n`);
  console.log(JSON.stringify({ path: target, entities: plan.manifest.entityCount, drills: plan.manifest.drills.length,
    collector: plan.manifest.collector.length, station: plan.manifest.station.station.position, blueprintOrigin: plan.manifest.blueprintOrigin }));
}
