import { fileURLToPath } from 'node:url';
import { writeFactory } from '../f22-green/factory.mjs';
import { createProduction } from './production.mjs';

const profiles = {
  iron: { name: '铁板', raw: '铁矿', input: 'iron-ore', product: 'iron-plate' },
  copper: { name: '铜板', raw: '铜矿', input: 'copper-ore', product: 'copper-plate' },
  steel: { name: '钢', raw: '铁矿', input: 'iron-ore', product: 'steel-plate' },
};
const destination = process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url));
const chosen = process.argv[3];
if (chosen !== undefined && !Object.hasOwn(profiles, chosen)) throw new Error('Use iron, copper or steel');
for (const [profile, spec] of Object.entries(profiles)) {
  if (chosen && chosen !== profile) continue;
  await writeFactory({
    destination,
    filename: `F23-${profile}.txt`,
    interfacesFile: `F23-${profile}-interfaces.json`,
    production: createProduction({ profile }),
    stationNames: [
      { id: 'raw-in', label: '原料入料', material: spec.input },
      { id: 'fuel-in', label: '燃料入料', material: 'coal' },
      { id: 'product-out', label: '精练出料', material: spec.product },
    ],
    label: `F23 钢炉精练｜${spec.name} · 四厢两入一出`,
    description: `原料站卸${spec.raw}，燃料站卸煤，精练站装${spec.name}。站前各有一列候车位，接轨和供电后按站名派车。`,
    productIcon: spec.product,
    beltRoles: ['raw', 'fuel', 'product'],
    firstCargoFeedsNorth: true,
  });
}
