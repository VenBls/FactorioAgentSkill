const north = 0, east = 4, south = 8, west = 12;
const trainWagons = [12, 19, 26, 33];
const cargoOffsets = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5];
const productionOffset = { x: 60, y: 48 };

export function buildLogistics(stations, { beltRows, firstCargoFeedsNorth = false }) {
  const entities = [];
  const wires = [];
  const ports = [];
  const occupied = new Map();
  const key = (x, y) => `${x},${y}`;

  function add(name, x, y, settings = {}) {
    const at = name === 'fast-splitter' ? [[x, y - 0.5], [x, y + 0.5]] : [[x, y]];
    const id = entities.length + 1;
    const entry = { entity_number: id, name, position: { x, y }, ...settings };
    for (const [xx, yy] of at) {
      const tile = key(xx, yy);
      if (occupied.has(tile)) throw Error(`${name} overlaps ${occupied.get(tile)} at ${tile}`);
      occupied.set(tile, name);
    }
    entities.push(entry);
    return entry;
  }
  function wire(a, b) {
    const dx = a.position.x - b.position.x;
    const dy = a.position.y - b.position.y;
    if (Math.hypot(dx, dy) > 9) throw Error(`Power poles out of range: ${dx},${dy}`);
    wires.push([a.entity_number, 5, b.entity_number, 5]);
  }
  const pole = (x, y) => add('medium-electric-pole', x, y);
  function network(points) {
    return points.reduce((prev, point) => {
      const current = Array.isArray(point) ? pole(...point) : point;
      if (prev) wire(prev, current);
      return current;
    }, null);
  }
  const belt = (x, y, direction) => add('fast-transport-belt', x, y, { direction });
  const splitter = (x, y) => add('fast-splitter', x, y, { direction: west });
  const underground = (x, y, direction, type) => add('fast-underground-belt', x, y, { direction, type });
  function horizontal(y, x1, x2, direction) {
    for (let x = x1; x <= x2; x++) belt(x, y, direction);
  }
  function vertical(x, y1, y2, direction) {
    for (let y = y1; y <= y2; y++) belt(x, y, direction);
  }

  const initialFeed = stations.flatMap(({ trackY }) => [[45.5, trackY + 2.5], [45.5, trackY + 10.5]]);
  initialFeed.push([45.5, 50.5], [53.5, 50.5], [57.5, 54.5], [59.5, 58.5]);
  const feedPoles = initialFeed.map(([x,y]) => pole(x,y));
  network(feedPoles);

  for (const [index, station] of stations.entries()) {
    const { trackY: railY, label, material } = station;
    const load = station.use === 'load';
    const direction = load ? south : north;
    for (const center of trainWagons) {
      for (const offset of cargoOffsets) {
        const x = center + offset;
        add('fast-inserter', x, railY + 1.5, { direction });
        add('iron-chest', x, railY + 2.5);
        add('fast-inserter', x, railY + 3.5, { direction });
      }
    }
    network([8.5,15.5,22.5,29.5,36.5].map((x) => [x,railY+2.5]).concat(feedPoles[index*2]));
    ports.push({
      name: label, role: load ? 'output' : 'input', trackY: railY,
      item: material, wagonCenters: trainWagons, chestRowY: railY + 2.5,
      container: 'iron-chest', slotsPerChest: 32, chestsPerWagon: cargoOffsets.length,
    });
  }

  function unload(trackY, outletX) {
    const armOutput = trackY + 4.5, join = trackY + 9.5;
    horizontal(armOutput, 9.5, 21.5, east);
    vertical(22.5, armOutput, join - 1, south);
    horizontal(join, 22.5, outletX - 1, east);
    horizontal(armOutput, 23.5, outletX + 2, east);
    vertical(outletX + 3, armOutput, join - 1, south);
    horizontal(join, outletX + 1, outletX + 3, west);
    belt(outletX, join, south);
  }

  function crossRails(x, startY, crossings, last) {
    let cursor = startY;
    for (const center of crossings) {
      vertical(x, cursor, center - 3.5, south);
      underground(x, center - 2.5, south, 'input');
      underground(x, center + 2.5, south, 'output');
      cursor = center + 3.5;
    }
    vertical(x, cursor, last, south);
  }

  const [firstY, secondY, loadingY] = stations.map(({ trackY }) => trackY);
  const [upperInput, lowerInput, output] = beltRows.map((y) => y + productionOffset.y);
  const lastBeltX = productionOffset.x - 0.5;
  const firstX = 58.5, secondX = 47.5;
  unload(firstY, firstX);
  unload(secondY, secondX);
  crossRails(firstX, firstY + 10.5, [secondY, loadingY], (firstCargoFeedsNorth ? upperInput : lowerInput) - 1);
  crossRails(secondX, secondY + 10.5, [loadingY], (firstCargoFeedsNorth ? lowerInput : upperInput) - 1);
  if (firstCargoFeedsNorth) {
    horizontal(upperInput, firstX, lastBeltX, east);
    horizontal(lowerInput, secondX, lastBeltX, east);
  } else {
    horizontal(lowerInput, firstX, lastBeltX, east);
    horizontal(upperInput, secondX, firstX - 2, east);
    underground(firstX - 1, upperInput, east, 'input');
    underground(firstX + 1, upperInput, east, 'output');
  }

  const returnX = 46.5;
  const transferY = loadingY + 17.5;
  horizontal(output, returnX + 1, lastBeltX, west);
  vertical(returnX, transferY + 1, output, north);
  horizontal(transferY, 43.5, returnX, west);
  splitter(42.5, transferY - 0.5);
  belt(41.5, transferY - 1, west);
  belt(41.5, transferY, west);
  splitter(40.5, transferY - 1.5);
  splitter(40.5, transferY + 0.5);
  for (const [index, center] of trainWagons.entries()) {
    const x = center + 3.5, y = transferY + 1 - index;
    horizontal(y, x + 1, 39.5, west);
    vertical(x, loadingY + 5.5, y, north);
    horizontal(loadingY + 4.5, center - 2.5, x, west);
  }

  return {
    entities, wires, platforms: ports, productionOffset,
    productionFeedPole: feedPoles.at(-1),
    powerPort: feedPoles.at(0).position,
  };
}
