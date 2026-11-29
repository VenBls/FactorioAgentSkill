import { createIndustry } from './industries/index.mjs';
import { createRouter } from './routing.mjs';
import { transformLayout, translatePoint } from './site-plan.mjs';

const solidMines = {
  'iron-ore': 'mine-iron',
  'copper-ore': 'mine-copper',
  coal: 'mine-coal',
  stone: 'mine-stone',
};
const cell = (x, y) => Math.floor(x) + ',' + Math.floor(y);
const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const materialPort = (layout) => layout.ports.find((p) => p.role === 'output');

function coveredTiles(ore) {
  const covered = new Map();
  for (const [x, y, amount] of ore) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const k = cell(x + dx, y + dy);
        covered.set(k, (covered.get(k) ?? 0) + amount);
      }
    }
  }
  return covered;
}

function chooseMine(item, ore, unwanted, station, fits) {
  const component = createIndustry(solidMines[item]);
  const map = coveredTiles(ore);
  const other = coveredTiles(unwanted);
  const candidates = [];
  for (let turn = 0; turn < 4; turn++) {
    const arms = component.terrain.positions.map((p) => translatePoint(p, { x: 0, y: 0 }, turn));
    const originArm = arms[0];
    for (const k of map.keys()) {
      const [x, y] = k.split(',').map(Number);
      const origin = { x: Math.round(x + 0.5 - originArm.x), y: Math.round(y + 0.5 - originArm.y) };
      let capacity = 0;
      let mixed = 0;
      let deposit = 0;
      for (const p of arms) {
        const key = cell(p.x + origin.x, p.y + origin.y);
        const local = map.get(key);
        if (local) {
          capacity++;
          deposit += Math.min(local, 10_000);
        }
        if (other.has(key)) mixed++;
      }
      const port = translatePoint(materialPort(component).position, origin, turn);
      candidates.push({ origin, turn, capacity, mixed, deposit, distance: distance(station.port.position, port) });
    }
  }
  candidates.sort((a, b) => a.mixed - b.mixed || b.capacity - a.capacity ||
    a.distance - b.distance + (b.deposit - a.deposit) / 2000);
  const best = candidates.find((row) => !row.mixed && row.capacity === component.terrain.positions.length &&
    fits(component, row.origin, row.turn));
  if (!best) throw new Error('No unobstructed natural patch for a full mining module of ' + item);
  return { ...transformLayout(component, best.origin, best.turn), deposit: best };
}

function chooseWater(survey, destination, fits) {
  const sorted = survey.shores.filter(({ sourceTile }) => sourceTile)
    .sort((a, b) => distance(a, destination.position) - distance(b, destination.position));
  const pumps = new Map();
  for (const shore of sorted) {
    if (!pumps.has(shore.direction)) pumps.set(shore.direction, createIndustry('water', { direction: shore.direction }));
    const component = pumps.get(shore.direction);
    const origin = { x: shore.x - component.terrain.shore.x, y: shore.y - component.terrain.shore.y };
    if (fits(component, origin)) return { ...transformLayout(component, origin), shore };
  }
  throw new Error('No unobstructed native shoreline position close to a water station');
}

function collectOil(wells, destination, fits, occupied) {
  const index = wells.map(([x, y, amount]) => {
    const component = createIndustry('crude-oil', { yieldPerSecond: amount / 3000 });
    const origin = { x: x - component.terrain.position.x, y: y - component.terrain.position.y };
    return { x, y, amount, component, origin };
  });
  const points = index.filter(({ component, origin }) => fits(component, origin));
  const fields = points.map((anchor) => {
    const wells = [];
    const neighbors = points.filter((well) => distance(anchor, well) <= 98)
      .sort((a, b) => distance(anchor, a) - distance(anchor, b));
    for (const well of neighbors) {
      if (wells.length >= 16) break;
      if (wells.some((other) => Math.max(Math.abs(well.x - other.x), Math.abs(well.y - other.y)) < 6)) continue;
      wells.push(well);
    }
    return { wells, distance: distance(anchor, destination.position), reserve: wells.reduce((sum, w) => sum + w.amount, 0) };
  });
  fields.sort((a, b) => Math.min(7, b.wells.length) - Math.min(7, a.wells.length) ||
    a.distance - b.distance + (b.reserve - a.reserve) / 100_000);
  const chosen = fields[0]?.wells;
  if (!chosen?.length) throw new Error('The native terrain survey contains no oil wells');
  const layouts = chosen.map(({ component, origin }) => transformLayout(component, origin));
  const baseY = Math.ceil(Math.max(...chosen.map((p) => p.y))) + 12;
  const left = Math.floor(Math.min(...chosen.map((p) => p.x)));
  const right = left + chosen.length * 4;
  let y = baseY;
  for (; y < baseY + 150; y += 2) {
    let safe = true;
    for (let x = left; x <= right; x++) if (occupied.has(cell(x, y))) { safe = false; break; }
    if (safe) break;
  }
  if (y >= baseY + 150) throw new Error('No open apron to collect crude oil near the wells');
  const network = { entities: [], wires: [], ports: [] };
  for (let x = left; x <= right; x++) network.entities.push({ name: 'pipe', position: { x: x + 0.5, y: y + 0.5 } });
  const leading = { position: { x: left + 0.5, y: y + 0.5 }, fluid: 'crude-oil', medium: 'pipe', direction: 12 };
  const links = layouts.map((layout, index) => ({
    source: materialPort(layout),
    destination: { ...leading, position: { x: left + 4 * (index + 1) + 0.5, y: y + 0.5 }, direction: 8 },
  }));
  links.push({ source: leading, destination });
  return { layouts: [...layouts, network], links, wells: chosen.map(({ x, y, amount }) => ({ x, y, amount })) };
}

export function createNaturalSourcePlan(survey, sitePlan) {
  if (!survey.pass || !survey.peaceful) throw new Error('Expected a native peaceful Nauvis survey');
  const stops = sitePlan.rail.stops.filter((row) => ['solids', 'water', 'crude-oil'].includes(row.district));
  const byMaterial = Object.fromEntries(stops.map((row) => [row.item ?? row.fluid, row]));
  const layouts = [];
  const links = [];
  const terrain = [];
  const placement = createRouter([...sitePlan.rail.entities, ...sitePlan.works.flatMap(({ layout }) => layout.entities)]);
  function fits(layout, origin, turns = 0) {
    const { minX, maxX, minY, maxY } = layout.bounds;
    const a = translatePoint({ x: minX, y: minY }, origin, turns);
    const b = translatePoint({ x: maxX, y: maxY }, origin, turns);
    for (let x = Math.floor(Math.min(a.x, b.x)); x < Math.ceil(Math.max(a.x, b.x)); x++) {
      for (let y = Math.floor(Math.min(a.y, b.y)); y < Math.ceil(Math.max(a.y, b.y)); y++) {
        if (placement.occupied.has(cell(x, y))) return false;
      }
    }
    return true;
  }
  function addLayout(layout) {
    layouts.push(layout);
    for (const entity of layout.entities) placement.reserve(entity);
  }
  for (const item of Object.keys(solidMines)) {
    const station = byMaterial[item];
    const otherOres = Object.entries(survey.ores).filter(([name]) => name !== item && name !== 'crude-oil').flatMap(([, points]) => points);
    const layout = chooseMine(item, survey.ores[item], otherOres, station, fits);
    addLayout(layout);
    links.push({ source: materialPort(layout), destination: station.port });
    terrain.push({ item, origin: layout.origin, drills: layout.deposit.capacity });
  }
  const water = chooseWater(survey, byMaterial.water.port, fits);
  addLayout(water);
  links.push({ source: materialPort(water), destination: byMaterial.water.port });
  terrain.push({ fluid: 'water', shore: water.shore });

  const oil = collectOil(survey.ores['crude-oil'], byMaterial['crude-oil'].port, fits, placement.occupied);
  for (const layout of oil.layouts) addLayout(layout);
  links.push(...oil.links);
  terrain.push({ fluid: 'crude-oil', wells: oil.wells });

  const steam = sitePlan.works.find(({ id }) => id === 'steam-power');
  const waterInput = steam.layout.ports.find((port) => port.fluid === 'water');
  const station = sitePlan.rail.stops.find((row) => row.district === steam.id && row.fluid === 'water');
  const heading = (station.port.direction + 8) % 16;
  // A second natural pump feeds the power plant's offload buffer so the grid can start before the first train.
  const tie = {
    medium: 'pipe',
    fluid: 'water',
    position: translatePoint({ x: 5, y: 0 }, station.port.position, (heading / 4 + 3) % 4),
    direction: (heading + 12) % 16,
  };
  const source = chooseWater(survey, waterInput, fits);
  addLayout(source);
  links.push({ source: materialPort(source), destination: tie });
  terrain.push({ fluid: 'water', usage: 'steam', shore: source.shore });
  return { layouts, links, terrain };
}
