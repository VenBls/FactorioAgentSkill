import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeBlueprint } from "../../../lib/index.mjs";
import { buildRailBay } from "../rails.mjs";
import { transformLayout } from "../site-plan.mjs";
import { buildSite } from "./sites/build-sites.mjs";

const [surveyFile, sourceDir, candidatesFile, selectionFile, railFile, output, ...changes] = process.argv.slice(2);
if (!output || changes.length === 0) {
  throw new Error("Usage: node refit-sources.mjs TERRAIN.json SOURCE-DIR CANDIDATES.json SELECTION.json RAIL.json OUTPUT-DIR MATERIAL ...");
}
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const terrain = read(surveyFile);
const sources = read(join(sourceDir, "source-plan.json"));
const offered = read(candidatesFile);
const selection = read(selectionFile);
const rails = read(railFile).entities;
const changed = new Set(changes);
const retained = sources.filter(({ material }) => !changed.has(material));
const positions = ({ name, position }) => [name, position.x, position.y].join("/");
const staticSources = [];
const reservations = selection.workshops.flatMap(({ pad, yards, main }) => [pad, yards, main]);
mkdirSync(output, { recursive: true });
for (const row of retained) {
  const path = join(sourceDir, row.file);
  copyFileSync(path, join(output, row.file));
  const blueprint = decodeBlueprint(readFileSync(path)).blueprint;
  staticSources.push(...transformLayout({ ...blueprint, ports: [] }, row.blueprintOrigin).entities);
}
for (const row of sources.filter(({ material }) => changed.has(material))) {
  const site = offered[row.material]?.find(({ id }) => id === row.id);
  const bay = site?.bays.find(({ origin, turns }) =>
    origin.x === row.bay.origin.x && origin.y === row.bay.origin.y && turns === row.bay.turns);
  if (!bay) throw new Error("No matching natural resource frontage for " + row.id);
  const own = new Set(buildRailBay({ ...bay, id: row.id, stops: row.bay.stops }).entities.map(positions));
  const existing = [...rails, ...staticSources].filter((entity) => !own.has(positions(entity)));
  const next = buildSite(terrain, site, bay, { reservations, existing });
  writeFileSync(join(output, row.file), next.blueprint);
  retained.push(next.manifest);
  staticSources.push(...next.entities);
  console.log(JSON.stringify({ site: row.id, rate: next.manifest.station.rate,
    distance: next.manifest.collector?.length, wells: next.manifest.wells?.length }));
}
copyFileSync(selectionFile, join(output, "selection-v14.json"));
writeFileSync(join(output, "source-plan.json"), JSON.stringify(retained, null, 2) + "\n");
