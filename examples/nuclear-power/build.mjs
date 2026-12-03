import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeBlueprint, designBlueprint, encodeBlueprint } from '../../lib/index.mjs';
import { Builder, east, north, south, west } from '../robot-rail-start/industries/builder.mjs';

const fuel = 'uranium-fuel-cell';
const depleted = 'depleted-uranium-fuel-cell';
const basePower = 40;
const exchangerMW = 10;
const turbineMW = 5.82;
const fuelSeconds = 200;
const steamKJ = 0.2 * (500 - 15);
const steamPerWater = 10;
const vectors = { [north]: [0, -1], [east]: [1, 0], [south]: [0, 1], [west]: [-1, 0] };
const electricReach = { 'medium-electric-pole': 9, substation: 18, 'big-electric-pole': 30 };

function connect(builder, a, b) {
  const distance = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y);
  if (distance > Math.min(electricReach[a.name], electricReach[b.name])) {
    throw new Error(`Copper wire cannot reach from ${JSON.stringify(a.position)} to ${JSON.stringify(b.position)}`);
  }
  builder.wires.push([a.entity_number, 5, b.entity_number, 5]);
}

function buildGeneratorRow(builder, { x, y, along, direction, count, pole }) {
  const [ux, uy] = vectors[along];
  const [vx, vy] = vectors[direction];
  function set(name, s, t, length = 1, width = 1, attributes = {}) {
    return builder.add(name, x + ux * s + vx * t + 0.5, y + uy * s + vy * t + 0.5, attributes,
      ux ? length : width, uy ? length : width);
  }

  const turbines = Math.ceil(count * exchangerMW / turbineMW);
  const vacancies = 2 * count - turbines;
  const outlets = new Set(Array.from({ length: vacancies }, (_, index) => Math.floor((index + 0.5) * count / vacancies)));
  const substations = [];
  const turbineDirection = direction % 8;
  for (let s = 0; s < count * 3; s++) set('heat-pipe', s, 0);
  for (let index = 0; index < count; index++) {
    const s = 3 * index + 1;
    set('heat-exchanger', s, 1.5, 3, 2, { direction });
    set('steam-turbine', s, 6, 3, 5, { direction: turbineDirection });
    if (outlets.has(index)) {
      substations.push(set('substation', s - 0.5, 10.5, 2, 2));
    } else {
      set('steam-turbine', s, 11, 3, 5, { direction: turbineDirection });
    }
  }
  for (let i = 1; i < substations.length; i++) connect(builder, substations[i - 1], substations[i]);
  const closest = substations.reduce((best, current) => {
    const distance = ({ position }) => Math.hypot(position.x - pole.position.x, position.y - pole.position.y);
    return distance(current) < distance(best) ? current : best;
  });
  connect(builder, pole, closest);
  for (let s = 1; s <= 3 * count - 2; s++) set('pipe', s, 3);
}

function waterRate(heatExchangers) {
  return heatExchangers * exchangerMW * 1000 / steamKJ / steamPerWater;
}

function heatLine(builder, x, y, endX, endY) {
  builder.line(x, y, endX, endY, (tx, ty) => builder.tile('heat-pipe', tx, ty));
}

function buildFuelRoutes(builder, columns) {
  const lastX = columns * 5 - 1;
  builder.belts(-9, 3, -8, 3, east);
  builder.add('fast-splitter', -6.5, 4, { direction: east }, 1, 2);
  builder.belts(-6, 3, -6, -2, north, east);
  builder.belts(-6, 4, -6, 11, south, east);
  builder.belts(-8, -3, -8, 1, south);
  builder.tile('fast-underground-belt', -8, 2, { direction: south, type: 'input' });
  builder.tile('fast-underground-belt', -8, 4, { direction: south, type: 'output' });
  builder.belts(-8, 5, -8, 6, south);
  builder.belts(-8, 12, -8, 8, north);
  builder.belts(-8, 7, -9, 7, west);

  for (const side of [1, -1]) {
    const y = (row) => side === 1 ? row : 9 - row;
    const from = side === 1 ? north : south;
    const back = side === 1 ? south : north;
    builder.belts(-5, y(-2), 0, y(-2), east);
    builder.belts(-7, y(-3), 0, y(-3), west);
    for (let x = 0; x <= lastX; x += 5) {
      if (x > 0) {
        builder.belt(x, y(-2), east);
        builder.belt(x, y(-3), west);
      }
      builder.beltTunnelEast(x + 1, x + 3, y(-2));
      builder.tile('fast-underground-belt', x + 3, y(-3), { direction: west, type: 'input' });
      builder.tile('fast-underground-belt', x + 1, y(-3), { direction: west, type: 'output' });
      builder.belt(x + 4, y(-2), east);
      builder.belt(x + 4, y(-3), west);
      builder.tile('fast-inserter', x, y(-1), { direction: from, use_filters: true, filters: [{ index: 1, name: fuel }] });
      builder.tile('long-handed-inserter', x + 4, y(-1), { direction: back, use_filters: true, filters: [{ index: 1, name: depleted }] });
    }
  }
}

function buildCompactPlant(builder, columns, westPower) {
  const eastPower = builder.add('big-electric-pole', 17, 5, {}, 2, 2);
  connect(builder, westPower, eastPower);
  const water = [];
  for (const side of [1, -1]) {
    const y = (row) => side === 1 ? row : 9 - row;
    const outward = side === 1 ? north : south;
    for (let i = 0; i < columns; i++) {
      heatLine(builder, 5 * i + 2, y(-1), 5 * i + 2, y(-3));
    }
    heatLine(builder, 2, y(-4), columns === 2 ? 7 : 18, y(-4));
    const auxiliary = [westPower, ...[-3, 3, 8, 15].map((x) => builder.pole(x, y(-1))), eastPower];
    for (let i = 1; i < auxiliary.length; i++) connect(builder, auxiliary[i - 1], auxiliary[i]);

    // The base's two steam circuits share heat and water but can be served independently.
    const count = 12;
    buildGeneratorRow(builder, { x: 4, y: y(-5), along: outward, direction: west, count, pole: westPower });
    buildGeneratorRow(builder, { x: 5, y: y(-5), along: outward, direction: east, count, pole: eastPower });
    // The exchanger water ports face one another along each row.
    builder.pipes(3, y(-41), 6, y(-41));
    water.push({ position: { x: 4.5, y: y(-41) + 0.5 }, direction: (outward + 8) % 16, perSecond: waterRate(2 * count) });
  }
  if (columns === 3) {
    // The east strip fits beside the old plant; both banks send heat to its shared spine.
    const top = -43;
    const count = 32;
    buildGeneratorRow(builder, { x: 19, y: top, along: south, direction: east, count, pole: eastPower });
    for (const y of [0, 2, 7, 9]) heatLine(builder, 15, y, 18, y);
    const extensionPort = builder.pipe(20, top - 1);
    water.push({ position: extensionPort.position, direction: south, perSecond: waterRate(count) });
  }
  return water;
}

function buildEfficientPlant(builder, columns, westPower) {
  const spines = [-23, 5, 33, 61];
  const exchangersPerRow = 15;
  const firstX = spines[0];
  const lastX = spines.at(-1) + 1;
  const water = [];
  for (const side of [1, -1]) {
    const y = (row) => side === 1 ? row : 9 - row;
    const outward = side === 1 ? north : south;
    const anchors = spines.map((x) => builder.add('big-electric-pole', x + 1, side === 1 ? -6 : 16, {}, 2, 2));
    connect(builder, westPower, anchors[1]);
    for (let i = 1; i < anchors.length; i++) connect(builder, anchors[i - 1], anchors[i]);
    for (let row = -9; row <= -4; row++) {
      for (let x = firstX; x <= lastX; x++) {
        if (!builder.occupied.has(`${x},${y(row)}`)) builder.tile('heat-pipe', x, y(row));
      }
    }
    const poles = [westPower, builder.pole(-3, y(-1))];
    for (let i = 0; i < columns; i++) {
      heatLine(builder, 5 * i + 2, y(-1), 5 * i + 2, y(-3));
      poles.push(builder.pole(5 * i + 3, y(-1)));
    }
    for (let i = 1; i < poles.length; i++) connect(builder, poles[i - 1], poles[i]);
    for (const [index, x] of spines.entries()) {
      const start = { y: y(-10), along: outward, count: exchangersPerRow, pole: anchors[index] };
      buildGeneratorRow(builder, { ...start, x, direction: west });
      buildGeneratorRow(builder, { ...start, x: x + 1, direction: east });
      const portY = y(-10 - exchangersPerRow * 3);
      builder.pipes(x - 1, portY, x + 2, portY);
      water.push({ position: { x: x + 0.5, y: portY + 0.5 }, direction: (outward + 8) % 16,
        perSecond: waterRate(2 * exchangersPerRow) });
    }
  }
  return water;
}

function plant(columns) {
  const builder = new Builder();
  const reactors = [];
  for (let column = 0; column < columns; column++) {
    for (let row = 0; row < 2; row++) {
      const { position } = builder.add('nuclear-reactor', column * 5 + 2.5, row * 5 + 2.5, {}, 5, 5);
      const neighbors = 1 + Number(column > 0) + Number(column < columns - 1);
      reactors.push({ position, neighborCount: neighbors, nominalMW: basePower * (1 + neighbors) });
    }
  }
  buildFuelRoutes(builder, columns);
  const westPower = builder.add('big-electric-pole', -4, 5, {}, 2, 2);
  const water = columns === 8 ? buildEfficientPlant(builder, columns, westPower)
    : buildCompactPlant(builder, columns, westPower);
  const serviceX = columns === 8 ? -36 : -9;
  if (serviceX < -9) {
    builder.belts(serviceX, 3, -10, 3, east);
    builder.belts(-10, 7, serviceX, 7, west);
    const accessPole = builder.add('big-electric-pole', serviceX + 2, 5, {}, 2, 2);
    connect(builder, accessPole, westPower);
    const request = { request_filters: { sections: [{ index: 1,
      filters: [{ index: 1, name: fuel, quality: 'normal', comparator: '=', count: 50 }],
    }] } };
    builder.tile('requester-chest', serviceX + 1, 1, request);
    builder.tile('fast-inserter', serviceX + 1, 2, { direction: north });
    builder.tile('fast-inserter', serviceX + 1, 8, { direction: north,
      use_filters: true, filters: [{ index: 1, name: depleted }] });
    builder.tile('active-provider-chest', serviceX + 1, 9);
    builder.add('roboport', serviceX + 8, 11, {}, 4, 4);
    connect(builder, accessPole, builder.pole(serviceX + 5, 8));
  }
  const layout = builder.finish();
  const { minX, minY, maxX, maxY } = layout.bounds;
  const shift = (p) => ({ x: p.x - minX, y: p.y - minY });
  const width = maxX - minX;
  const height = maxY - minY;
  const ratedMW = reactors.reduce((sum, reactor) => sum + reactor.nominalMW, 0);
  const exchangers = layout.entities.filter(({ name }) => name === 'heat-exchanger').length;
  if (exchangers * exchangerMW !== ratedMW) throw new Error(`Exchanger capacity differs from ${ratedMW} MW of reactor heat.`);
  const turbines = layout.entities.filter(({ name }) => name === 'steam-turbine').length;
  if (turbines * turbineMW < ratedMW) throw new Error(`Too few turbines for ${ratedMW} MW.`);
  const ports = {
    fuel: { position: shift({ x: serviceX + 0.5, y: 3.5 }), direction: east, name: fuel },
    depleted: { position: shift({ x: serviceX + 0.5, y: 7.5 }), direction: west, name: depleted },
    power: { position: shift(columns === 8 ? { x: serviceX + 2, y: 5 } : westPower.position), name: westPower.name },
    water: water.map((port) => ({ ...port, position: shift(port.position) })),
    ...(columns === 8 && { logistics: {
      requester: shift({ x: serviceX + 1.5, y: 1.5 }),
      provider: shift({ x: serviceX + 1.5, y: 9.5 }),
      roboport: shift({ x: serviceX + 8, y: 11 }),
    } }),
  };
  return {
    entities: layout.entities.map((entity) => ({ ...entity, position: shift(entity.position) })), wires: layout.wires,
    reactors: reactors.map((reactor) => ({ ...reactor, position: shift(reactor.position) })), ports, ratedMW, width, height,
    pitch: { x: width + 10, y: height + 10 },
    steamPerSecond: ratedMW * 1000 / steamKJ, waterPerSecond: ratedMW * 1000 / steamKJ / steamPerWater,
    fuelPerMinute: reactors.length * 60 / fuelSeconds, energyPerCellGJ: ratedMW * fuelSeconds / reactors.length / 1000,
    exchangers, turbines,
  };
}

const destination = process.argv[2] ?? fileURLToPath(new URL('../../out/nuclear-power/', import.meta.url));
await mkdir(destination, { recursive: true });
const pages = [];
const icons = ['nuclear-reactor', 'steam-turbine', 'uranium-fuel-cell'].map((name, index) => ({ index: index + 1, signal: { name } }));
for (const columns of [2, 3, 8]) {
  const { entities, wires, ...layout } = plant(columns);
  const label = `邻接核电 · ${layout.ratedMW} MW`;
  const expansion = {
    2: '扩建可覆盖放 800 MW 页，把两个西侧带口对齐。',
    3: '可在 480 MW 单元原位置覆盖放置，西侧两个带口对齐，新增东侧取热机组。',
    8: '高燃料效率版独立放置：满载平均 30 GJ/棒。南北各四路取水，西侧进棒、收乏料和接电，也可用蓝箱供棒、紫箱送废棒。',
  }[columns];
  const description = [
    `${columns} 列双排贴边反应堆；西侧上口进铀燃料棒，下口出贫铀燃料棒。接水、接电，或手工装首棒启动。`,
    `水管口：${layout.ports.water.map(({ position: p, perSecond }) => `(${p.x},${p.y}) ${perSecond.toFixed(2)}/秒`).join(' · ')}。`,
    expansion,
  ].join('\n');
  const blueprint = designBlueprint({ label, description, entities, wires, icons }).blueprint;
  const file = `${layout.ratedMW}MW`;
  const manifest = { label, ...layout, entityCount: entities.length, sha256: createHash('sha256').update(blueprint).digest('hex') };
  await writeFile(join(destination, `${file}.txt`), `${blueprint}\n`);
  await writeFile(join(destination, `${file}.json`), `${JSON.stringify(manifest, null, 2)}\n`);
  pages.push(decodeBlueprint(blueprint));
  console.log(`${file}: ${layout.width}×${layout.height}, ${layout.exchangers} heat exchangers, ${layout.turbines} steam turbines`);
}
const book = { blueprint_book: { item: 'blueprint-book', label: '邻接核电 · 480、800、2400 MW', active_index: 0, icons,
  version: pages[0].blueprint.version, blueprints: pages.map((page, index) => ({ index, ...page })) } };
await writeFile(join(destination, 'nuclear-power-book.txt'), `${encodeBlueprint(book)}\n`);
