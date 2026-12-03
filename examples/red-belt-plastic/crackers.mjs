import { recipes } from '../m01-mall/recipes.mjs';
import { Builder, checksCount, east, west } from '../robot-rail-start/industries/builder.mjs';

export function createCrackingStrip(recipe, { machines } = {}) {
  if (recipe !== 'heavy-oil-cracking' && recipe !== 'light-oil-cracking') {
    throw new RangeError(`Unsupported cracking recipe: ${recipe}.`);
  }
  checksCount(machines, 'Cracking plants', 7);
  const formula = recipes[recipe];
  const [water, oil] = formula.ingredients;
  const [product] = formula.products;
  const batchesPerMinute = 60 * machines / formula.seconds;
  const builder = new Builder();
  const first = 3;
  const machineY = 6;
  const waterY = 0;
  const oilY = 2;
  const productY = 9;
  const last = first + 4 * (machines - 1);
  const eastEdge = last + 3;

  builder.pipes(0, waterY, last - 1, waterY);
  builder.pipes(first + 1, oilY, eastEdge, oilY);
  builder.pipes(first - 1, productY, eastEdge, productY);
  const firstPole = builder.pole(0, machineY);
  let previousPole = firstPole;
  for (let x = first; x <= last; x += 4) {
    builder.add('chemical-plant', x + 0.5, machineY + 0.5, { recipe }, 3, 3);
    // The water tunnel passes under the independent oil header.
    builder.pipeTunnel(x - 1, waterY + 1, machineY - 2);
    builder.pipes(x + 1, oilY + 1, x + 1, machineY - 2);
    builder.pipe(x - 1, machineY + 2);
    const pole = builder.pole(x + 2, machineY);
    builder.wire(previousPole, pole);
    previousPole = pole;
  }
  builder.power(firstPole);
  builder.port('input', 'pipe', water.name, 0, waterY, east, water.amount * batchesPerMinute);
  builder.port('input', 'pipe', oil.name, eastEdge, oilY, west, oil.amount * batchesPerMinute);
  builder.port('output', 'pipe', product.name, eastEdge, productY, east, product.amount * batchesPerMinute);
  return builder.finish({ machines: { 'chemical-plant': machines }, batchesPerMinute });
}
