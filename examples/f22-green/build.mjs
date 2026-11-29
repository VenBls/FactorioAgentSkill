import { fileURLToPath } from 'node:url';
import { createCompactProduction } from './compact-production.mjs';
import { writeFactory } from './factory.mjs';

await writeFactory({
  destination: process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url)),
  filename: 'F22-green.txt',
  interfacesFile: 'interfaces.json',
  production: createCompactProduction(),
  label: 'F22 绿板工场｜四厢两入一出',
  description: '西进东出。铁板入料、铜板入料、绿板出料，各有站前候车位和独立箱仓。厂内自产铜线。连接铁路和电网后按站名派车。',
  productIcon: 'electronic-circuit',
  beltRoles: ['copper', 'iron', 'green'],
  beltRows: [0.5, 4.5, 8.5],
});
