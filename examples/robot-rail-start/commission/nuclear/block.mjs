import { Builder, east, north, west } from '../../industries/builder.mjs';

export const nuclearMaterials = Object.freeze({
  fuel: 'uranium-fuel-cell', spent: 'depleted-uranium-fuel-cell', water: 'water',
});

export function createNuclearBlock() {
  const builder = new Builder();
  const turbineXs = [2, 5, 8, 11, 14, 17, 20];
  const exchangerXs = [4, 7, 10, 13];
  builder.add('nuclear-reactor', 9.5, 18.5, {}, 5, 5);
  for (const x of turbineXs) {
    builder.add('steam-turbine', x + 0.5, 4.5, { direction: north }, 3, 5);
    builder.pipes(x, 7, x, 8);
  }
  builder.pipes(turbineXs[0], 9, turbineXs.at(-1), 9);
  for (const x of exchangerXs) {
    builder.add('heat-exchanger', x + 0.5, 12, { direction: north }, 3, 2);
    builder.pipe(x, 10);
  }
  builder.pipes(0, 12, exchangerXs[0] - 2, 12);
  builder.line(exchangerXs[0], 13, exchangerXs.at(-1), 13, (x, y) => builder.tile('heat-pipe', x, y));
  for (const x of [7, 9, 11]) builder.line(x, 14, x, 15, (xx, y) => builder.tile('heat-pipe', xx, y));

  builder.belts(0, 17, 5, 17, east);
  builder.tile('fast-inserter', 6, 17, { direction: west });
  builder.belts(0, 19, 5, 19, west);
  builder.tile('fast-inserter', 6, 19, { direction: east });

  const ports = [{ x: 0, y: 13 }, { x: 0, y: 6 }, { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 10, y: 0 }, { x: 16, y: 0 }];
  const poles = ports.map(({ x, y }) => builder.pole(x, y));
  builder.wire(poles[0], builder.pole(4, 18));
  for (let index = 1; index < poles.length; index++) builder.wire(poles[index - 1], poles[index]);
  builder.power(poles[0]);

  const maximumPowerMW = 40;
  const steamHeatKJ = 0.2 * (500 - 15);
  const waterPerSecond = maximumPowerMW * 1000 / steamHeatKJ;
  const fuelPerMinute = 0.3;
  builder.port('input', 'pipe', nuclearMaterials.water, 0, 12, east, waterPerSecond * 60);
  builder.port('input', 'belt', nuclearMaterials.fuel, 0, 17, east, fuelPerMinute);
  builder.port('output', 'belt', nuclearMaterials.spent, 0, 19, west, fuelPerMinute);
  return builder.finish({ maximumPowerMW, waterPerSecond, steamPerSecond: waterPerSecond, steamTemperature: 500,
    fuelPerMinute, spentCellsPerMinute: fuelPerMinute, secondsPerFuelCell: 200, reactors: 1, exchangers: 4, turbines: 7,
    startup: 'Initial external power is needed to load the first cell through the inserter. The supplied fuel can instead be inserted by hand.',
  }, { pitch: { x: 30, y: 29 } });
}
