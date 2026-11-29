import { createIndustry } from './industries/index.mjs';
import { assembleCityRail, createCityRoads, locateLane, railAt } from './city-grid.mjs';
import { bayLength, buildRailBay } from './rails.mjs';
import { describePort, mallLayout, materials, transformLayout, translatePoint } from './site-plan.mjs';
import { createTrainServices, serviceStationNames } from './train-services.mjs';

const assignments = [
  { road: 'h0-0', travel: 4, plants: [
    ['iron-plate', '铁板厂'], ['copper-plate', '铜板厂'], ['steel-plate', '钢厂'], ['stone-brick', '石砖厂'],
  ] },
  { road: 'h0-1', travel: 4, plants: [
    ['oil-refining', '炼油厂'], ['plastic-bar', '塑料厂'],
  ] },
  { road: 'h1-0', travel: 4, plants: [
    ['mall', '超市'], ['electronic-circuit', '绿板厂'], ['advanced-circuit', '红板厂'],
  ] },
  { road: 'h1-1', travel: 4, plants: [
    ['steam-power', '发电厂'], ['processing-unit', '蓝板厂'], ['lubricant', '润滑油厂'],
    ['sulfur', '硫磺厂'], ['sulfuric-acid', '硫酸厂'],
  ] },
  { road: 'h1-0', travel: 12, start: 444, plants: [
    ['solids', '固体原料站'], ['water', '水站'],
  ] },
  { road: 'h1-1', travel: 12, start: 528, plants: [
    ['crude-oil', '原油及石矿站'],
  ] },
];
const rawSources = {
  solids: [{ item: 'iron-ore' }, { item: 'coal' }, { item: 'copper-ore' }, { item: 'wood' }],
  water: [{ fluid: 'water' }],
  'crude-oil': [{ fluid: 'crude-oil' }, { item: 'stone' }],
};

function buildFleet(stops, service) {
  const given = new Set(stops.filter(({ mode }) => mode === 'load').map(({ label }) => label));
  const trains = stops.filter(({ mode }) => mode === 'unload').map((receiver) => {
    const material = materials[receiver.fluid ?? receiver.item];
    const source = material + '|输出';
    if (!given.has(source)) throw new Error('No source station for ' + receiver.label);
    const role = { mall: '超市', 'train-services': '加油场' }[receiver.district] ?? '工厂';
    return { group: material + ' · ' + role, source, destination: receiver.label,
      wagon: receiver.fluid ? 'fluid-wagon' : 'cargo-wagon' };
  });
  trains.sort((a, b) => a.group.localeCompare(b.group, 'zh-CN'));
  if (trains.length + 6 > service.parking.length) throw new Error('Insufficient waiting capacity for freight and future diversions');
  for (const [index, train] of trains.entries()) train.park = service.parking[index];
  return { waitingLabel: serviceStationNames.waiting, fuelLabel: serviceStationNames.fueling, startingCoal: 100, trains,
    spareWaitingBerths: service.parking.length - trains.length };
}

export function createCitySitePlan() {
  const city = createCityRoads();
  const attached = [];
  const stops = [];
  const works = [];
  const raw = [];
  const paths = [];
  const mall = mallLayout();
  let spawn;
  for (const { road, travel, start = 42, plants } of assignments) {
    const lane = locateLane(city, road, travel);
    const turns = ((travel + 12) % 16) / 4;
    let position = start;
    for (const [id, label] of plants) {
      const terrain = Object.hasOwn(rawSources, id);
      const options = id === 'steam-power' ? { boilers: 20 } : undefined;
      const component = terrain ? null : id === 'mall' ? mall : createIndustry(id, options);
      const ports = terrain ? rawSources[id].map((port) => ({ ...port, role: 'output' }))
        : component.ports.filter(({ role }) => role !== 'power');
      const stationOrder = id === 'mall' ? [
        ...ports.filter(({ medium }) => medium === 'belt').reverse(),
        ...ports.filter(({ medium }) => medium === 'pipe'),
      ] : ports;
      const stopsForBay = stationOrder.map((port) => describePort(port, id === 'mall' ? label : null));
      const length = bayLength(stopsForBay);
      const origin = railAt(lane, position);
      if (position + length + 26 > lane.length) throw new Error('Station fan reaches its next roundabout: ' + id);
      const bay = buildRailBay({ origin, turns, id, stops: stopsForBay, trainLimit: 1 });
      attached.push({ lane, from: position, to: position + length, entities: bay.entities });
      stops.push(...bay.stations);
      if (terrain) {
        raw.push({ id, label, start: origin, turns, stops: stopsForBay });
      } else {
        const { minX, maxX, minY } = component.bounds;
        const offset = {
          x: Math.round((length - (maxX - minX)) / 2) - minX + (id === 'mall' ? 54 : 0),
          y: 51 + (stopsForBay.length - 1) * 12 - minY,
        };
        const layout = transformLayout(component, translatePoint(offset, origin, turns), turns);
        works.push({ id, label, layout, stops: stopsForBay });
        if (id === 'mall') spawn = translatePoint({ x: 8, y: 56 }, layout.origin, turns);
        for (const port of layout.ports) {
          if (port.role === 'power') continue;
          const name = describePort(port, id === 'mall' ? label : null).label;
          const dock = bay.stations.find((stop) => stop.label === name);
          const outgoing = port.role === 'output';
          if (!dock) throw new Error('Missing transfer port for ' + name + ' in ' + id);
          paths.push({ site: id, train: label + ' · ' + name,
            source: outgoing ? port : dock.port, destination: outgoing ? dock.port : port });
        }
      }
      position += length + 40;
    }
  }

  const yardLane = locateLane(city, 'h2-1', 4);
  const yardStart = 28;
  const service = createTrainServices({ origin: railAt(yardLane, yardStart), parking: 54 });
  const yardLength = service.exit.position.x - service.entry.position.x;
  if (yardStart + yardLength + 26 > yardLane.length) throw new Error('Train yard reaches its next roundabout');
  attached.push({ lane: yardLane, from: yardStart, to: yardStart + yardLength, entities: service.entities });
  stops.push(...service.stops.map((row) => ({ ...row, district: 'train-services' })));
  const { entities } = assembleCityRail(city, attached);
  const fleet = buildFleet(stops, service);
  return { rectangle: city.bounds, city, works, raw, paths, rail: { entities, stops },
    service, fleet, researched: mall.plan.researched, spawn };
}
