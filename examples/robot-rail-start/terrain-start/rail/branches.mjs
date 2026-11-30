import { buildCorridor, buildTee, directionBetween, distance, moved, opposite, positionKey, simplify, turnaround } from './geometry.mjs';
import { clearStraight, footprint, reserveRoute, routeTerrain, TileField } from './terrain.mjs';

const reverseSite = (site) => ({ ...site, from: site.to, to: site.from, turns: opposite(site.turns), reversed: !site.reversed });
const areClose = (first, second, limit) => Math.hypot(first.x - second.x, first.y - second.y) <= limit;
const steps = [0, 1];
const overlap = ([a, b, c, d], [x, y, xx, yy]) => a <= xx && c >= x && b <= yy && d >= y;

export function terminalOptions(field, position, heading) {
  const extended = [{ points: [position], direction: heading }];
  for (const advance of [16, 32, 48, 64, 80]) {
    const point = moved(position, heading, advance);
    if (clearStraight(field, position, point, heading)) extended.push({ points: [position, point], direction: heading });
  }
  for (const advance of [22, 42, 62]) {
    const corner = moved(position, heading, advance);
    if (!clearStraight(field, position, corner, heading)) break;
    for (const direction of [(heading + 1) % 4, (heading + 3) % 4]) {
      for (const length of [42, 62]) {
        const end = moved(corner, direction, length);
        if (clearStraight(field, corner, end, direction)) extended.push({ points: [position, corner, end], direction });
      }
    }
  }
  for (const { points, direction } of extended.filter(entry => entry.points.length === 3)) {
    const corner = points.at(-1);
    for (const turn of [(direction + 1) % 4, (direction + 3) % 4]) {
      if (turn === opposite(heading)) continue;
      const end = moved(corner, turn, 42);
      if (clearStraight(field, corner, end, turn)) extended.push({ points: [...points, end], direction: turn });
    }
  }
  const options = [];
  for (const { points, direction } of extended) {
    if (options.length >= 6) break;
    const approach = points.length > 1 ? buildCorridor(points, { terminal: false, noSignal: () => true }).entities : [];
    for (const mirror of [false, true]) {
      const cap = turnaround(points.at(-1), direction, mirror);
      const entities = [...approach, ...cap.entities, ...cap.power.map((point) => ({ name: 'big-electric-pole', position: point }))];
      const reservations = entities.map(footprint);
      if (reservations.some((box) => field.hit(...box))) continue;
      options.push({ points, mirror, reservations });
    }
  }
  return options;
}

function edge(path, side) {
  return side === 0
    ? { position: path[0], heading: directionBetween(path[1], path[0]) }
    : { position: path.at(-1), heading: directionBetween(path.at(-2), path.at(-1)) };
}
function openTerminal(route, side) {
  const original = side === 0 ? route.points.toReversed() : route.points;
  const junction = route.terminals[side].points[0];
  for (let index = original.length - 2; index >= 0; index--) {
    const first = original[index], next = original[index + 1];
    if (distance(first, junction) + distance(junction, next) === distance(first, next)) {
      return simplify([...original.slice(0, index + 1), junction]);
    }
  }
  throw new Error('Could not reopen the terminal at ' + positionKey(junction));
}

function routeReservations(road, excludedTerminal, alternativePath = road.points) {
  return [
    ...reserveRoute(alternativePath),
    ...road.terminals.flatMap((terminal, index) => terminal && index !== excludedTerminal ? terminal.reservations : []),
    ...road.junctions.flatMap(({ tee }) => tee.entities.map(footprint)),
  ];
}

function candidateJunctions(roads, ground) {
  const candidates = [];
  const blocked = roads.map(road => reserveRoute(road.points));
  const allCaps = roads.flatMap(({ terminals }) => terminals.flatMap(cap => cap?.reservations ?? []));
  const previousForks = roads.flatMap(({ junctions }) => junctions.flatMap(({ tee }) => tee.entities.map(footprint)));
  for (const [index, { points, junctions }] of roads.entries()) {
    for (const [segment, from] of points.slice(0, -1).entries()) {
      const to = points[segment + 1];
      const length = distance(from, to);
      const direction = directionBetween(from, to);
      for (let interval = 48; interval <= length - 48; interval += 16) {
        const center = moved(from, direction, interval);
        if (junctions.some(({ center: other }) => areClose(center, other, 110))) continue;
        const otherTracks = blocked.flatMap((tracks, i) => i === index ? tracks.filter((_, s) => s !== segment) : tracks);
        const reserved = [...otherTracks, ...allCaps, ...previousForks];
        for (const heading of [direction, opposite(direction)]) {
          const tee = buildTee(center, heading);
          const joining = [...tee.entities, ...tee.power.map(position => ({name:'big-electric-pole', position}))];
          const localBoxes = joining.map(footprint);
          if (localBoxes.some(box => ground.hit(...box))) continue;
          if (localBoxes.some(box => reserved.some(track => overlap(box, track)))) continue;
          candidates.push({ type: 'junction', center, heading: tee.branch, position: tee.branchStart,
            direction: heading, tee, index, segment, connected: roads[index] });
        }
      }
    }
  }
  return candidates;
}

function appendDistrict(roads, gate, site, link, tail) {
  const route = gate.connected;
  if (gate.type === 'junction') {
    route.junctions.push({ center: gate.center, direction: gate.direction, tee: gate.tee });
    const points = simplify([...link.points, site.to, ...tail.points.slice(1)]);
    roads.push({
      points, terminals: [null, tail], junctions: [], parent: gate.index, entry: gate.tee,
      sites: [site],
    });
  } else {
    if (gate.side === 0) {
      route.points.reverse();
      route.terminals.reverse();
      route.sites = route.sites.toReversed().map(reverseSite);
    }
    route.points = simplify([...gate.approach, ...link.points.slice(1), site.to, ...tail.points.slice(1)]);
    route.terminals[1] = tail;
    route.sites.push(site);
  }
}

function joinRank(gate, site, ways) {
  const direct = distance(gate.position, site.from);
  const start = distance(moved(gate.position, gate.heading, 34), site.from);
  const end = distance(gate.position, moved(site.from, site.turns, -34));
  const inconvenientTee = gate.type === 'junction' ? 32 : 0;
  return direct + 0.7 * ((start - direct) + (end - direct)) + inconvenientTee + Math.max(0, 2 - ways) * 8;
}

function formGraph(survey, ground, base, sites, terminals, first, start, end, misses, progress) {
  const roads = [{ points: simplify([...start.points.toReversed(), first.to, ...end.points.slice(1)]),
    terminals: [start, end], sites: [first], junctions: [] }];
  const links = [];
  const remaining = new Set(sites.filter(({ id }) => id !== first.id));
  const guarded = sites.flatMap(site => [site.from, site.to].map(position => ({ position, direction: site.turns })));
  progress({ seed: first.id, connected: 1, total: sites.length });
  while (remaining.size) {
    const entrances = roads.flatMap((route, index) => steps.flatMap(side => {
      if (!route.terminals[side]) return [];
      const approach = openTerminal(route, side);
      return [{ type: 'extension', ...edge(approach, 1), side, connected: route, index, approach }];
    }));
    entrances.push(...candidateJunctions(roads, ground));
    const choices = [];
    for (const site of remaining) {
      for (const orientation of [site, reverseSite(site)]) {
        const options = terminals(orientation.to, orientation.turns);
        if (!options.length) continue;
        const qualified = entrances.map(gate => ({ gate, site, orientation, options, score: joinRank(gate, orientation, options.length) }))
          .sort((a, b) => a.score - b.score);
        choices.push(...qualified.slice(0, 9));
      }
    }
    choices.sort((a, b) => a.score - b.score);
    const fields = new Map();
    const rejected = { noTerminal: [], noLink: [], crossesTerminal: [] };
    let winner;
    for (const candidate of choices.slice(0, 110)) {
      const { gate, orientation, options } = candidate;
      const key = gate.index + ':' + (gate.type === 'extension' ? gate.side : 'junction');
      if (!fields.has(key)) {
        const reservations = roads.map((road, index) => gate.type === 'extension' && index === gate.index
          ? routeReservations(road, gate.side, gate.approach)
          : routeReservations(road));
        fields.set(key, new TileField(survey, [...base, ...reservations]));
      }
      const field = fields.get(key);
      const pair = [gate.position, orientation.id, orientation.from];
      const tail = options.find(({ reservations }) => !reservations.some(box => field.hit(...box)));
      if (!tail) {
        rejected.noTerminal.push(pair);
        continue;
      }
      const link = routeTerrain(field, gate.position, orientation.from, gate.heading, orientation.turns, { guarded });
      if (!link) {
        rejected.noLink.push(pair);
        continue;
      }
      if (reserveRoute(link.points).some(box => tail.reservations.some(terminal => overlap(box, terminal)))) {
        rejected.crossesTerminal.push(pair);
        continue;
      }
      winner = { ...candidate, link, tail };
      break;
    }
    if (!winner) {
      misses.push('Branches from ' + roads.flatMap(({ sites: linked }) => linked.map(({ id }) => id)).join(',') +
        ' could not reach ' + [...remaining].map(({ id }) => id).join(','));
      progress({ seed: first.id, failed: [...remaining].map(({ id }) => id), availableEntrances: entrances.length,
        rejected: Object.fromEntries(Object.entries(rejected).map(([reason, links]) => [reason, { count: links.length, examples: links.slice(0, 3) }])) });
      return null;
    }
    const { gate, site, orientation, link, tail } = winner;
    const from = gate.type === 'extension'
      ? gate.connected.sites.at(gate.side === 0 ? 0 : -1).id
      : 'junction ' + positionKey(gate.center);
    appendDistrict(roads, gate, orientation, link, tail);
    remaining.delete(site);
    links.push({ from, to: site.id, attachment: gate.type, ...link });
    progress({ seed: first.id, connected: sites.length - remaining.size, total: sites.length,
      from, site: site.id, mode: gate.type, linkLength: link.length, availableEntrances: entrances.length });
  }
  return { roads, links };
}

export function planBranches(survey, sites, obstacles, misses, progress = () => {}) {
  const base = [obstacles, ...sites.map(({ reservations }) => reservations)];
  const ground = new TileField(survey, base);
  const cached = new Map();
  const terminals = (position, heading) => {
    const key = positionKey(position) + ':' + heading;
    if (!cached.has(key)) cached.set(key, terminalOptions(ground, position, heading));
    return cached.get(key);
  };
  const travel = (site) => sites.reduce((sum, other) => sum + distance(site.midpoint, other.midpoint), 0);
  const ordered = sites.toSorted((a, b) => travel(a) - travel(b));
  const farthest = ordered.toReversed().slice(0, 5);
  const seedOrder = [...new Set([...farthest, ...ordered.slice(0, 4)])];
  for (const first of seedOrder) {
    const starts = terminals(first.from, opposite(first.turns));
    const ends = terminals(first.to, first.turns);
    if (!starts.length || !ends.length) continue;
    const graph = formGraph(survey, ground, base, sites, terminals, first, starts[0], ends[0], misses, progress);
    if (graph) return graph;
  }
  return null;
}

function wire(from, to) {
  const length = Math.hypot(from.x - to.x, from.y - to.y);
  if (length > 32) throw new Error('Junction wiring exceeds 32 tiles at ' + positionKey(from));
  return { from, to, distance: length };
}

export function buildBranchTracks(roads, avoidSignal) {
  const entities = [], power = [], powerLinks = [];
  for (const road of roads) {
    const { points, junctions, terminals } = road;
    const suppress = (point) => avoidSignal(point) || (road.entry && areClose(point, road.entry.branchStart, 37)) ||
      junctions.some(({ center }) => areClose(point, center, 65));
    const corridor = buildCorridor(points, { terminals: terminals.map(Boolean),
      mirrors: terminals.map(item => item?.mirror), noSignal: suppress });
    const cuts = junctions.map(({ center, direction, tee }) => {
      const left = moved(center, direction, -26);
      const right = moved(center, direction, 26);
      const blocked = ({ x, y }) => direction % 2 === 0
        ? y === center.y && x >= Math.min(left.x, right.x) && x <= Math.max(left.x, right.x)
        : x === center.x && y >= Math.min(left.y, right.y) && y <= Math.max(left.y, right.y);
      return { blocked, tee };
    });
    const keep = (point) => !cuts.some(({ blocked }) => blocked(point));
    entities.push(...corridor.entities.filter(({ name, position }) => name !== 'big-electric-pole' || keep(position)));
    const polled = corridor.power.filter(keep);
    power.push(...polled);
    powerLinks.push(...corridor.powerLinks.filter(({ from, to }) => keep(from) && keep(to)));
    for (const { blocked, tee } of cuts) {
      const start = corridor.power.findIndex(blocked);
      let after = start;
      while (after < corridor.power.length && blocked(corridor.power[after])) after++;
      const before = corridor.power[start - 1];
      const next = corridor.power[after];
      const first = distance(before, tee.power[0]) < distance(before, tee.power[1]) ? tee.power[0] : tee.power[1];
      const second = first === tee.power[0] ? tee.power[1] : tee.power[0];
      powerLinks.push(wire(before, first), wire(second, next), ...tee.powerLinks);
      power.push(...tee.power);
      entities.push(...tee.entities, ...tee.power.map(position => ({ name: 'big-electric-pole', position, direction: 0 })));
    }
    if (road.entry) powerLinks.push(wire(road.entry.power.at(-1), polled[0]));
  }
  return { entities, power, powerLinks, path: roads[0].points };
}
