
const east = 4;
const mainY = -44;
const westFan = -111;
const eastFan = 135;
const waitingSignalX = -45.5;
const incomingSignalX = -5.5;
const outgoingSignalX = 70.5;
const stationX = 43;
const locomotiveCenterX = stationX - 3;
const wagonCenterX = Object.freeze(Array.from({ length: 4 }, (_, index) => locomotiveCenterX - 7 * (index + 1)));

export const railPorts = Object.freeze({
  entry: Object.freeze({ x: -151, y: mainY, direction: east, side: 'west' }),
  exit: Object.freeze({ x: 175, y: mainY, direction: east, side: 'east' }),
});

const berthSpecs = [
  { id: 'iron-in', label: '铁板入料', trackY: 0, use: 'unload', material: 'iron-plate' },
  { id: 'copper-in', label: '铜板入料', trackY: 24, use: 'unload', material: 'copper-plate' },
  { id: 'green-out', label: '绿板出料', trackY: 48, use: 'load', material: 'electronic-circuit' },
];

export const platforms = Object.freeze(berthSpecs.map((spec) => Object.freeze({
  ...spec,
  direction: east,
  station: Object.freeze({ x: stationX, y: spec.trackY + 2 }),
  locomotiveCenterX,
  wagonCenterX,
  inserterY: spec.trackY + 1.5,
  inventoryY: spec.trackY + 2.5,
  trainsLimit: 2,
  waiting: Object.freeze({
    entrySignal: Object.freeze({ x: waitingSignalX, y: spec.trackY + 1.5 }),
    exitSignal: Object.freeze({ x: incomingSignalX, y: spec.trackY + 1.5 }),
    clearLength: incomingSignalX - waitingSignalX,
  }),
  berthLength: outgoingSignalX - incomingSignalX,
})));

const westShape = Object.freeze({ enterA: 6, enterB: 6, steepIn: 0, diagonal: 0, steepOut: 8, exitB: 14, exitA: 14 });
const eastShape = Object.freeze({ enterA: 12, enterB: 12, steepIn: 2, diagonal: 2, steepOut: 10, exitB: 4, exitA: 4 });

export function buildRails(stationNames = platforms) {
  const entities = [];
  const existing = new Set();
  const stations = [];

  function add(name, x, y, direction, extras = {}) {
    const key = JSON.stringify([name, x, y, direction]);
    if (existing.has(key)) return;
    existing.add(key);
    const index = entities.length + 1;
    entities.push({ name, position: { x, y }, direction, ...extras });
    return index;
  }

  function addStraight(fromX, throughX, y) {
    for (let x = fromX; x <= throughX; x += 2) add('straight-rail', x, y, east);
  }

  // A single steep trunk serves the three progressively lower lanes on each side.
  // Higher rows peel off ahead of the lower rows. The west and east fans mirror
  // one another, so branches never cross before reaching their straight berths.
  function addBranch(fanX, sign, laneY, shape) {
    const halfSteps = 1 + (laneY - mainY - 20) / 4;
    const rise = (halfSteps - 1) * 4;
    const run = (halfSteps - 1) * 2;
    const at = (prototype, dx, dy, dir) => add(prototype, fanX + sign * dx, mainY + dy, dir);

    at('curved-rail-a', 3, 0, shape.enterA);
    at('curved-rail-b', 8, 2, shape.enterB);
    at('curved-rail-b', 12, 6, shape.steepIn);
    for (let step = 0; step < halfSteps; step += 1) {
      at('half-diagonal-rail', 14 + step * 2, 10 + step * 4, shape.diagonal);
    }
    at('curved-rail-b', 16 + run, 14 + rise, shape.steepOut);
    at('curved-rail-b', 20 + run, 18 + rise, shape.exitB);
    at('curved-rail-a', 25 + run, 20 + rise, shape.exitA);
    return fanX + sign * (28 + run);
  }

  addStraight(railPorts.entry.x, railPorts.exit.x, mainY);
  add('rail-chain-signal', westFan + 0.5, mainY + 1.5, 12);
  add('rail-signal', eastFan - 0.5, mainY + 1.5, 12);

  for (const [index, template] of platforms.entries()) {
    const { id, label, material } = stationNames[index];
    const platform = { ...template, id, label, material };
    const start = addBranch(westFan, 1, platform.trackY, westShape);
    const finish = addBranch(eastFan, -1, platform.trackY, eastShape);
    addStraight(start, finish, platform.trackY);
    add('rail-signal', waitingSignalX, platform.trackY + 1.5, 12);
    add('rail-signal', incomingSignalX, platform.trackY + 1.5, 12);
    add('rail-chain-signal', outgoingSignalX, platform.trackY + 1.5, 12);
    const entityIndex = add('train-stop', platform.station.x, platform.station.y, east, {
      station: platform.label,
      manual_trains_limit: platform.trainsLimit,
    });
    stations.push({ ...platform, entityIndex });
  }

  return {
    entities,
    railPorts,
    stations,
    queueLengths: stations.map(({ waiting }) => waiting.clearLength),
  };
}
