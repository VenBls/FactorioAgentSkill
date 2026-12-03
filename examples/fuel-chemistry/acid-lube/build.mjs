import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../../lib/index.mjs';
import { Builder, east, north, south, west } from '../../robot-rail-start/industries/builder.mjs';
import { createChemistry } from '../../robot-rail-start/industries/chemistry.mjs';

const acid = 'sulfuric-acid';
const lube = 'lubricant';
const crude = 'crude-oil';
const water = 'water';
const fuel = 'solid-fuel';

function chemical(builder, x, y, recipe, direction = north) {
  return builder.add('chemical-plant', x + 0.5, y + 0.5, { recipe, direction }, 3, 3);
}

function wire(builder, poles) {
  for (let i = 1; i < poles.length; i++) builder.wire(poles[i - 1], poles[i]);
}

function pipeAcross(builder, x1, x2, y) {
  builder.tile('pipe-to-ground', x1, y, { direction: west });
  builder.tile('pipe-to-ground', x2, y, { direction: east });
}

function fastArm(builder, x, y, direction) {
  builder.tile('fast-inserter', x, y, { direction });
}

function feedPort(builder, medium, item, x, y, direction, nominal, offered) {
  builder.port('input', medium, item, x, y, direction, nominal);
  builder.ports.at(-1).supplyPerMinute = offered;
}

function acidRefinery(builder) {
  const crudeHeaders = [1, 14, 27, 40];
  const gasHeaders = [7, 20, 33];
  const gasColumn = 50;
  builder.pipes(0, 0, 0, 40);
  for (const y of crudeHeaders) builder.pipes(1, y, y === 40 ? 41 : 46, y);
  for (const y of gasHeaders) builder.pipes(3, y, gasColumn - 1, y);
  builder.pipes(gasColumn, gasHeaders[0], gasColumn, 60);
  const first = 5;
  const refineries = [
    [4, south, 9], [11, north, 9],
    [17, south, 9], [24, north, 9],
    [30, south, 8], [37, north, 8],
  ];
  for (const [y, direction, count] of refineries) {
    for (let index = 0; index < count; index++) {
      const x = first + 5 * index;
      builder.add('oil-refinery', x + 0.5, y + 0.5, { recipe: 'basic-oil-processing', direction }, 5, 5);
      if (direction === north) builder.pipe(x + 2, y - 3);
    }
  }

  // The second gas-mouth row has space for poles between the pipe stubs.
  const powerRows = [8, 21, 34].map((y, i) => {
    const power = builder.pole(1, y);
    const centers = Array.from({ length: i === 2 ? 8 : 9 }, (_, column) => first + 5 * column);
    wire(builder, [power, ...centers.map((x) => builder.pole(x, y))]);
    return power;
  });
  wire(builder, [
    powerRows[0], builder.pole(1, 15), powerRows[1],
    builder.pole(1, 28), powerRows[2], builder.pole(1, 41), builder.pole(4, 45),
  ]);
  builder.power(powerRows[0]);
  return builder.entities.at(-1);
}

function addSulfurAndAcid(builder, power) {
  const centers = Array.from({ length: 8 }, (_, index) => 8 + 4 * index);
  const last = centers.at(-1);
  const gasColumn = 50;
  builder.pipes(0, 44, 0, 64);
  builder.pipes(1, 44, last - 1, 44);
  builder.pipe(1, 62);
  pipeAcross(builder, 2, 5, 62);
  builder.pipes(6, 62, last + 1, 62);
  builder.pipes(centers[0] + 1, 46, gasColumn - 1, 46);
  builder.pipes(centers[0] - 1, 60, gasColumn - 1, 60);

  const upper = builder.pole(6, 50);
  const lower = builder.pole(6, 56);
  const topPoles = [upper];
  const bottomPoles = [lower];
  wire(builder, [power, upper, lower]);
  for (const x of centers) {
    chemical(builder, x, 50, 'sulfur');
    builder.pipeTunnel(x - 1, 45, 48);
    builder.pipes(x + 1, 47, x + 1, 48);

    chemical(builder, x, 56, 'sulfur', south);
    builder.pipeTunnel(x + 1, 58, 61);
    builder.pipes(x - 1, 58, x - 1, 59);

    // The two facing rows load opposite sides of the sulfur belt.
    for (const armX of [x, x + 1]) {
      fastArm(builder, armX, 52, north);
      fastArm(builder, armX, 54, south);
    }
    topPoles.push(builder.pole(x + 2, 50));
    bottomPoles.push(builder.pole(x + 2, 56));
  }
  wire(builder, topPoles);
  wire(builder, bottomPoles);
  builder.belts(last + 1, 53, 4, 53, west, south);
  builder.belts(4, 54, 4, 74, south, east);
  builder.belt(5, 74, east);

  const stage = builder.append(createChemistry(acid, { machines: 6 }), 6, 64);
  const eastOutput = stage.ports.find(({ role }) => role === 'output');
  const acidPole = stage.ports.find(({ role }) => role === 'power');
  wire(builder, [lower, builder.pole(6, 63), builder.entities[acidPole.entityNumber - 1]]);
  builder.pipe(1, 64);
  pipeAcross(builder, 2, 5, 64);
  builder.belts(0, 68, 1, 68, east);
  builder.beltTunnelEast(2, 5, 68);
  builder.port('output', eastOutput.medium, acid, eastOutput.position.x - 0.5, eastOutput.position.y - 0.5, east, 18000);
}

function makeAcid() {
  const builder = new Builder();
  addSulfurAndAcid(builder, acidRefinery(builder));
  feedPort(builder, 'pipe', crude, 0, 0, south, 60000, 63000);
  feedPort(builder, 'pipe', water, 0, 44, east, 63000, 64800);
  feedPort(builder, 'belt', 'iron-plate', 0, 68, east, 360, 390);
  return builder.finish({ refineries: 52, sulfurPlants: 16, acidPlants: 6, acidPerMinute: 18000 });
}

function lubricantRefinery(builder) {
  // Same opposed, staggered input and product headers as the advanced plastic bank.
  const count = 6;
  const first = 4;
  const last = first + 5 * (count - 1);
  const upperY = 8;
  const lowerY = 17;
  const crudeY = 12;
  const waterY = 14;
  const right = 40;
  const products = [
    { above: 0, below: 25, shift: -2, crossover: right - 2 },
    { above: 2, below: 23, shift: 0, crossover: right - 4 },
    { above: 4, below: 21, shift: 2, crossover: right - 6 },
  ];
  let upperPower = builder.pole(1, 11);
  let lowerPower = upperPower;
  const supplyPower = upperPower;
  builder.pipes(0, crudeY, last + 1, crudeY);
  let waterStart = 0;
  for (let i = 0; i < count; i++) {
    const x = first + 5 * i;
    const lowerX = x + 2;
    const crudeX = x + 1;
    const recipe = 'advanced-oil-processing';
    builder.add('oil-refinery', x + 0.5, upperY + 0.5, { recipe, direction: north }, 5, 5);
    builder.add('oil-refinery', lowerX + 0.5, lowerY + 0.5, { recipe, direction: south }, 5, 5);

    for (const { above, below, shift } of products) {
      if (above === 4) {
        builder.pipe(x + shift, upperY - 3);
        builder.pipe(lowerX - shift, lowerY + 3);
      } else {
        builder.pipeTunnel(x + shift, above + 1, upperY - 3);
        builder.pipeTunnel(lowerX - shift, lowerY + 3, below - 1);
      }
    }

    builder.pipe(crudeX, crudeY - 1);
    builder.pipeTunnel(x - 1, crudeY - 1, waterY - 1);
    builder.pipes(crudeX, crudeY + 1, crudeX, waterY);
    builder.pipes(waterStart, waterY, crudeX - 2, waterY);
    pipeAcross(builder, crudeX - 1, crudeX + 1, waterY);
    waterStart = crudeX + 2;

    const top = builder.pole(x, upperY + 3);
    const bottom = builder.pole(lowerX, waterY - 1);
    wire(builder, [upperPower, top]);
    wire(builder, [lowerPower, bottom]);
    upperPower = top;
    lowerPower = bottom;
  }
  builder.pipe(waterStart, waterY);
  for (const { above, below, shift, crossover } of products) {
    builder.pipes(first + shift, above, right, above);
    builder.pipes(first + 2 - shift, below, crossover, below);
    if (above === 4) {
      builder.pipes(crossover, upperY - 3, crossover, lowerY + 3);
    } else {
      builder.pipeTunnel(crossover, above + 1, upperY - 3);
      builder.pipes(crossover, upperY - 2, crossover, lowerY + 2);
      builder.pipeTunnel(crossover, lowerY + 3, below - 1);
    }
  }
  builder.power(supplyPower);
  return supplyPower;
}

function lubeAndFuel(builder, supplyPower) {
  const gasX = 47;
  const lightX = gasX + 2;
  const heavyX = gasX + 4;
  builder.pipes(41, 0, heavyX, 0);
  builder.pipes(41, 2, lightX, 2);
  builder.pipes(41, 4, gasX, 4);
  builder.pipes(heavyX, 1, heavyX, 27);
  builder.pipes(lightX, 3, lightX, 35);
  builder.pipes(gasX, 5, gasX, 44);
  builder.pipes(3, 27, 45, 27);
  pipeAcross(builder, 46, 50, 27);
  builder.pipes(3, 33, 45, 33);
  pipeAcross(builder, 46, 50, 33);
  builder.pipe(51, 33);
  builder.pipes(3, 35, 45, 35);
  pipeAcross(builder, 46, 48, 35);
  builder.pipes(3, 44, 46, 44);

  const heads = [30, 38, 47].map((y) => builder.pole(1, y));
  wire(builder, [supplyPower, builder.pole(1, 19), builder.pole(1, 26), ...heads]);
  const rows = [
    { count: 7, y: 30, recipe: lube },
    { count: 11, y: 38, recipe: 'solid-fuel-from-light-oil' },
    { count: 7, y: 47, recipe: 'solid-fuel-from-petroleum-gas' },
  ];
  for (const [index, { count, y, recipe }] of rows.entries()) {
    const line = [heads[index]];
    for (let i = 0; i < count; i++) {
      const x = 4 + 4 * i;
      chemical(builder, x, y, recipe);
      builder.pipe(x - 1, y - 2);
      if (recipe === lube) builder.pipe(x - 1, y + 2);
      else fastArm(builder, x, y + 2, north);
      line.push(builder.pole(x + 2, y));
    }
    wire(builder, line);
  }

  // The light-oil and petroleum-gas fuel rows contribute to opposite lanes.
  builder.belts(4, 41, 45, 41, east);
  builder.beltTunnelEast(46, 48, 41);
  builder.belts(49, 41, 52, 41, east, south);
  builder.belts(52, 42, 52, 45, south);
  builder.belts(4, 50, 52, 50, east, north);
  builder.belts(52, 49, 52, 47, north);
  builder.belts(51, 46, 54, 46, east);
  builder.port('output', 'pipe', lube, 51, 33, east, 3600);
  builder.port('output', 'belt', fuel, 54, 46, east, 1044);
}

function makeLubricant() {
  const builder = new Builder();
  lubeAndFuel(builder, lubricantRefinery(builder));
  feedPort(builder, 'pipe', crude, 0, 12, east, 14400, 14520);
  feedPort(builder, 'pipe', water, 0, 14, east, 7200, 7320);
  return builder.finish({ refineries: 12, lubricantPlants: 7, fuelPlants: 18,
    lubricantPerMinute: 3600, solidFuelPerMinute: 1044 });
}

const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/fuel-chemistry/acid-lube/', import.meta.url));
await mkdir(destination, { recursive: true });
const workshops = [
  ['acid', '紧凑硫酸工场 · 厂内制硫', acid,
    '北侧接原油，西侧接水、铁板和电，东侧出硫酸。基础炼油与厂内硫磺。额定硫酸 300 单位/秒。', makeAcid],
  ['lubricant', '紧凑润滑油工场 · 联产固体燃料', lube,
    '西侧接原油、水和电。东侧出润滑油和固体燃料，两个出口都需要持续取货。额定润滑油 60 单位/秒。', makeLubricant],
];
const entries = [];
for (const [key, name, icon, description, create] of workshops) {
  const layout = create();
  const { entities, wires, bounds, ports, ratings } = layout;
  const copySpacing = { x: bounds.maxX + 4, y: bounds.maxY + 5 };
  for (const [suffix, offsets] of [
    ['', [[0, 0]]],
    ['-east-west', [[0, 0], [copySpacing.x, 0]]],
    ['-north-south', [[0, 0], [0, copySpacing.y]]],
  ]) {
    const file = key + suffix + '.txt';
    const result = designBlueprint({
      label: name,
      description,
      icons: [{ index: 1, signal: { type: 'fluid', name: icon } }],
      blocks: offsets.map(([x, y], index) => ({ id: String.fromCharCode(65 + index),
        source: { blueprint: { entities, wires } }, offset: { x, y } })),
    });
    const bytes = result.blueprint + '\n';
    await writeFile(join(destination, file), bytes);
    entries.push({
      name: key + suffix, label: name, file, copySpacing, ratings, extendBeltPorts: true,
      entities: result.inspection.entityCount, sha256: createHash('sha256').update(bytes).digest('hex'),
      bounds: { ...bounds, maxX: bounds.maxX + offsets.at(-1)[0], maxY: bounds.maxY + offsets.at(-1)[1] },
      ports: offsets.flatMap(([x, y]) => ports.map((port) => ({ ...port,
        position: { x: port.position.x + x, y: port.position.y + y } }))),
    });
  }
  console.log(name, bounds.maxX + ' × ' + bounds.maxY);
}
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
