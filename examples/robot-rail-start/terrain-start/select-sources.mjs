import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSite, findSourceCandidates } from "./sites/build-sites.mjs";

const [surveyFile, factoryFile, outputDir, index = "0"] = process.argv.slice(2);
if (!outputDir) throw new Error("Usage: node select-sources.mjs TERRAIN.json WORKSHOP-OPTIONS.json OUTPUT [INDEX]");
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const survey = read(surveyFile);
const plan = read(factoryFile)[Number(index)];
if (!plan) throw new Error("The requested workshop option is unavailable");
const reservations = plan.workshops.flatMap(({ pad, yards, main }) => [pad, yards, main]);
const work = new Map(plan.workshops.map(({ id, factoryOrigin }) => [id, factoryOrigin]));
const mainAnchor = work.get("smelters");
const candidates = findSourceCandidates(survey, reservations, mainAnchor);
const receivers = {
  "iron-ore": mainAnchor, "copper-ore": mainAnchor, coal: mainAnchor, stone: mainAnchor,
  "crude-oil": work.get("chemistry"), "uranium-ore": work.get("power"), water: work.get("power"),
};
const order = Object.keys(receivers).sort((a, b) => candidates[a].length - candidates[b].length);
const assets = [];
for (const material of order) {
  const destination = receivers[material];
  const travel = (at) => Math.hypot(at.x - destination.x, at.y - destination.y);
  const options = candidates[material].flatMap((site) => site.bays.map((bay) => ({
    site, bay, cost: travel(bay.port) + 2.5 * bay.collectorEstimate + (54 - bay.runwayLength),
  }))).sort((a, b) => a.cost - b.cost);
  const fails = [];
  let chosen;
  for (const { site, bay } of options.slice(0, 24)) {
    try {
      chosen = buildSite(survey, site, bay, { reservations, existing: assets.flatMap(({ entities }) => entities) });
      break;
    } catch (error) {
      fails.push(error.message);
    }
  }
  if (!chosen) throw new Error(`No suitable ${material} site near its receiving district. ${fails.slice(0, 3).join(" | ")}`);
  assets.push(chosen);
  console.log(JSON.stringify({ material, id: chosen.manifest.id, origin: chosen.manifest.bay.origin,
    collector: chosen.manifest.collector?.length, rate: chosen.manifest.station.rate }));
}
mkdirSync(outputDir, { recursive: true });
for (const asset of assets) writeFileSync(join(outputDir, asset.manifest.file), asset.blueprint);
writeFileSync(join(outputDir, "source-plan.json"), JSON.stringify(assets.map(({ manifest }) => manifest), null, 2) + "\n");
writeFileSync(join(outputDir, "workshop-placement.json"), JSON.stringify(plan, null, 2) + "\n");
writeFileSync(join(outputDir, "source-candidates.json"), JSON.stringify(candidates) + "\n");
