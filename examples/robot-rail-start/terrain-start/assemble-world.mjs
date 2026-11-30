import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { decodeBlueprint, designBlueprint } from "../../../lib/index.mjs";
import { buildRailBay } from "../rails.mjs";
import { createRouter } from "../routing.mjs";
import { createPowerPlan } from "../power.mjs";
import { transformLayout, translatePoint } from "../site-plan.mjs";
import { createTrainServices } from "../train-services.mjs";
import { planFreight } from "./freight.mjs";
import { routeMaterialNetwork } from "./material-links.mjs";
import { createTerrainRail } from "./rail/network.mjs";
import { connectPowerWater } from "./shore-power.mjs";
import { planCatalogBridge } from "./mall/bridge.mjs";
import { combineLayouts, logisticsStock, placeDistrict, workshopDistricts } from "./workshops.mjs";
import { terrainMask } from "./workshop-sites.mjs";

const [surveyFile, sourceDir, mallDir, selectionFile, outputDir, railFile] = process.argv.slice(2);
if (!outputDir) throw new Error("Usage: node assemble-world.mjs TERRAIN.json SOURCE-DIR MALL-DIR SITES.json OUTPUT-DIR [RAIL.json]");
const text = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(text(path));
const survey = json(surveyFile);
const choices = json(selectionFile);
const solvedRail = railFile ? json(railFile) : null;
const prototypes = new Set(["electric-mining-drill", "pumpjack"]);
const point = (placement, at) => translatePoint(at, placement.factoryOrigin, placement.turns);
const mallDocument = decodeBlueprint(text(join(mallDir, "M03-hybrid-mall.txt"))).blueprint;
const mall = { ...json(join(mallDir, "M03-hybrid-mall.json")), entities: mallDocument.entities, wires: mallDocument.wires };
const profile = JSON.parse(text(new URL("../commission/quota-plan.json", import.meta.url)));
const { zones, shop } = workshopDistricts(mall);
const sourceSites = json(join(sourceDir, "source-plan.json"));
const stations = [];
const trackSections = [];
const sourceLayouts = [];

for (const row of sourceSites) {
  const source = decodeBlueprint(text(join(sourceDir, row.file))).blueprint;
  const layout = transformLayout({ ...source, ports: [] }, row.blueprintOrigin);
  sourceLayouts.push(layout);
  const stops = [{ ...row.station, rate: row.ratings?.productPerMinute ?? row.station.rate }];
  if (row.acidStation) stops.push({ ...row.acidStation, rate: row.ratings?.acidUnitsPerMinute });
  stations.push(...stops);
  const { origin, turns, runwayLength, stops: labels } = row.bay;
  const length = buildRailBay({ origin, turns, id: row.id, stops: labels }).length;
  const lead = Math.min(runwayLength ?? 24, 24);
  trackSections.push({ id: row.id, origin, turns, entryLead: lead, exitLead: lead,
    layout: { ...layout, stations: stops, length } });
}

const workshops = [];
for (const zone of zones) {
  const placement = choices.workshops.find(({ id }) => id === zone.id);
  if (!placement) throw new Error("Missing surveyed site for " + zone.id);
  const { origin, turns, trackPitch } = placement;
  const placed = placeDistrict(zone, placement);
  const { dock } = placed;
  stations.push(...dock.stations);
  trackSections.push({ id: zone.id, origin, turns, trackPitch, layout: dock });
  workshops.push(placed);
}

const yard = createTrainServices(choices.service);
const { origin: serviceOrigin, turns: serviceTurns } = choices.service;
const serviceLength = Math.abs(yard.exit.position.x - yard.entry.position.x) + Math.abs(yard.exit.position.y - yard.entry.position.y);
trackSections.push({ id: "services", origin: serviceOrigin, turns: serviceTurns,
  layout: { ...yard, stations: yard.stops, length: serviceLength } });
const serviceKey = ({ id, station: { position, direction } }) => [id, position.x, position.y, direction].join("/");
const serviceStops = new Map((solvedRail?.stations ?? []).filter(({ kind }) => kind).map((stop) => [serviceKey(stop), stop]));
stations.push(...yard.stops.map((stop) => ({ ...stop, ...serviceStops.get(serviceKey(stop)),
  district: "services", districtLabel: "加油场", dispatchPerMinute: 90 })));

const bodyObstacles = workshops.map(({ placement }) => {
  const { left, top, right, bottom } = placement.pad;
  return [left, top, right, bottom];
});
const rail = solvedRail ?? createTerrainRail({ survey, districts: trackSections, order: choices.order, obstacles: bodyObstacles });
const stationKey = ({ station, label }) =>
  [station.position.x, station.position.y, station.direction, label].join("/");
if (rail.audit.lanes !== 2 || rail.audit.protectedFootprintOverlaps !== 0) throw new Error("Mainline must have two dry, ore-preserving lanes");
const nativeStops = new Map(rail.stations.map((stop) => [stationKey(stop), stop]));
const absent = stations.filter((stop) => !nativeStops.has(stationKey(stop)));
if (rail.stations.length !== stations.length || absent.length) {
  throw new Error(`Solved track plan has ${rail.stations.length} stops for ${stations.length} requested. Missing: ${absent.slice(0, 8).map(stationKey).join(" · ")}`);
}
for (const row of stations) row.trainLimit = nativeStops.get(stationKey(row)).trainLimit;
const mask = terrainMask(survey);
const components = [rail, ...workshops.map(({ factory }) => factory)];
if (railFile) {
  const governed = new Set(["straight-rail", "curved-rail-a", "curved-rail-b", "half-diagonal-rail",
    "rail-signal", "rail-chain-signal", "train-stop"]);
  const at = ({ name, position: { x, y } }) => [name, x, y].join("/");
  const retained = new Set(rail.entities.map(at));
  for (const layout of sourceLayouts) {
    const entities = layout.entities.filter((entity) => !governed.has(entity.name) && !retained.has(at(entity)));
    const numbers = new Set(entities.map(({ entity_number }) => entity_number));
    components.push({ entities, wires: (layout.wires ?? []).filter(([a, , b]) => numbers.has(a) && numbers.has(b)) });
  }
}
const dispatch = workshops.flatMap(({ dispatch }) => dispatch);
const material = routeMaterialNetwork(components.flatMap(({ entities }) => entities), dispatch, { mask });
components.push(material);
const plant = workshops.find(({ zone }) => zone.id === "power");
const powerWater = plant.dispatch.find(({ source }) => source.fluid === "water");
const shoreWater = connectPowerWater(survey, components.flatMap(({ entities }) => entities), powerWater.destinations, mask);
components.push(shoreWater);
const bulkPlacement = workshops.find(({ zone }) => zone.id === "mall-bulk").placement;
const catalogPlacement = workshops.find(({ zone }) => zone.id === "mall-catalog").placement;
const catalogBridge = planCatalogBridge(shop.body, shop.low, bulkPlacement, catalogPlacement,
  components.flatMap(({ entities }) => entities), mask);
components.push(catalogBridge);
const fuelRoboports = (bulkPlacement.fuelRelay ?? []).map(({ roboport }) => roboport);
if (fuelRoboports.length) components.push({ entities: bulkPlacement.fuelRelay.flatMap(({ roboport, substation }) => [
  { name: "roboport", position: roboport, direction: 0 },
  { name: "substation", position: substation, direction: 0 },
]) });
const materialPaths = [...material.measurements, ...shoreWater.measurements];
const combined = combineLayouts(components);
const anchor = rail.powerTaps[0].position;
const available = createRouter(combined.entities).occupied;
const power = createPowerPlan(combined.entities, combined.wires, [anchor], available, { isAvailable: mask.isAvailable });

const fleet = planFreight(stations);
const stock = [...yard.fuelStocks];
const fluids = [];
const tiles = new Set(power.occupiedTiles);
const lightSeed = (item, maxStacks) => profile.mall.products.find((row) => row.item === item)?.stackSize * maxStacks || maxStacks * 50;
for (const { zone, placement } of workshops) {
  for (const row of logisticsStock(zone, profile)) stock.push({ ...row, position: point(placement, row.position) });
  for (const part of zone.components) {
    for (const row of part.startup ?? []) stock.push({ ...row, position: point(placement, row.position) });
    if (part.id === "uranium-processing") {
      for (const [key, item, count] of [["seed", "uranium-235", 40], ["reserve", "uranium-238", 30]]) {
        stock.push({ name: "steel-chest", item, count, position: point(placement, translatePoint(part.marks[key], part.origin)) });
      }
    }
    if (part.id === "nuclear-power") {
      const reactor = part.entities.find(({ name }) => name === "nuclear-reactor");
      stock.push({ name: "nuclear-reactor", position: point(placement, reactor.position), item: "uranium-fuel-cell", count: 2,
        inventory: "fuel" });
    }
  }
}
for (const stop of stations) {
  const smelterReserve = stop.district === "smelters" && stop.mode === "unload"
    ? ({ "iron-ore": 200, "copper-ore": 150, coal: 100, stone: 75 })[stop.item] : null;
  if (smelterReserve) for (const position of stop.buffers) stock.push({
    name: "steel-chest", position, item: stop.item, count: smelterReserve,
  });
  if (stop.mode === "load" && stop.fluid === "sulfuric-acid") for (const position of stop.buffers) fluids.push({
    name: "storage-tank", position, fluid: stop.fluid, amount: 3_000, temperature: 25,
  });
  if (stop.mode !== "unload") continue;
  const initial = stop.district === "mall-bulk" || stop.district === "mall-catalog";
  const powerCoal = stop.district === "power" && stop.item === "coal";
  const powerWater = stop.district === "power" && stop.fluid === "water";
  if (stop.item && (initial || powerCoal)) for (const position of stop.buffers) stock.push({
    name: "steel-chest", position, item: stop.item, count: powerCoal ? 900 : lightSeed(stop.item, 2),
  });
  if (stop.fluid && (initial || powerWater)) for (const position of stop.buffers) fluids.push({
    name: "storage-tank", position, fluid: stop.fluid, amount: powerWater ? 15_000 : 4_000, temperature: 15,
  });
}
const shopPlacement = workshops.find(({ zone }) => zone.id === "mall-bulk").placement;
const start = point(shopPlacement, { x: -5.5, y: -7.5 });
function freeNear({ x, y }) {
  for (let radius = 0; radius <= 24; radius++) for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
      const position = { x: Math.floor(x) + dx + .5, y: Math.floor(y) + dy + .5 };
      const key = Math.floor(position.x) + "," + Math.floor(position.y);
      if (!tiles.has(key) && mask.isAvailable(position)) {
        tiles.add(key);
        return position;
      }
    }
  }
  throw new Error("No preserved-terrain tile near " + JSON.stringify({ x, y }));
}
const spawn = freeNear(start);
const armor = freeNear({ x: spawn.x + 2, y: spawn.y });
const clearNatural = power.entities.filter(({ name }) => prototypes.has(name)).map(({ position: { x, y } }) => ({
  left_top: { x: x - 1.5, y: y - 1.5 }, right_bottom: { x: x + 1.5, y: y + 1.5 },
}));
clearNatural.push({ left_top: { x: spawn.x - 4, y: spawn.y - 4 }, right_bottom: { x: spawn.x + 4, y: spawn.y + 4 } });
const researched = new Set([...shop.fallback.plan.researched, "uranium-mining", "nuclear-power",
  "kovarex-enrichment-process", "nuclear-fuel-reprocessing"]);
const steamPole = plant.zone.components[0].ports.find(({ role }) => role === "power").position;
const fixture = {
  seed: survey.seed, preserveTerrain: true, spawn, armor: { position: armor }, disableCrashsite: true, skipIntro: true,
  researched: [...researched], stock, fluids, clearNatural, railAudit: stations, expectedPowerNetworks: 1,
  powerAudit: [{ name: "medium-electric-pole", position: point(plant.placement, steamPole), requireGeneration: true }],
  powerAuditTicks: 300,
  tags: [...workshops.map(({ zone, placement }) => ({ text: zone.label, position: placement.factoryOrigin })),
    ...sourceSites.map((row) => ({ text: row.station.label, position: row.station.station.position }))],
};
const geometry = designBlueprint({ label: "沿矿双轨 · 混合总线开局", entities: power.entities, wires: power.wires }).blueprint;
const folder = resolve(outputDir);
mkdirSync(folder, { recursive: true });
const saveJSON = (name, data) => writeFileSync(join(folder, name), JSON.stringify(data, null, 2) + "\n");
writeFileSync(join(folder, "world-geometry.txt"), geometry + "\n");
saveJSON("material-links.json", { passages: materialPaths.map((row) => ({
  ...row, title: row.source.item ?? row.source.fluid,
})), failures: [] });
saveJSON("fixture.json", fixture);
saveJSON("demand-chain.json", fleet);
saveJSON("world-plan.json", { blueprintSha256: createHash("sha256").update(geometry).digest("hex"),
  seed: survey.seed, stations, areas: choices.workshops, oreSites: sourceSites, rail: rail.audit, routes: rail.routes,
  poleTaps: rail.powerTaps, sourcePole: anchor, medianPower: { positions: rail.power, connections: rail.powerLinks },
  materialLinks: materialPaths, fuelRoboports,
  catalogBridge: { roboports: catalogBridge.roboports, power: catalogBridge.power } });
console.log(JSON.stringify({ entities: power.entities.length, stations: stations.length, trains: fleet.trains.length, rail: rail.audit }));
