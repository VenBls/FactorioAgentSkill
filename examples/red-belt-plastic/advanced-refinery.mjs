import { Builder, east, north, south, west } from '../robot-rail-start/industries/builder.mjs';

const recipe = 'advanced-oil-processing';
const firstCenter = 4;
const columnStep = 5;
const rowLength = 8;
const lastCenter = firstCenter + (rowLength - 1) * columnStep;
const northRow = 8;
const southRow = 17;
const crudeRow = 12;
const waterRow = 14;
const eastEdge = 50;

const products = [
  { fluid: 'heavy-oil', northHeader: 0, southHeader: 25, shift: -2, crossover: 48, units: 25 },
  { fluid: 'light-oil', northHeader: 2, southHeader: 23, shift: 0, crossover: 46, units: 45 },
  { fluid: 'petroleum-gas', northHeader: 4, southHeader: 21, shift: 2, crossover: 44, units: 55 },
];

function addProductStubs(b, x, facing) {
  const pointsNorth = facing === north;
  const mouth = pointsNorth ? northRow - 3 : southRow + 3;
  for (const product of products) {
    const header = pointsNorth ? product.northHeader : product.southHeader;
    const column = x + (pointsNorth ? product.shift : -product.shift);
    const separation = Math.abs(header - mouth);
    if (separation === 1) b.pipe(column, mouth);
    else if (pointsNorth) b.pipeTunnel(column, header + 1, mouth);
    else b.pipeTunnel(column, mouth, header - 1);
  }
}

function joinProductHeaders(b, product) {
  const { northHeader, southHeader, shift, crossover } = product;
  const northMouth = northRow - 3;
  const southMouth = southRow + 3;
  b.pipes(firstCenter + shift, northHeader, eastEdge, northHeader);
  b.pipes(firstCenter + 2 - shift, southHeader, crossover, southHeader);
  if (northHeader === northMouth - 1) b.pipes(crossover, northMouth, crossover, southMouth);
  else {
    b.pipeTunnel(crossover, northHeader + 1, northMouth);
    b.pipes(crossover, northMouth + 1, crossover, southMouth - 1);
    b.pipeTunnel(crossover, southMouth, southHeader - 1);
  }
}

export function createAdvancedRefinery() {
  const b = new Builder();
  const power = b.pole(1, northRow + 3);
  const batches = 2 * rowLength * 12;
  let northPole = power;
  let southPole = power;

  b.pipes(0, crudeRow, lastCenter + 1, crudeRow);
  let nextWaterX = 0;
  for (let i = 0; i < rowLength; i++) {
    const x = firstCenter + columnStep * i;
    const lowerCenter = x + 2;
    const crudeX = x + 1;
    b.add('oil-refinery', x + .5, northRow + .5, { direction: north, recipe }, 5, 5);
    b.add('oil-refinery', lowerCenter + .5, southRow + .5, { direction: south, recipe }, 5, 5);
    addProductStubs(b, x, north);
    addProductStubs(b, lowerCenter, south);

    b.pipe(crudeX, crudeRow - 1);
    b.pipeTunnel(x - 1, crudeRow - 1, waterRow - 1);
    b.pipes(crudeX, crudeRow + 1, crudeX, waterRow);

    // The bottom-row crude stub occupies this water-header tile.
    b.pipes(nextWaterX, waterRow, crudeX - 2, waterRow);
    b.tile('pipe-to-ground', crudeX - 1, waterRow, { direction: west });
    b.tile('pipe-to-ground', crudeX + 1, waterRow, { direction: east });
    nextWaterX = crudeX + 2;

    const northRelay = b.pole(x, northRow + 3);
    const southRelay = b.pole(lowerCenter, waterRow - 1);
    b.wire(northPole, northRelay);
    b.wire(southPole, southRelay);
    northPole = northRelay;
    southPole = southRelay;
  }
  b.pipe(nextWaterX, waterRow);

  for (const product of products) {
    joinProductHeaders(b, product);
    b.port('output', 'pipe', product.fluid, eastEdge, product.northHeader, east, batches * product.units);
  }
  b.port('input', 'pipe', 'crude-oil', 0, crudeRow, east, batches * 100);
  b.port('input', 'pipe', 'water', 0, waterRow, east, batches * 50);
  b.power(power);
  return b.finish({ machines: { 'oil-refinery': 2 * rowLength }, batchesPerMinute: batches });
}
