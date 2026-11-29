import { recipes } from '../../m01-mall/recipes.mjs';
import { Builder, checksCount, east, north, south, west } from './builder.mjs';
import { collectBelts, connectPowerFeed } from './banks.mjs';

const chemistry = 'chemical-plant';
const defaults = {
  'plastic-bar': 7,
  sulfur: 6,
  'sulfuric-acid': 2,
  battery: 6,
  lubricant: 2,
  'heavy-oil-cracking': 3,
  'light-oil-cracking': 4,
};

export function createChemistry(recipe, { machines = defaults[recipe] } = {}) {
  if (!Object.hasOwn(defaults, recipe)) throw new RangeError(`Unknown chemical bank ${recipe}.`);
  checksCount(machines, 'Chemical plants', 7);
  if (recipe === 'sulfuric-acid') return createAcid(machines);
  const formula = recipes[recipe];
  const builder = new Builder();
  const lastX = 8 * machines + 3;
  const solidInputs = formula.ingredients.filter(({ type }) => type === 'item');
  const fluidInputs = formula.ingredients.filter(({ type }) => type === 'fluid');
  const [product] = formula.products;
  const fluidProduct = product.type === 'fluid';
  const twoFluids = fluidInputs.length === 2;
  const fluidHeaders = twoFluids ? [0, 3] : [3];
  const batches = 60 * machines / formula.seconds;
  const poles = [builder.pole(1, 7)];

  for (const row of fluidHeaders) builder.pipes(0, row, lastX, row);
  solidInputs.forEach((_, index) => builder.belts(0, 10 + index, lastX, 10 + index, east));
  if (fluidProduct) builder.pipes(0, 15, lastX, 15);
  else builder.belts(0, 14, lastX, 14, east);
  for (let index = 0; index < machines; index++) {
    const x = 6 + index * 8;
    builder.add(chemistry, x + 0.5, 7.5, { recipe }, 3, 3);
    if (twoFluids) {
      builder.pipeTunnel(x - 1, 1, 5);
      builder.pipes(x + 1, 4, x + 1, 5);
    } else {
      builder.pipes(x - 1, 4, x - 1, 5);
    }
    if (solidInputs.length) builder.tile('fast-inserter', x, 9, { direction: south });
    if (solidInputs.length === 2) builder.tile('long-handed-inserter', x + 1, 9, { direction: south });
    if (fluidProduct) {
      if (solidInputs.length) {
        builder.pipeTunnel(x - 1, 9, 12);
        builder.pipes(x - 1, 13, x - 1, 14);
      } else builder.pipes(x - 1, 9, x - 1, 14);
    } else {
      builder.tile('fast-inserter', x - 2, 7, { direction: east });
      builder.belts(x - 3, 7, x - 3, 8, south);
      builder.beltTunnel(x - 3, 9, 12);
      builder.belt(x - 3, 13, south);
    }
    poles.push(builder.pole(x - 2, 6));
  }

  connectPoles(builder, poles);
  solidInputs.forEach(({ name, amount }, index) => builder.port('input', 'belt', name, 0, 10 + index, east, amount * batches));
  fluidInputs.forEach(({ name, amount }, index) => builder.port('input', 'pipe', name, 0, fluidHeaders[index], east, amount * batches));
  builder.port('output', fluidProduct ? 'pipe' : 'belt', product.name, lastX, fluidProduct ? 15 : 14, east, product.amount * batches);
  return builder.finish({ machines: { [chemistry]: machines }, productPerMinute: product.amount * batches });
}

function balanceOneLane(builder, output) {
  const y = output.position.y - 0.5;
  const x = output.position.x + 1.5;
  builder.belt(x - 1, y, east);
  builder.add('fast-splitter', x + 0.5, y + 1, { direction: east }, 1, 2);
  builder.belts(x + 1, y, x + 5, y, east, south);
  builder.belts(x + 5, y + 1, x + 5, y + 3, south);
  builder.belts(x + 1, y + 1, x + 1, y + 6, south, east);
  builder.belts(x + 2, y + 6, x + 5, y + 6, east, north);
  builder.belt(x + 5, y + 5, north);
  builder.belt(x + 5, y + 4, east);
  return { position: { x: x + 5.5, y: y + 4.5 }, direction: east };
}

export function createPlastic({ machines = 15 } = {}) {
  checksCount(machines, 'Plastic chemical plants', 15);
  if (machines <= 7) return createChemistry('plastic-bar', { machines });
  const builder = new Builder();
  const left = 12;
  const top = 6;
  const pitch = 23;
  const coalColumn = 2;
  const gasColumn = 5;
  const copies = [];
  const outputs = [];
  const junctions = new Set();
  for (let index = 0; index < machines; index += 5) {
    const strip = createChemistry('plastic-bar', { machines: Math.min(5, machines - index) });
    const copy = builder.append(strip, left, top + copies.length * pitch);
    copies.push(copy);
    const coal = copy.ports.find(({ item }) => item === 'coal');
    const gas = copy.ports.find(({ fluid }) => fluid === 'petroleum-gas');
    const y = coal.position.y - 0.5;
    builder.add('fast-splitter', coalColumn + 1, y + 0.5, { direction: south }, 2, 1);
    junctions.add(y);
    builder.belt(coalColumn + 1, y + 1, east);
    builder.beltTunnelEast(coalColumn + 2, gasColumn + 1, y + 1);
    builder.belt(gasColumn + 2, y + 1, north);
    builder.belts(gasColumn + 2, y, left - 1, y, east);
    builder.pipes(gasColumn + 1, gas.position.y - 0.5, left - 1, gas.position.y - 0.5);
    outputs.push(balanceOneLane(builder, copy.ports.find(({ role }) => role === 'output')));
  }
  const outputRow = top + (copies.length - 1) * pitch + 21;
  const outputColumn = 66;
  builder.pipes(gasColumn, 0, gasColumn, top + (copies.length - 1) * pitch + 3);
  for (let y = 0; y <= Math.max(...junctions) + 1; y++) {
    if (!junctions.has(y)) builder.belt(coalColumn, y, south);
  }
  connectPowerFeed(builder, copies, 8);
  collectBelts(builder, outputs, outputColumn, outputRow);
  builder.port('input', 'belt', 'coal', coalColumn, 0, south, machines * 60);
  builder.port('input', 'pipe', 'petroleum-gas', gasColumn, 0, south, machines * 1200);
  builder.port('output', 'belt', 'plastic-bar', outputColumn, outputRow, south, machines * 120);
  return builder.finish({ machines: { [chemistry]: machines }, banks: copies.length, productPerMinute: machines * 120 });
}

function connectPoles(builder, poles) {
  builder.power(poles[0]);
  for (let index = 1; index < poles.length; index++) builder.wire(poles[index - 1], poles[index]);
}

function createAcid(machines) {
  if (machines > 6) throw new RangeError('The full sulfur belt supports up to six acid plants.');
  const builder = new Builder();
  const lastX = 8 * machines + 3;
  const poles = [builder.pole(1, 7)];
  builder.pipes(0, 0, lastX, 0);
  builder.belts(0, 4, lastX, 4, east);
  builder.pipes(0, 15, lastX, 15);
  for (let index = 0; index < machines; index++) {
    const x = 6 + index * 8;
    const base = index * 8;
    builder.add(chemistry, x + 0.5, 7.5, { recipe: 'sulfuric-acid' }, 3, 3);
    builder.pipeTunnel(x - 1, 1, 5);
    builder.pipeTunnel(x - 1, 9, 12);
    builder.pipes(x - 1, 13, x - 1, 14);
    builder.tile('fast-inserter', x, 5, { direction: north });
    builder.tile('fast-inserter', x, 9, { direction: south });
    builder.tile('fast-inserter', x + 1, 9, { direction: south });
    builder.tile('fast-inserter', x - 2, 8, { direction: west });
    builder.belts(base, 10, x - 5, 10, east);
    builder.add('fast-splitter', x - 3.5, 10, { direction: east }, 1, 2);
    builder.belt(x - 3, 9, north);
    builder.belt(x - 3, 8, north);
    builder.belts(x - 3, 10, base + 7, 10, east);
    poles.push(builder.pole(x - 2, 6));
  }
  builder.belts(8 * machines, 10, lastX, 10, east);
  connectPoles(builder, poles);
  builder.port('input', 'pipe', 'water', 0, 0, east, machines * 6000);
  builder.port('input', 'belt', 'iron-plate', 0, 4, east, machines * 60);
  builder.port('input', 'belt', 'sulfur', 0, 10, east, machines * 300);
  builder.port('output', 'pipe', 'sulfuric-acid', lastX, 15, east, machines * 3000);
  return builder.finish({ machines: { [chemistry]: machines }, productPerMinute: machines * 3000 });
}

export function createOilRefining({ refineries = 8, advanced = true } = {}) {
  checksCount(refineries, 'Refineries', 20);
  const builder = new Builder();
  const lastX = 8 * refineries + 4;
  const outputs = advanced ? [
    { name: 'heavy-oil', row: 0, dx: -2, amount: 25 },
    { name: 'light-oil', row: 2, dx: 0, amount: 45 },
    { name: 'petroleum-gas', row: 4, dx: 2, amount: 55 },
  ] : [
    { name: 'petroleum-gas', row: 4, dx: 2, amount: 45 },
  ];
  const recipe = advanced ? 'advanced-oil-processing' : 'basic-oil-processing';
  const poles = [builder.pole(1, 11)];
  for (const { row } of outputs) builder.pipes(0, row, lastX, row);
  builder.pipes(0, 19, lastX, 19);
  if (advanced) builder.pipes(0, 17, lastX, 17);
  for (let index = 0; index < refineries; index++) {
    const x = 6 + index * 8;
    builder.add('oil-refinery', x + 0.5, 11.5, { recipe }, 5, 5);
    for (const { row, dx } of outputs) builder.pipeTunnel(x + dx, row + 1, 8);
    builder.pipeTunnel(x + 1, 14, 18);
    if (advanced) builder.pipes(x - 1, 14, x - 1, 16);
    poles.push(builder.pole(x + 3, 11));
  }
  connectPoles(builder, poles);
  const batches = refineries * 12;
  builder.port('input', 'pipe', 'crude-oil', 0, 19, east, 100 * batches);
  if (advanced) builder.port('input', 'pipe', 'water', 0, 17, east, 50 * batches);
  for (const { name, amount, row } of outputs) builder.port('output', 'pipe', name, lastX, row, east, amount * batches);
  return builder.finish({ machines: { 'oil-refinery': refineries }, batchesPerMinute: batches,
    context: 'Provide separate outlets or controlled overflow cracking for every output, since a full by-product pauses refining.' });
}
