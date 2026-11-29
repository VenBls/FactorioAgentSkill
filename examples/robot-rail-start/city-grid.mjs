import { createRoundabout } from './roundabout.mjs';

const tracks = new Set(['straight-rail', 'curved-rail-a', 'curved-rail-b', 'half-diagonal-rail']);
const head = [
  { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 },
];
const rotateRight = ({ x, y }) => ({ x: -y, y: x });
const add = (position, facing, distance) => ({ x: position.x + facing.x * distance, y: position.y + facing.y * distance });
const dot = (a, b) => a.x * b.x + a.y * b.y;

export function createCityRoads() {
  const x = [-1201, 1, 1581];
  const y = [-781, 1, 821];
  const grid = y.map((yy) => x.map((xx) => createRoundabout({ x: xx, y: yy })));
  const lanes = [];
  function connect(id, one, side1, two, side2) {
    function direction(from, to, firstSide, secondSide) {
      const outlets = from.ports[firstSide].outgoing;
      const inlets = to.ports[secondSide].incoming;
      if (outlets.length !== 2 || inlets.length !== 2) throw new Error('Four-track streets require two lanes each way');
      const travel = outlets[0].direction;
      const longitudinal = head[travel / 4];
      const lateral = rotateRight(longitudinal);
      for (const end of outlets) {
        const start = inlets.find(({ position }) => dot(position, lateral) === dot(end.position, lateral));
        if (!start || start.direction !== travel) throw new Error('Street ports do not line up on ' + id);
        const length = dot(start.position, longitudinal) - dot(end.position, longitudinal);
        if (length < 80 || length % 2) throw new Error('Invalid street length on ' + id);
        const distanceFromMedian = dot(end.position, lateral) - dot(from.origin, lateral);
        lanes.push({ id, travel, longitudinal, lateral, start: end.position, end: start.position, length,
          outer: distanceFromMedian === 18, distanceFromMedian });
      }
    }
    direction(one, two, side1, side2);
    direction(two, one, side2, side1);
  }
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 2; column++) connect(`h${row}-${column}`, grid[row][column], 'east', grid[row][column + 1], 'west');
  }
  for (let column = 0; column < 3; column++) {
    for (let row = 0; row < 2; row++) connect(`v${column}-${row}`, grid[row][column], 'south', grid[row + 1][column], 'north');
  }
  return { grid, lanes, bounds: { left: x[0] - 68, right: x.at(-1) + 68, top: y[0] - 68, bottom: y.at(-1) + 68 } };
}

export function locateLane(city, id, travel) {
  const lane = city.lanes.find((entry) => entry.id === id && entry.travel === travel && entry.outer);
  if (!lane) throw new Error('Missing outer lane for ' + id + '/' + travel);
  return lane;
}

export function railAt(lane, distance) {
  if (distance < 0 || distance > lane.length || distance % 2) throw new Error('Station access must land on a street rail center');
  return add(lane.start, lane.longitudinal, distance);
}

export function assembleCityRail(city, attached) {
  const entities = [];
  const marks = new Set();
  const intervals = new Map();
  function place(entity) {
    const { name, direction, position: { x, y } } = entity;
    const key = `${name}/${x}/${y}/${direction}`;
    if (marks.has(key)) {
      if (!tracks.has(name)) throw new Error('Multiple junction controls at ' + key);
      return;
    }
    marks.add(key);
    entities.push(entity);
  }
  for (const row of city.grid) for (const junction of row) for (const entity of junction.entities) place(entity);
  for (const { lane, from, to } of attached) {
    if (!intervals.has(lane)) intervals.set(lane, []);
    intervals.get(lane).push([from - 8, to + 8]);
  }
  for (const lane of city.lanes) {
    for (let distance = 0; distance <= lane.length; distance += 2) {
      place({ name: 'straight-rail', position: railAt(lane, distance), direction: lane.travel % 8 });
    }
    const excluded = intervals.get(lane) ?? [];
    for (let distance = 36; distance < lane.length - 35; distance += 48) {
      if (excluded.some(([lo, hi]) => distance >= lo && distance <= hi)) continue;
      const nose = add(lane.start, lane.longitudinal, distance + 0.5);
      place({ name: 'rail-signal', position: add(nose, lane.lateral, 1.5), direction: (lane.travel + 8) % 16 });
    }
  }
  for (const piece of attached) for (const entity of piece.entities) place(entity);
  return { entities };
}
