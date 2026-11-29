import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { designBlueprint, decodeBlueprint } from "../../../../lib/index.mjs";
import { createPowerPlan } from "../../power.mjs";
import { buildRailBay } from "../../rails.mjs";
import { createRouter } from "../../routing.mjs";
import { transformLayout, translatePoint } from "../../site-plan.mjs";
import { createUraniumModule } from "../uranium/design.mjs";
import { createNuclearBlock } from "./block.mjs";

const [terrainFile, resultDirectory] = process.argv.slice(2);
if (!terrainFile || !resultDirectory) throw new Error("Usage: node prepare-campus.mjs NATIVE-TERRAIN.json OUTPUT-DIR");
const terrain = JSON.parse(readFileSync(resolve(terrainFile), "utf8"));
const old = terrain.structures
  .filter(([x, y]) => x >= 1140 && x <= 1510 && y >= 15 && y <= 150)
  .map(([x, y, name, direction]) => ({ name, position: { x, y }, direction }));
const occupiedKeys = new Set(old.map(({ name, position }) => name + "/" + position.x + "," + position.y));
const water = terrain.water.filter(([x, y]) => x >= 1140 && x <= 1510 && y >= 15 && y <= 150)
  .map(([x, y]) => ({ name: "protected-terrain", position: { x: x + 0.5, y: y + 0.5 } }));
const cliff = terrain.cliffs.filter(([x, y]) => x >= 1140 && x <= 1510 && y >= 15 && y <= 150)
  .flatMap(([x, y]) => {
    const offsets = y < 64 ? [-2, -1, 0, 1, 2] : [0];
    return offsets.flatMap((dx) => offsets.map((dy) =>
      ({ name: "protected-terrain", position: { x: Math.floor(x) + dx + 0.5, y: Math.floor(y) + dy + 0.5 } })));
  });
const existing = [...old, ...water, ...cliff];
const bay = buildRailBay({ origin: { x: 1287, y: 19 }, turns: 0, id: "nuclear-campus", trainLimit: 2, stops: [
  { label: "铀矿|输入", mode: "unload", item: "uranium-ore" },
  { label: "铁板|输入", mode: "unload", item: "iron-plate" },
] });
const nuclear = transformLayout(createNuclearBlock(), { x: 1361, y: 91 }, 0);
const refining = transformLayout(createUraniumModule(), { x: 1324, y: 65 }, 0);
const seedOrigin = translatePoint(refining.marks.seed, refining.origin, refining.turns);
const waterIntake = { name: "offshore-pump", position: { x: 1373.5, y: 117.5 }, direction: 8 };
const grid = { name: "big-electric-pole", position: { x: 1172, y: 120 } };
const draw = [], links = [];
function append(entities, wires = []) {
  const numbers = new Map();
  for (const { entity_number, ...entity } of entities) {
    const id = draw.length + 1;
    if (entity_number) numbers.set(entity_number, id);
    draw.push({ ...entity, entity_number: id });
  }
  for (const [a, aConnector, b, bConnector] of wires) links.push([numbers.get(a), aConnector, numbers.get(b), bConnector]);
}
append(bay.entities.filter(({ name, position }) => !occupiedKeys.has(name + "/" + position.x + "," + position.y)));
append(refining.entities, refining.wires);
append(nuclear.entities, nuclear.wires);
const router = createRouter([...draw, ...existing]);
const port = (layout, material) => layout.ports.find((row) => row.item === material || row.fluid === material);
const routes = [
  { source: bay.stations[0].port, destination: port(refining, "uranium-ore") },
  { source: bay.stations[1].port, destination: port(refining, "iron-plate") },
  { source: port(refining, "uranium-fuel-cell"), destination: port(nuclear, "uranium-fuel-cell") },
  { source: port(nuclear, "depleted-uranium-fuel-cell"), destination: port(refining, "depleted-uranium-fuel-cell") },
  { source: { medium: "pipe", fluid: "water", position: { x: 1373.5, y: 115.5 }, direction: 0 }, destination: port(nuclear, "water") },
];
router.protectEndpoints(routes);
const materialLinks = routes.map(({ source, destination }) => {
  const result = router.route(source, destination);
  return { source, destination, distance: result.distance, stages: result.stages };
});
append(router.entities);
append([
  grid,
  waterIntake,
  { name: "pipe", position: { x: 1373.5, y: 116.5 } },
  { name: "pipe", position: { x: 1373.5, y: 115.5 } },
  { name: "fast-inserter", position: { x: 1343.5, y: 93.5 }, direction: 0 },
  { name: "steel-chest", position: { x: 1343.5, y: 94.5 } },
]);
const power = createPowerPlan(draw, links, [grid], createRouter([...existing, ...draw]).occupied);
const byId = new Map(power.entities.map((entry) => [entry.entity_number, entry]));
const gridEntity = power.entities.find((entry) => entry.name === grid.name && entry.position.x === grid.position.x &&
  entry.position.y === grid.position.y);
const ties = [];
const wires = [];
for (const wire of power.wires) {
  if (wire[0] === gridEntity?.entity_number || wire[2] === gridEntity?.entity_number) {
    const ally = byId.get(wire[0] === gridEntity.entity_number ? wire[2] : wire[0]);
    ties.push({ from: grid, to: { name: ally.name, position: ally.position } });
  } else wires.push(wire);
}
const entities = power.entities.filter((entry) => entry !== gridEntity);
const blueprintOrigin = { x: 1286, y: 18 };
const local = entities.map(({ position, ...entity }) => ({ ...entity,
  position: { x: position.x - blueprintOrigin.x, y: position.y - blueprintOrigin.y } }));
const blueprint = designBlueprint({ label: "铀燃料与核电 · 棋盘格接入站",
  description: "双输入车站，短管取水。铀燃料与使用后燃料棒使用独立物料线。", entities: local, wires }).blueprint;
const product = {
  id: "核电园区", blueprintOrigin, entityCount: decodeBlueprint(blueprint).blueprint.entities.length,
  blueprintSha256: createHash("sha256").update(blueprint).digest("hex"), powerConnections: ties,
  reactor: nuclear.entities.find(({ name }) => name === "nuclear-reactor").position,
  recovery: translatePoint(refining.marks.recovery, refining.origin, refining.turns),
  isotopeReserve: translatePoint(refining.marks.reserve, refining.origin, refining.turns),
  assembler: translatePoint(refining.marks.assembler, refining.origin, refining.turns),
  turbinePositions: nuclear.entities.filter(({ name }) => name === "steam-turbine").map(({ position }) => position),
  pump: waterIntake.position, seed: seedOrigin,
  grossPowerMW: nuclear.maximumPowerMW ?? 40, stations: bay.stations, materialLinks,
};
mkdirSync(resultDirectory, { recursive: true });
writeFileSync(resolve(resultDirectory, "campus.txt"), blueprint + "\n");
writeFileSync(resolve(resultDirectory, "campus.json"), JSON.stringify(product, null, 2) + "\n");
console.log(JSON.stringify({ entities: product.entityCount, ties, materialLinks }));
