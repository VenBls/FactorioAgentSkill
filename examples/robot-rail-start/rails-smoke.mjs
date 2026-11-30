import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { designBlueprint } from '../../lib/index.mjs';
import { createRailGrid } from './rails.mjs';

const directory = process.argv[2] ?? 'out/robot-rail-start/rails-smoke';
const trackPitch = process.argv[3] == null ? undefined : Number(process.argv[3]);
const rectangle = { left: -257, top: -199, right: 271, bottom: 131 };
const districts = [
  { id: 'unload-yard', side: 'north', x: -215, trackPitch, stops: [
    { label: '超市|铁板|输入', mode: 'unload', item: 'iron-plate' },
    { label: '超市|水|输入', mode: 'unload', fluid: 'water' },
  ] },
  { id: 'load-yard', side: 'south', x: 223, trackPitch, stops: [
    { label: '铁板|输出', mode: 'load', item: 'iron-plate' },
    { label: '水|输出', mode: 'load', fluid: 'water' },
  ] },
];
const { entities, stops } = createRailGrid(rectangle, districts, [{ x: -21 }, { x: 29, reverse: true }]);
const design = designBlueprint({ label: '开局铁路验证场', entities });
const fixture = {
  seed: 2662405899,
  spawn: { x: 1, y: 1 },
  armor: { position: { x: 3.5, y: 4.5 } },
  blueprints: [{ id: 'starter-grid', path: 'tracks.txt', origin: { x: 0, y: 0 }, position: { x: 0, y: 0 }, foundation: 'landfill' }],
  clearNatural: [{ left_top: { x: -260, y: -205 }, right_bottom: { x: 275, y: 137 } }],
  railAudit: stops,
  tags: stops.map(({ label, station }) => ({ text: label, position: station.position })),
};
await mkdir(directory, { recursive: true });
await writeFile(join(directory, 'tracks.txt'), design.blueprint + '\n');
await writeFile(join(directory, 'fixture.json'), JSON.stringify(fixture, null, 2) + '\n');
