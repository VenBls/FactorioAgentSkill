import { translatePoint } from '../../site-plan.mjs';
import { createRouter } from '../../routing.mjs';

const same = (a, b) => a.x === b.x && a.y === b.y;
const span = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const directions = [[0, -1, 0], [1, 0, 4], [0, 1, 8], [-1, 0, 12]];

function reserveLocomotiveEngines(entities, wires, outputPosition, requesterPosition) {
  const requester = entities.find(row => same(row.position, requesterPosition));
  if (requester?.name !== 'requester-chest') throw new Error('Cannot find the locomotive requester');
  const shifted = (p, dx, dy, count) => ({ x: p.x + dx * count, y: p.y + dy * count });
  const engineRule = { first_signal: { name: 'engine-unit' }, comparator: '<', constant: 40 };
  const arm = (position, direction) => ({ name: 'fast-inserter', position, direction,
    control_behavior: { circuit_enabled: true, circuit_condition: engineRule } });
  const candidates = [];
  for (const [dx, dy, facing] of directions) {
    const source = { name: 'fast-transport-belt', medium: 'belt', item: 'engine-unit',
      position: shifted(outputPosition, dx, dy, 2), direction: facing };
    const originArm = arm(shifted(outputPosition, dx, dy, 1), (facing + 8) % 16);
    for (const [tx, ty, target] of directions) {
      const destination = { name: 'fast-transport-belt', medium: 'belt', item: 'engine-unit',
        position: shifted(requesterPosition, tx, ty, 2), direction: (target + 8) % 16 };
      const targetArm = arm(shifted(requesterPosition, tx, ty, 1), target);
      candidates.push({ source, originArm, destination, targetArm,
        distance: Math.hypot(source.position.x - destination.position.x, source.position.y - destination.position.y) });
    }
  }
  const base = createRouter(entities);
  for (const { source, originArm, destination, targetArm } of candidates.toSorted((a, b) => a.distance - b.distance)) {
    const parts = [originArm, source, destination, targetArm];
    if (parts.some(({ position }) => base.occupied.has(Math.floor(position.x) + ',' + Math.floor(position.y)))) continue;
    const router = createRouter([...entities, ...parts]);
    router.protectEndpoints([{ source, destination }]);
    let path;
    try { path = router.route(source, destination); } catch { continue; }
    let id = Math.max(...entities.map(({ entity_number }) => entity_number));
    const added = [originArm, source, ...router.entities, destination, targetArm].map(({ medium, item, ...row }) => ({
      ...row, entity_number: ++id,
    }));
    const signal = [...added, requester].map(row => row.entity_number);
    for (let index = 1; index < signal.length; index++) wires.push([signal[index - 1], 1, signal[index], 1]);
    requester.request_filters = structuredClone(requester.request_filters);
    for (const section of requester.request_filters.sections) {
      section.filters = section.filters.filter(({ name }) => name !== 'engine-unit')
        .map((row, i) => ({ ...row, index: i + 1 }));
    }
    entities.push(...added);
    return { source: outputPosition, destination: requesterPosition, beltStages: path.stages, threshold: 40 };
  }
  throw new Error('Cannot route the local engine belt to the locomotive cell');
}

export function prepareHybridCatalog(catalog, bulkOutputs = []) {
  const iron = catalog.solidInputs.find(({ item }) => item === 'iron-plate');
  if (!iron) throw new Error('Catalog has no dedicated iron feed for gears and pipes');
  const duplicates = new Set(bulkOutputs.filter(({ item, pickup }) => pickup && item !== 'pipe').map(({ item }) => item));
  const key = ({ x, y }) => x + ',' + y;
  const inactive = new Set();
  const outputs = new Map(catalog.outputs.map(row => [row.item, row.position]));
  for (const machine of catalog.machineAnchors) {
    if (!duplicates.has(machine.item)) continue;
    const output = outputs.get(machine.item);
    const next = direction => key({
      x: machine.position.x + 2 * Math.sign(direction.x - machine.position.x),
      y: machine.position.y + 2 * Math.sign(direction.y - machine.position.y),
    });
    if (!machine.requester || !output) throw new Error('Cannot isolate the redundant catalog recipe ' + machine.item);
    for (const cell of [key(machine.position), key(machine.requester), key(output), next(machine.requester), next(output)]) {
      inactive.add(cell);
    }
  }
  const removed = new Set(catalog.entities.filter(entity => inactive.has(key(entity.position))).map(entity => entity.entity_number));
  let upgraded = false;
  const entities = catalog.entities.filter(entity => !removed.has(entity.entity_number)).map(entity => {
    if (!same(entity.position, iron.buffer)) return { ...entity };
    if (entity.name !== 'passive-provider-chest') throw new Error('Unexpected catalog iron buffer prototype');
    upgraded = true;
    const { bar, ...withoutBar } = entity;
    return { ...withoutBar, name: 'requester-chest',
      request_filters: { sections: [{ index: 1, filters: [{
        index: 1, name: 'iron-plate', quality: 'normal', comparator: '=', count: 200,
      }] }] } };
  });
  if (!upgraded) throw new Error('Catalog iron buffer is missing from its blueprint');
  const wires = catalog.wires.filter(([first, , second]) => !removed.has(first) && !removed.has(second));
  const engines = outputs.get('engine-unit');
  const locomotive = catalog.machineAnchors.find(({ item }) => item === 'locomotive')?.requester;
  const sharedEngineFeed = duplicates.size ? reserveLocomotiveEngines(entities, wires, engines, locomotive) : undefined;
  return { ...catalog, entities, wires, sharedIronRequester: iron.buffer, catalogDuplicatesRemoved: [...duplicates],
    sharedEngineFeed, outputs: catalog.outputs.filter(({ item }) => !duplicates.has(item)),
    machineAnchors: catalog.machineAnchors.filter(({ item }) => !duplicates.has(item)) };
}

export function addCatalogIronTap(bulk, { gear = false } = {}) {
  const x = gear ? 15.5 : 12.5;
  const inlet = { x, y: 112.5 };
  const pickup = { x, y: 111.5 };
  const provider = { x, y: 110.5 };
  if (!bulk.entities.some(entity => entity.name === 'fast-transport-belt' && same(entity.position, inlet))) {
    throw new Error('Missing M03 secondary iron inlet for the catalog transfer');
  }
  const occupied = createRouter(bulk.entities);
  const entities = [...bulk.entities], wires = [...bulk.wires];
  let id = Math.max(...bulk.entities.map(({ entity_number }) => entity_number));
  function add(name, position, fields, radius = 0) {
    for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
      if (occupied.occupied.has(Math.floor(position.x + dx) + ',' + Math.floor(position.y + dy))) {
        throw new Error('Catalog iron transfer would collide at ' + JSON.stringify(position));
      }
    }
    const entity = { entity_number: ++id, name, position, ...fields };
    occupied.reserve(entity);
    entities.push(entity);
    return entity.entity_number;
  }
  function stockArm(position, item, amount) {
    return add('inserter', position, { direction: 8, override_stack_size: 1, control_behavior: {
      circuit_enabled: true, circuit_condition: { first_signal: { name: item }, comparator: '<', constant: amount },
    } });
  }
  const arm = stockArm(pickup, 'iron-plate', 80);
  const buffer = add('passive-provider-chest', provider);
  wires.push([arm, 1, buffer, 1]);
  let catalogGearTap;
  if (gear) {
    add('inserter', { x: 12.5, y: 111.5 }, { direction: 8, override_stack_size: 1 });
    add('assembling-machine-2', { x: 12.5, y: 109.5 }, { recipe: 'iron-gear-wheel' }, 1);
    const stock = stockArm({ x: 12.5, y: 107.5 }, 'iron-gear-wheel', 100);
    catalogGearTap = { x: 12.5, y: 106.5 };
    const output = add('passive-provider-chest', catalogGearTap);
    wires.push([stock, 1, output, 1]);
  }
  return { ...bulk, entities, wires, catalogIronTap: provider, catalogGearTap };
}

export function measureCatalogReach(bulk, catalog, bulkPlacement, catalogPlacement) {
  const place = (roboports, { factoryOrigin, turns }) => roboports.map(p => translatePoint(p, factoryOrigin, turns));
  const bulkWorld = place(bulk.roboports, bulkPlacement);
  const catalogWorld = place(catalog.roboports, catalogPlacement);
  const nearest = bulkWorld.flatMap(bulkPosition => catalogWorld.map(catalogPosition => ({
    bulk: bulkPosition, catalog: catalogPosition, separation: span(bulkPosition, catalogPosition),
  }))).toSorted((a, b) => a.separation - b.separation)[0];
  if (!nearest) throw new Error('Both sides need a roboport');
  return { ...nearest, expectedOverlap: nearest.separation < 50, bulkWorld, catalogWorld };
}

export function planCatalogBridge(bulk, catalog, bulkPlacement, catalogPlacement, occupiedEntities, terrain) {
  const reach = measureCatalogReach(bulk, catalog, bulkPlacement, catalogPlacement);
  if (reach.expectedOverlap) return { reach, entities: [], wires: [], roboports: [] };
  const occupied = createRouter(occupiedEntities).occupied;
  const nearestPairs = reach.bulkWorld.flatMap(a => reach.catalogWorld.map(b => ({ a, b, distance: span(a, b) })))
    .filter(({ distance }) => distance <= 96).toSorted((a, b) => a.distance - b.distance);
  function clear(position, radius) {
    for (let dy = -radius; dy < radius; dy++) for (let dx = -radius; dx < radius; dx++) {
      const point = { x: position.x + dx, y: position.y + dy };
      if (occupied.has(point.x + ',' + point.y) || !terrain.isAvailable(point)) return false;
    }
    return true;
  }
  const substations = occupiedEntities.filter(({ name }) => name === 'substation');
  const powerOffsets = [[0, -4], [0, 4], [4, 0], [-4, 0], [4, 4], [-4, -4], [-4, 4], [4, -4]];
  const checked = new Set();
  for (const { a, b } of nearestPairs) {
    const x = Math.round((a.x + b.x) / 2);
    const y = Math.round((a.y + b.y) / 2);
    for (let distance = 0; distance <= 24; distance++) {
      for (let dy = -distance; dy <= distance; dy++) for (let dx = -distance; dx <= distance; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== distance) continue;
        const position = { x: x + dx, y: y + dy };
        const key = position.x + ',' + position.y;
        if (checked.has(key)) continue;
        checked.add(key);
        const spans = [reach.bulkWorld, reach.catalogWorld].map(group => Math.min(...group.map(point => span(position, point))));
        if (spans.some(distance => distance > 48) || !clear(position, 2)) continue;
        const sharedPower = substations.some(row => span(position, row.position) <= 8);
        const power = !sharedPower && powerOffsets.map(([px, py]) => ({ x: position.x + px, y: position.y + py }))
          .find(candidate => clear(candidate, 1));
        if (!sharedPower && !power) continue;
        const entities = [{ name: 'roboport', position, entity_number: 1 }];
        if (power) entities.push({ name: 'substation', position: power, entity_number: 2 });
        return { reach, entities, wires: [], roboports: [position], power: power || undefined, spans };
      }
    }
  }
  throw new Error('No obstacle-free single roboport between catalog and M03: ' + reach.separation + ' tiles apart');
}
