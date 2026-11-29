import { buildRobotMall } from './mall/layout.mjs';
import { createIndustry } from './industries/index.mjs';
import { bayLength, createRailGrid } from './rails.mjs';

export const materials = Object.freeze({
  'iron-ore': '铁矿', 'copper-ore': '铜矿', stone: '石矿', coal: '煤炭', wood: '木材',
  'iron-plate': '铁板', 'copper-plate': '铜板', 'steel-plate': '钢材', 'stone-brick': '石砖',
  'crude-oil': '原油', water: '水', 'petroleum-gas': '石油气', 'light-oil': '轻油',
  'heavy-oil': '重油', lubricant: '润滑油', sulfur: '硫磺', 'sulfuric-acid': '硫酸',
  'plastic-bar': '塑料', battery: '电池', 'electronic-circuit': '绿板',
  'advanced-circuit': '红板', 'processing-unit': '蓝板',
});

const districts = {
  north: [
    ['mall', '超市'],
    ['electronic-circuit', '绿板厂'],
    ['advanced-circuit', '红板厂'],
    ['processing-unit', '蓝板厂'],
    ['crude-oil', '原油站'],
  ],
  east: [
    ['oil-refining', '炼油厂'],
    ['plastic-bar', '塑料厂'],
    ['sulfur', '硫磺厂'],
    ['sulfuric-acid', '硫酸厂'],
  ],
  south: [
    ['iron-plate', '铁板厂'],
    ['copper-plate', '铜板厂'],
    ['steel-plate', '钢厂'],
    ['stone-brick', '石砖厂'],
    ['steam-power', '发电厂'],
    ['lubricant', '润滑油厂'],
  ],
  west: [
    ['solids', '固体原料站'],
    ['water', '水站'],
  ],
};
const rotations = { north: 0, east: 1, south: 2, west: 3 };
const supplyOnly = {
  solids: [
    { item: 'iron-ore' }, { item: 'coal' }, { item: 'copper-ore' }, { item: 'wood' },
  ],
  water: [{ fluid: 'water' }],
  'crude-oil': [{ fluid: 'crude-oil' }, { item: 'stone' }],
};
const options = { 'steam-power': { boilers: 20 } };

export function rotatePoint({ x, y }, turns) {
  const [dx, dy] = [[x, y], [-y, x], [-x, -y], [y, -x]][turns];
  return { x: dx, y: dy };
}

export function translatePoint(p, offset, turns = 0) {
  const { x, y } = rotatePoint(p, turns);
  return { x: x + offset.x, y: y + offset.y };
}

export function transformLayout(layout, origin, turns = 0) {
  const absolute = (p) => translatePoint(p, origin, turns);
  return {
    ...layout,
    entities: layout.entities.map((entry) => {
      const { position, direction, ...rest } = entry;
      const adjusted = (direction ?? 0) + 4 * turns;
      return { ...rest, position: absolute(position), direction: adjusted % 16 };
    }),
    ports: layout.ports.map((port) => ({
      ...port,
      position: absolute(port.position),
      ...(port.direction == null ? {} : { direction: (port.direction + 4 * turns) % 16 }),
    })),
    ...(layout.startup ? { startup: layout.startup.map((row) => ({ ...row, position: absolute(row.position) })) } : {}),
    ...(layout.roboports ? { roboports: layout.roboports.map(absolute) } : {}),
    origin,
    turns,
  };
}

function outputLabel(port) {
  return materials[port.fluid ?? port.item] + '|输出';
}

export function describePort(port, siteLabel) {
  const material = port.fluid ?? port.item;
  if (!Object.hasOwn(materials, material)) throw new Error('No train name for ' + material);
  const shipment = port.fluid ? { fluid: port.fluid } : { item: port.item };
  const output = port.role === 'output';
  return {
    ...shipment,
    mode: output ? 'load' : 'unload',
    label: output ? outputLabel(port) : (siteLabel ? siteLabel + '|' : '') + materials[material] + '|输入',
    rate: port.rate ?? null,
  };
}

export function mallLayout() {
  const mall = buildRobotMall();
  return {
    ...mall,
    ports: [
      ...mall.solidInputs.map((port) => ({ ...port, role: 'input', medium: 'belt', rate: 1800 })),
      ...mall.fluidInputs.map((port) => ({ ...port, role: 'input', medium: 'pipe', direction: 4 })),
      { role: 'power', position: mall.power },
    ],
  };
}

export function createStarterSitePlan() {
  const rectangle = { left: -885, top: -553, right: 895, bottom: 777 };
  const raw = [];
  const works = [];
  const schedule = [];
  const mall = mallLayout();
  let earliest;
  for (const [side, sequence] of Object.entries(districts)) {
    const turns = rotations[side];
    const vertical = turns % 2 === 1;
    const span = vertical ? rectangle.bottom - rectangle.top : rectangle.right - rectangle.left;
    let drift = 226;
    for (const [id, label] of sequence) {
      const sourceOnly = Object.hasOwn(supplyOnly, id);
      const component = sourceOnly ? null : id === 'mall' ? mall : createIndustry(id, options[id]);
      const ports = sourceOnly ? supplyOnly[id].map((port) => ({ ...port, role: 'output' }))
        : component.ports.filter((port) => port.role !== 'power');
      const stationOrder = id === 'mall'
        ? [...ports.filter(({ medium }) => medium === 'belt').reverse(), ...ports.filter(({ medium }) => medium === 'pipe')]
        : ports;
      const stops = stationOrder.map((port) => describePort(port, label));
      const length = bayLength(stops);
      const start = [
        { x: rectangle.left + drift, y: rectangle.top },
        { x: rectangle.right, y: rectangle.top + drift },
        { x: rectangle.right - drift, y: rectangle.bottom },
        { x: rectangle.left, y: rectangle.bottom - drift },
      ][turns];
      schedule.push({ id, side, ...start, stops });
      if (sourceOnly) {
        raw.push({ id, label, start, turns, stops });
      } else {
        const { minX, maxX, minY } = component.bounds;
        const x = Math.round((length - (maxX - minX)) / 2) - minX + (id === 'mall' ? 54 : 0);
        const y = 51 + (stops.length - 1) * 12 - minY;
        const origin = translatePoint({ x, y }, start, turns);
        const layout = transformLayout(component, origin, turns);
        works.push({ id, label, layout, stops });
        if (id === 'mall') earliest = { x: origin.x + 8, y: origin.y + 56 };
      }
      drift += length + 38;
    }
    if (drift - 38 > span - 110) throw new Error(side + ' districts extend into the adjacent corner');
  }
  const rail = createRailGrid(rectangle, schedule);
  const paths = [];
  const labeled = new Set();
  for (const yard of rail.stops) {
    if (labeled.has(yard.label)) throw new Error('Duplicate stop: ' + yard.label);
    labeled.add(yard.label);
  }
  for (const site of works) {
    const stops = rail.stops.filter((stop) => stop.district === site.id);
    for (const port of site.layout.ports) {
      if (port.role === 'power') continue;
      const stop = stops.find((record) => record.label === describePort(port, site.label).label);
      if (!stop) throw new Error('Missing train interface for ' + site.id);
      paths.push({
        site: site.id,
        train: stop.label,
        source: port.role === 'output' ? port : stop.port,
        destination: port.role === 'output' ? stop.port : port,
      });
    }
  }
  return { rectangle, works, raw, paths, rail, researched: mall.plan.researched, spawn: earliest };
}
