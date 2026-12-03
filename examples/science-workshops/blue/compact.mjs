import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';
import { createChemistry, createOilRefining } from '../../robot-rail-start/industries/chemistry.mjs';
import { createRouter } from '../../robot-rail-start/routing.mjs';

const belt = 'belt';
const pipe = 'pipe';
const boundsOfSection = { width: 122, height: 91 };
const pitchY = boundsOfSection.height + 3;
const sectionX = 35;
const repeats = 4;
const outputX = sectionX + boundsOfSection.width + 3;
const supply = [
  { name: 'iron-plate', column: 2, row: 5, rate: 1680 },
  { name: 'copper-plate', column: 7, row: 16, rate: 1800 },
  { name: 'steel-plate', column: 12, row: 28, rate: 240 },
  { name: 'coal', column: 17, row: 40, rate: 360 },
  { name: 'crude-oil', column: 22, row: 53, rate: 20000, medium: pipe },
  { name: 'water', column: 26, row: 68, rate: 1800, medium: pipe },
];
const port = (x, y, direction, medium = belt) => ({ position: { x: x + 0.5, y: y + 0.5 }, direction, medium });

function paired(builder, recipe, count, x, y) {
  const first = x + 7;
  const last = first + 4 * (Math.ceil(count / 2) - 1) + 2;
  const mixed = x + 5;
  builder.belts(mixed - 1, y + 7, last, y + 7, east);
  // Leave a tile between this feed's dead end and the opposing mixed-lane infeed.
  builder.belts(last + 2, y + 8, mixed + 2, y + 8, west);
  builder.belts(mixed, y + 4, mixed, y + 6, south);
  builder.belts(mixed, y + 11, mixed, y + 8, north);
  for (const [team, [base, inY, outY, pickup, take, row]] of [
    [3, 6, 2, south, south, 1],
    [10, 9, 13, north, north, 14],
  ].entries()) {
    const size = team === 0 ? Math.ceil(count / 2) : Math.floor(count / 2);
    for (let i = 0; i < size; i++) {
      const start = first + 4 * i;
      builder.add('assembling-machine-2', start + 1.5, y + base + 1.5, { recipe }, 3, 3);
      builder.tile('fast-inserter', start, y + inY, { direction: pickup });
      builder.tile('long-handed-inserter', start + 1, y + inY, { direction: pickup });
      builder.tile('fast-inserter', start, y + outY, { direction: take });
      builder.pole(start - 1, y + base + 1);
    }
    builder.belts(last, y + row, x + 2, y + row, west);
  }
  builder.belts(x + 1, y + 1, x + 1, y + 16, south);
  return {
    inputs: [port(mixed, y + 4, south), port(mixed, y + 11, north), port(last + 2, y + 8, west)],
    output: port(x + 1, y + 16, south),
  };
}

function single(builder, recipe, count, x, y, { near = 1, arms = 1, iron = false } = {}) {
  const start = x + 2;
  const stop = start + (count - 1) * 4 + 2;
  builder.belts(x, y, stop, y, east);
  if (iron) builder.belts(x, y + 7, stop, y + 7, east);
  const outputY = y + 6;
  builder.belts(start, outputY, stop + 1, outputY, east);
  for (let i = 0; i < count; i++) {
    const at = start + i * 4;
    builder.add('assembling-machine-2', at + 1.5, y + 3.5, { recipe }, 3, 3);
    for (let n = 0; n < near; n++) builder.tile('fast-inserter', at + n, y + 1, { direction: north });
    for (let n = 0; n < arms; n++) builder.tile('fast-inserter', at + n, y + 5, { direction: north });
    if (iron) for (const n of [1, 2]) builder.tile('long-handed-inserter', at + n, y + 5, { direction: south });
    builder.pole(at - 1, y + 3);
  }
  return { inputs: [port(x, y, east), ...(iron ? [port(x, y + 7, east)] : [])], output: port(stop + 1, outputY, east) };
}

function fork(builder, x, y) {
  builder.add('fast-splitter', x + 0.5, y + 1, { direction: east }, 1, 2);
  builder.belt(x - 1, y, east);
  builder.belt(x + 1, y, east);
  builder.belt(x + 1, y + 1, east);
  return { input: port(x - 1, y, east), outputs: [port(x + 1, y, east), port(x + 1, y + 1, east)] };
}

function tunePower(builder, entry) {
  const pending = new Set(builder.entities.filter(({ name }) => name === 'medium-electric-pole'));
  pending.delete(entry);
  const linked = [entry];
  const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  while (pending.size) {
    let nearest;
    for (const a of linked) for (const b of pending) {
      const span = distance(a.position, b.position);
      if (!nearest || span < nearest.span) nearest = { a, b, span };
    }
    const { a, b, span } = nearest;
    if (span <= 9) {
      builder.wire(a, b);
      pending.delete(b);
      linked.push(b);
      continue;
    }
    let relay;
    const { x: longitude, y: latitude } = a.position;
    for (let dx = -8; dx <= 8; dx++) for (let dy = -8; dy <= 8; dy++) {
      const x = Math.floor(longitude) + dx;
      const y = Math.floor(latitude) + dy;
      if (x < 0 || y < 0 || x >= boundsOfSection.width || y >= boundsOfSection.height ||
          Math.hypot(dx, dy) > 9 || builder.occupied.has(`${x},${y}`)) continue;
      const remaining = distance({ x: x + 0.5, y: y + 0.5 }, b.position);
      if (remaining < (relay?.remaining ?? span)) relay = { x, y, remaining };
    }
    if (!relay) throw new Error('No space between power networks');
    const p = builder.pole(relay.x, relay.y);
    builder.wire(a, p);
    linked.push(p);
  }
}

function section() {
  const builder = new Builder();
  const power = builder.pole(1, 1);
  const red = paired(builder, 'advanced-circuit', 14, 15, 4);
  const engine = paired(builder, 'engine-unit', 15, 15, 26);
  const blue = paired(builder, 'chemical-science-pack', 18, 15, 51);
  const refinery = builder.append(createOilRefining({ refineries: 5, advanced: false }), 65, 2);
  const plastic = builder.append(createChemistry('plastic-bar', { machines: 2 }), 64, 26);
  const sulfur = builder.append(createChemistry('sulfur', { machines: 1 }), 94, 26);
  const greenCable = single(builder, 'copper-cable', 4, 56, 48, { near: 2, arms: 2 });
  const green = single(builder, 'electronic-circuit', 3, 77, 48, { near: 3, iron: true });
  const redCable = single(builder, 'copper-cable', 3, 96, 48, { near: 2, arms: 2 });
  const gear = single(builder, 'iron-gear-wheel', 2, 58, 65, { near: 2, arms: 2 });
  const tubes = single(builder, 'pipe', 2, 76, 65, { near: 2, arms: 2 });
  const iron = fork(builder, 5, 5);
  const ironAgain = fork(builder, 9, 9);
  const copper = fork(builder, 5, 16);
  for (const { row, medium } of supply) {
    if (medium === pipe) builder.pipe(0, row);
    else builder.belt(0, row, east);
  }
  const output = port(boundsOfSection.width - 1, 80, east);
  builder.belt(boundsOfSection.width - 1, 80, east);
  const input = (name) => {
    const { row, medium } = supply.find((entry) => entry.name === name);
    return port(0, row, east, medium);
  };
  const locate = (component, name) => {
    const result = component.ports.find(({ item, fluid }) => name === (item ?? fluid));
    if (!result) throw new Error('Missing ' + name);
    return result;
  };
  // The gas manifold joins the same petroleum gas from the refinery to both chemical recipes.
  builder.pipes(114, 20, 116, 20);
  builder.pipes(116, 21, 116, 23);
  const links = [
    ['iron inlet', input('iron-plate'), iron.input],
    ['copper inlet', input('copper-plate'), copper.input],
    ['secondary iron', iron.outputs[1], ironAgain.input],
    ['cable for green', greenCable.output, green.inputs[0]],
    ['green for red', green.output, red.inputs[1]],
    ['red for blue', red.output, blue.inputs[0]],
    ['engine for blue', engine.output, blue.inputs[2]],
    ['sulfur for blue', locate(sulfur, 'sulfur'), blue.inputs[1]],
    ['wire for red', redCable.output, red.inputs[0]],
    ['plastic for red', locate(plastic, 'plastic-bar'), red.inputs[2]],
    ['steel for engine', input('steel-plate'), engine.inputs[1]],
    ['gear for engine', gear.output, engine.inputs[0]],
    ['tubes for engine', tubes.output, engine.inputs[2]],
    ['iron for green', iron.outputs[0], green.inputs[1]],
    ['iron for gear', ironAgain.outputs[0], gear.inputs[0]],
    ['iron for tubes', ironAgain.outputs[1], tubes.inputs[0]],
    ['copper for green wire', copper.outputs[0], greenCable.inputs[0]],
    ['copper for red wire', copper.outputs[1], redCable.inputs[0]],
    ['coal for plastic', input('coal'), locate(plastic, 'coal')],
    ['blue outlet', blue.output, output],
    ['crude oil', input('crude-oil'), locate(refinery, 'crude-oil')],
    ['gas to manifold', locate(refinery, 'petroleum-gas'), port(116, 23, north, pipe)],
    ['gas to plastic', port(114, 20, west, pipe), locate(plastic, 'petroleum-gas')],
    ['gas to sulfur', port(116, 20, north, pipe), locate(sulfur, 'petroleum-gas')],
    ['water for sulfur', input('water'), locate(sulfur, 'water')],
  ];
  const router = createRouter(builder.entities, {
    isolateBelts: true,
    isAvailable: ({ x, y }) => x > 0 && x < boundsOfSection.width - 1 && y >= 0 && y < boundsOfSection.height,
  });
  router.protectEndpoints(links.map(([, source, destination]) => ({ source, destination })));
  for (const [name, source, destination] of links) {
    router.route({ ...source, item: name }, destination);
  }
  for (const { name, position, ...attributes } of router.entities) {
    const [width, height] = name === 'pump' ? (attributes.direction % 8 === 4 ? [2, 1] : [1, 2]) : [1, 1];
    builder.add(name, position.x, position.y, attributes, width, height);
  }
  tunePower(builder, power);
  builder.power(power);
  return builder.finish({ productPerMinute: 60 });
}

function beltTap(builder, column, branchRow, target) {
  builder.add('fast-splitter', column + 1, branchRow - 0.5, { direction: south }, 2, 1);
  const crossings = supply.map(({ column: x }) => x).filter((x) => x > column);
  const right = 31;
  for (let x = column + 1; x <= right; x++) {
    if (crossings.includes(x + 1)) {
      builder.beltTunnelEast(x, x + 2, branchRow);
      x += 2;
    } else {
      builder.belt(x, branchRow, x === right ? north : east);
    }
  }
  builder.belt(right, branchRow - 1, north);
  for (let x = right - 1; x <= right + 1; x++) {
    builder.tile('transport-belt', x, branchRow - 2, { direction: east });
  }
  builder.belts(right + 2, branchRow - 2, right + 2, branchRow, south, east);
  builder.belts(right + 3, branchRow, target, branchRow, east);
}

function workshop() {
  const template = section();
  const builder = new Builder();
  const poles = [];
  for (let i = 0; i < repeats; i++) {
    const top = 4 + pitchY * i;
    const block = builder.append(template, sectionX, top);
    const a = builder.entities[block.ports[0].entityNumber - 1];
    const relay = builder.pole(28, top + 1);
    builder.wire(relay, a);
    poles.push(relay);

    for (const { column, row, medium } of supply) {
      const y = top + row;
      if (medium !== pipe) {
        beltTap(builder, column, y, sectionX - 1);
      } else if (column === 22) {
        builder.pipes(23, y, 24, y);
        builder.tile('pipe-to-ground', 25, y, { direction: west });
        builder.tile('pipe-to-ground', 27, y, { direction: east });
        builder.pipes(28, y, sectionX - 1, y);
      } else {
        builder.pipes(27, y, sectionX - 1, y);
      }
    }
    builder.belts(sectionX + boundsOfSection.width, top + 80, outputX - 1, top + 80, east);
  }
  const lastTop = 4 + pitchY * (repeats - 1);
  for (const { column, row, medium, name, rate } of supply) {
    for (let y = 0; y < lastTop + row + (medium === pipe ? 1 : -1); y++) {
      if (medium === pipe) {
        const gap = 4 + pitchY * 2 - 4;
        if (y === gap) builder.add('pump', column + 0.5, y + 1, { direction: south }, 1, 2);
        else if (y !== gap + 1) builder.pipe(column, y);
      } else if (!builder.occupied.has(`${column},${y}`)) builder.belt(column, y, south);
    }
    builder.port('input', medium ?? belt, name, column, 0, south, rate);
  }
  const exit = lastTop + 84;
  builder.belts(outputX, 83, outputX, exit, south);
  builder.port('output', belt, 'chemical-science-pack', outputX, exit, south, 240);
  const start = builder.pole(28, 0);
  builder.power(start);
  poles.unshift(start);
  const crossing = 4 + pitchY * 2 - 4;
  const pumpPole = builder.pole(24, crossing);
  const pumpRelay = builder.pole(28, crossing);
  builder.wire(pumpPole, pumpRelay);
  poles.push(pumpRelay);
  poles.sort((a, b) => a.position.y - b.position.y);
  for (let i = 1; i < poles.length; i++) {
    let previous = poles[i - 1];
    const target = poles[i];
    while (target.position.y - previous.position.y > 9) {
      const from = Math.floor(previous.position.y);
      let y = from + 8;
      while (y > from && builder.occupied.has(`28,${y}`)) y--;
      if (y === from) throw new Error('No room for main power line');
      const next = builder.pole(28, y);
      builder.wire(previous, next);
      previous = next;
    }
    builder.wire(previous, target);
  }
  return builder.finish({ productPerMinute: 240, feedItemsPerMinute: 1800 });
}

const root = process.argv[2] ?? fileURLToPath(new URL('../../../out/science-workshops-compact/blue/', import.meta.url));
await mkdir(root, { recursive: true });
const { entities, wires, ports, bounds, ratings } = workshop();
const pitch = { x: bounds.maxX + 5, y: bounds.maxY + 5 };
const file = 'blue-science.txt';
const label = '蓝瓶专精工场 · 紧凑版';
const design = designBlueprint({
  label,
  description: '北侧接铁板、铜板、钢材、煤、原油和水，南侧出蓝瓶。原油单独进入基础炼油，水只去硫磺。',
  icons: [{ index: 1, signal: { name: 'chemical-science-pack' } }],
  metadata: { 'snap-to-grid': pitch, 'absolute-snapping': false },
  blocks: [{ id: 'blue', source: { blueprint: { entities, wires } } }],
});
const bytes = design.blueprint + '\n';
const entry = { name: 'blue-science', label, file, sha256: createHash('sha256').update(bytes).digest('hex'),
  entities: entities.length, bounds, pitch, ratings, ports, extendBeltPorts: true };
await writeFile(join(root, file), bytes);
const copies = [
  { ...entry, name: 'blue-science-east-copy', anchor: { x: pitch.x, y: 0 } },
  { ...entry, name: 'blue-science-south-copy', anchor: { x: 0, y: pitch.y } },
];
await writeFile(join(root, 'interfaces.json'), JSON.stringify({ entries: [entry, ...copies] }, null, 2) + '\n');
console.log(label, bounds, entities.length, 'entities');
