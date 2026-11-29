import { platforms as standardPlatforms } from './rails.mjs';

const east = 4;
const stationTracks = [0, 16, 32];
const bypassY = -20;
const westForkX = -91;
const eastMergeX = 113;
const queueEntranceX = -45.5;
const berthEntranceX = -5.5;
const berthExitX = 68.5;

const railPorts = Object.freeze({
  entry: Object.freeze({ x: -125, y: bypassY, direction: east, side: 'west' }),
  exit: Object.freeze({ x: 147, y: bypassY, direction: east, side: 'east' }),
});

const westFan = [6, 6, 0, 0, 8, 14, 14];
const eastFan = [12, 12, 2, 2, 10, 4, 4];

export function buildCompactRails(stationNames = standardPlatforms) {
  if (!Array.isArray(stationNames) || stationNames.length !== stationTracks.length) {
    throw new Error('The compact track deck requires exactly three station definitions.');
  }
  const entities = [];
  const stations = [];
  const shapes = new Set();

  function place(name, x, y, direction, settings = {}) {
    const key = JSON.stringify([name, x, y, direction]);
    if (shapes.has(key)) return;
    shapes.add(key);
    entities.push({ name, position: { x, y }, direction, ...settings });
    return entities.length;
  }

  function straight(fromX, toX, trackY) {
    for (let x = fromX; x <= toX; x += 2) place('straight-rail', x, trackY, east);
  }

  function branch(anchorX, sign, trackY, directions) {
    // Every platform uses the same steep trunk. Successive stations share
    // more half-diagonal rails and peel off before the next lower branch.
    const additionalSteps = (trackY - bypassY - 20) / 4;
    const run = additionalSteps * 2;
    const rise = additionalSteps * 4;
    const at = (name, x, y, dir) => place(name, anchorX + sign * x, bypassY + y, dir);
    at('curved-rail-a', 3, 0, directions[0]);
    at('curved-rail-b', 8, 2, directions[1]);
    at('curved-rail-b', 12, 6, directions[2]);
    for (let step = 0; step <= additionalSteps; step += 1) {
      at('half-diagonal-rail', 14 + 2 * step, 10 + 4 * step, directions[3]);
    }
    at('curved-rail-b', 16 + run, 14 + rise, directions[4]);
    at('curved-rail-b', 20 + run, 18 + rise, directions[5]);
    at('curved-rail-a', 25 + run, 20 + rise, directions[6]);
    return anchorX + sign * (28 + run);
  }

  straight(railPorts.entry.x, railPorts.exit.x, bypassY);
  place('rail-chain-signal', westForkX + 0.5, bypassY + 1.5, 12);
  place('rail-signal', eastMergeX - 0.5, bypassY + 1.5, 12);

  for (const [index, trackY] of stationTracks.entries()) {
    const template = standardPlatforms[index];
    const { id, label, material } = stationNames[index];
    const platform = {
      ...template,
      id,
      label,
      material,
      trackY,
      station: { x: template.station.x, y: trackY + 2 },
      inserterY: trackY + 1.5,
      inventoryY: trackY + 2.5,
      waiting: {
        entrySignal: { x: queueEntranceX, y: trackY + 1.5 },
        exitSignal: { x: berthEntranceX, y: trackY + 1.5 },
        clearLength: berthEntranceX - queueEntranceX,
      },
      berthLength: berthExitX - berthEntranceX,
    };
    const start = branch(westForkX, 1, trackY, westFan);
    const finish = branch(eastMergeX, -1, trackY, eastFan);
    straight(start, finish, trackY);
    place('rail-signal', queueEntranceX, platform.inserterY, 12);
    place('rail-signal', berthEntranceX, platform.inserterY, 12);
    place('rail-chain-signal', berthExitX, platform.inserterY, 12);
    const entityIndex = place('train-stop', platform.station.x, platform.station.y, east, {
      station: label,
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
