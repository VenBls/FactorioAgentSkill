import { buildRailBay } from '../../rails.mjs';
import { buildCorridor, directionBetween, distance, laneOffset, moved, opposite, positionKey, railKey } from './geometry.mjs';
import { TileField, footprint, reserveRoute, routeTerrain } from './terrain.mjs';
import { buildBranchTracks, planBranches, terminalOptions } from './branches.mjs';
import { crossingsOn, outsideCrossing, protectShortSignalApproaches, safeguardCrossings } from './crossings.mjs';

const railNames = new Set(['straight-rail', 'curved-rail-a', 'curved-rail-b', 'half-diagonal-rail']);
const isSignal = ({ name }) => name === 'rail-chain-signal' || name === 'rail-signal';
const railGrid = ({ x, y }) => Number.isSafeInteger(x) && Number.isSafeInteger(y) && Math.abs(x % 2) === 1 && Math.abs(y % 2) === 1;

function districtData(district) {
  const layout = district.layout ?? buildRailBay(district);
  const { id, origin, turns } = district;
  const lead = district.lead ?? 36;
  // The mining survey's from/to anchors locate its driving lane. Custom prebuilt layouts can instead declare median endpoints.
  const from = (district.layout && district.from) ?? moved(origin, turns, -(district.entryLead ?? lead), -laneOffset);
  const to = (district.layout && district.to) ?? moved(origin, turns, layout.length + (district.exitLead ?? lead), -laneOffset);
  if (!railGrid(from) || !railGrid(to) || directionBetween(from, to) !== turns || distance(from, to) < 36) {
    throw new Error('Invalid median interval for ' + id);
  }
  const midpoint = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const limits = layout.entities.reduce(([x0, y0, x1, y1], entity) => {
    const { x, y } = entity.position;
    return [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }, [Infinity, Infinity, -Infinity, -Infinity]);
  const localAssets = layout.entities.map(footprint);
  return { id, from, to, turns, midpoint, origin, layout, limits, inline: district.inline === true,
    reservations: [...reserveRoute([from, to]), ...localAssets] };
}

function reverse(site) {
  return { ...site, from: site.to, to: site.from, turns: opposite(site.turns), reversed: true };
}

function plannedOrder(sites, mode) {
  if (mode === 'west') return sites.toSorted((a, b) => a.midpoint.x - b.midpoint.x || a.midpoint.y - b.midpoint.y);
  if (mode === 'north') return sites.toSorted((a, b) => a.midpoint.y - b.midpoint.y || a.midpoint.x - b.midpoint.x);
  const left = sites.toSorted((a, b) => a.midpoint.x - b.midpoint.x);
  const order = left.splice(mode === 'west-first' ? 0 : -1, 1);
  while (left.length) {
    const last = order.at(-1).midpoint;
    left.sort((a, b) => distance(last, a.midpoint) - distance(last, b.midpoint));
    order.push(left.shift());
  }
  return order;
}

function estimatedLink(a, b) {
  const length = distance(a.to, b.from);
  if (length === 0) return 10000;
  const lookAhead = (p, heading) => distance(moved(p, heading, 42), b.from);
  const entryPenalty = distance(a.to, moved(b.from, b.turns, -42));
  return length + (lookAhead(a.to, a.turns) + entryPenalty - 2 * length) * 0.6;
}

function tryChain(survey, sites, order, obstacles, misses) {
  const base = [obstacles, ...sites.map(({ reservations }) => reservations)];
  const guarded = sites.flatMap(site => [site.from, site.to].map(position => ({ position, direction: site.turns })));
  let attempts = 0;
  const terrain = new TileField(survey);
  const caps = new Map();
  const ground = new TileField(survey, base);
  function choicesForCap(position, heading) {
    const key = positionKey(position) + ':' + heading;
    if (!caps.has(key)) caps.set(key, terminalOptions(ground, position, heading));
    return caps.get(key);
  }
  function build(path, links, placed, firstCap) {
    if (path.length === order.length) {
      const last = path.at(-1);
      const options = choicesForCap(last.to, last.turns);
      if (!options.length) {
        misses.push('No dry turnback at ' + last.id + ' (' + positionKey(last.to) + ')');
        return null;
      }
      const traffic = new TileField(survey, placed);
      const lastCap = options.find(({ reservations }) => !reservations.some((box) => traffic.hit(...box)));
      return lastCap ? { path, links, firstCap, lastCap } : null;
    }
    if (attempts >= 32) return null;
    const last = path.at(-1);
    const descriptor = order[path.length];
    const choices = [descriptor, reverse(descriptor)].sort((a, b) => estimatedLink(last, a) - estimatedLink(last, b));
    for (const site of choices) {
      attempts++;
      const field = new TileField(survey, [...base, ...placed]);
      const route = routeTerrain(field, last.to, site.from, last.turns, site.turns, { guarded });
      if (!route) {
        misses.push(last.id + ' (' + positionKey(last.to) + ') → ' + site.id + ' (' + positionKey(site.from) + ')');
        continue;
      }
      const result = build([...path, site], [...links, {
        from: last.id, to: site.id, ...route,
      }], [...placed, reserveRoute(route.points)], firstCap);
      if (result) return result;
    }
    return null;
  }
  for (const first of [order[0], reverse(order[0])]) {
    const options = choicesForCap(first.from, opposite(first.turns));
    if (!options.length) {
      misses.push('No dry turnback at ' + first.id + ' (' + positionKey(first.from) + ')');
      continue;
    }
    for (const cap of options) {
      const result = build([first], [], [cap.reservations], cap);
      if (result) return { ...result, terrain };
    }
  }
  return null;
}

function connectPower(entities, links) {
  const numberByPosition = new Map(entities.filter(({ name }) => name === 'big-electric-pole')
    .map((entity) => [positionKey(entity.position), entity.entity_number]));
  return links.map(({ from, to }) => [numberByPosition.get(positionKey(from)), 5, numberByPosition.get(positionKey(to)), 5]);
}

function carryAssetWires(sites, entities) {
  const ids = new Map(entities.map(entity => [railKey(entity), entity.entity_number]));
  return sites.flatMap(({ id, layout }) => {
    const local = new Map(layout.entities.filter(row => row.entity_number != null)
      .map(row => [row.entity_number, ids.get(railKey(row))]));
    return (layout.wires ?? []).map(([a, aHandle, b, bHandle]) => {
      if (local.get(a) == null || local.get(b) == null) throw new Error('Internal wire endpoint missing from rail district ' + id);
      return [local.get(a), aHandle, local.get(b), bHandle];
    });
  });
}

export function createTerrainRail({ survey, districts, order, obstacles = [], topology = 'auto', progress }) {
  if (!Array.isArray(districts) || !districts.length) throw new Error('Provide at least one surveyed rail district');
  if (!['auto', 'backbone', 'chain'].includes(topology)) throw new Error('Invalid railway topology ' + topology);
  const sites = districts.map(districtData);
  if (new Set(sites.map(({ id }) => id)).size !== sites.length) throw new Error('Rail district identifiers must be unique');
  const routed = sites.filter(site => !site.inline);
  if (!routed.length) throw new Error('At least one district must establish the new trunk');
  const byId = new Map(routed.map((site) => [site.id, site]));
  const candidates = order ? [order.map((id) => byId.get(id))] : ['west-first', 'east-first', 'west', 'north']
    .map((mode) => plannedOrder(routed, mode));
  if (candidates.some((rows) => rows.includes(undefined) || new Set(rows).size !== routed.length)) {
    throw new Error('A custom route order must include every district once');
  }
  const misses = [];
  const tried = new Set();
  let search;
  if (!order && (topology === 'backbone' || (topology === 'auto' && routed.length > 3))) {
    search = planBranches(survey, routed, obstacles, misses, progress);
  }
  if (!search && topology !== 'backbone') {
    for (const rows of candidates) {
      for (const path of [rows, rows.toReversed()]) {
        const identifier = path.map(({ id }) => id).join('|');
        if (tried.has(identifier)) continue;
        tried.add(identifier);
        search = tryChain(survey, routed, path, obstacles, misses);
        if (search) break;
      }
      if (search) break;
    }
  }
  if (!search) throw new Error('No terrain-following double-track route. Last rejected connections: ' + misses.slice(-16).join(' • '));
  const { links, roads, firstCap, lastCap } = search;
  const path = search.path ?? roads.flatMap(({ sites }) => sites);
  const terrain = search.terrain ?? new TileField(survey);
  const noSignal = ({ x, y }) => sites.some(({ limits: [x0, y0, x1, y1] }) =>
    x >= x0 - 12 && x <= x1 + 12 && y >= y0 - 12 && y <= y1 + 12);
  let corridor;
  if (roads) {
    corridor = buildBranchTracks(roads, noSignal);
  } else {
    const waypoints = [...firstCap.points.toReversed(), path[0].to];
    for (const [index, link] of links.entries()) waypoints.push(...link.points.slice(1), path[index + 1].to);
    waypoints.push(...lastCap.points.slice(1));
    corridor = buildCorridor(waypoints, { noSignal, mirrors: [firstCap.mirror, lastCap.mirror] });
  }
  const crossings = crossingsOn(roads?.map(({ points }) => points) ?? [corridor.path]);
  corridor = safeguardCrossings(corridor, crossings);
  const deduplicated = new Map(corridor.entities.map((entity) => [railKey(entity), entity]));
  for (const { inline, id, origin, turns, layout } of sites) {
    if (!inline) continue;
    for (let step = -4; step <= layout.length + 4; step += 2) {
      const position = moved(origin, turns, step);
      if (!deduplicated.has(railKey({ name: 'straight-rail', position, direction: (4 + turns * 4) % 8 }))) {
        throw new Error('The inline district ' + id + ' does not fit the existing lane at ' + positionKey(position));
      }
    }
  }
  for (const site of sites) {
    for (const entity of site.layout.entities) {
      if (!outsideCrossing(entity, crossings)) continue;
      const key = railKey(entity);
      if (deduplicated.has(key) && !railNames.has(entity.name)) throw new Error('Two rail assets overlap at ' + key);
      deduplicated.set(key, entity);
    }
  }
  const entities = [...deduplicated.values()].map((entity, index) => ({ ...entity, entity_number: index + 1 }));
  const shortSignalApproaches = protectShortSignalApproaches(entities);
  const surveyedRails = [...entities.filter(row => railNames.has(row.name)),
    ...corridor.entities.filter(row => row.name === 'big-electric-pole')];
  const forbidden = surveyedRails.filter(entity => terrain.hit(...footprint(entity)));
  if (forbidden.length) {
    throw new Error('Track or pole footprint overlaps a protected tile: ' + forbidden.slice(0, 8).map(railKey).join(' • '));
  }
  const routes = [...path.map(({ id, from, to, reversed }) => ({ id, from, to, reversed: Boolean(reversed) })),
    ...sites.filter(({ inline }) => inline).map(({ id, from, to }) => ({ id, from, to, inline: true }))];
  const powerTaps = sites.map(({ id, midpoint }) => {
    const pole = corridor.power.reduce((best, candidate) => distance(midpoint, candidate) < distance(midpoint, best) ? candidate : best);
    return { id, name: 'big-electric-pole', position: pole };
  });
  return { entities, wires: [...connectPower(entities, corridor.powerLinks), ...carryAssetWires(sites, entities)],
    stations: sites.flatMap(({ layout }) => layout.stations),
    path: corridor.path, branches: roads?.slice(1).map(({ points }) => points) ?? [], crossings,
    power: corridor.power, powerLinks: corridor.powerLinks, powerTaps, routes, links, shortSignalApproaches,
    audit: { placementTerrain: 'surveyed dry land', tracks: entities.filter((row) => railNames.has(row.name)).length,
      lanes: 2, driving: 'right', signals: entities.filter(isSignal).length,
      turns: roads ? roads.reduce((sum, { points }) => sum + points.length - 2, 0) : corridor.path.length - 2,
      teeJunctions: roads?.reduce((sum, { junctions }) => sum + junctions.length, 0) ?? 0,
      levelCrossings: crossings.length,
      medianPoles: corridor.power.length, protectedFootprintOverlaps: forbidden.length,
      maxMedianWireLength: Math.max(...corridor.powerLinks.map(({ distance }) => distance)) } };
}
