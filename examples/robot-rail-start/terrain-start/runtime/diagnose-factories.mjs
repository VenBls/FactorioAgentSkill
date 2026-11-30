import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { patchArchive, withNativeWorkspace, writeFixture } from "../../commission/commission-save.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  output: { type: "string" }, factorio: { type: "string" },
  minutes: { type: "string", default: "0,5,10,20,30,40" },
  districts: { type: "string", default: "smelters,circuits,chemistry" },
  "track-traffic": { type: "boolean" }, "inspect-stock": { type: "string" },
} });
const minutes = values.minutes.split(",").map(Number);
if (positionals.length !== 2 || !values.output || minutes.length < 2 || minutes[0] !== 0 ||
    minutes.some((value, index) => !Number.isSafeInteger(value) || value > 90 || (index > 0 && value <= minutes[index - 1]))) {
  throw new Error("Usage: node diagnose-factories.mjs SAVE.zip world-plan.json --output REPORT.json [--minutes 0,5,10,20,30,40] [--districts ID,ID] [--track-traffic] [--inspect-stock ITEM,ITEM]");
}
const [source, worldFile] = positionals.map((path) => resolve(path));
const output = resolve(values.output);
if (output === source || output === worldFile) throw new Error("Use a separate report path.");
const world = JSON.parse(readFileSync(worldFile, "utf8"));
const requested = new Set(values.districts.split(","));
const districts = world.areas.filter(({ id }) => requested.has(id)).map(({ id, pad, yards = pad }) => ({
  id, pad, scope: {
    left: Math.min(pad.left, yards.left), right: Math.max(pad.right, yards.right),
    top: Math.min(pad.top, yards.top), bottom: Math.max(pad.bottom, yards.bottom),
  },
}));
if (!requested.size || districts.length !== requested.size) throw new Error("Choose valid world-plan district IDs.");
const reports = new Map();
const stops = world.stations.filter(({ district, mode }) => requested.has(district) && (mode === "load" || mode === "unload"));
const includes = ({ x, y }, { left, top, right, bottom }) => x >= left && x <= right && y >= top && y <= bottom;
const point = ({ x, y }) => x + "," + y;
for (const { source: from, destination: to } of world.materialLinks) {
  for (const port of [from, to]) {
    if (!port.module) continue;
    const district = districts.find(({ pad }) => includes(port.position, pad));
    if (!district) continue;
    const key = [district.id, port.module, port.role, port.item ?? port.fluid, point(port.position)].join("/");
    reports.set(key, { ...port, district: district.id, key });
  }
}
for (const row of stops) {
  const key = [row.district, row.label, point(row.port.position)].join("/");
  reports.set(key, { ...row.port, district: row.district, role: row.mode, key });
}
const inputSha256 = createHash("sha256").update(readFileSync(source)).digest("hex");
const script = readFileSync(new URL("./diagnose-factories.lua", import.meta.url), "utf8");
const fixture = { districts, minutes, stops, ports: [...reports.values()], trackTraffic: !!values["track-traffic"],
  inspectStock: values["inspect-stock"]?.split(",").filter(Boolean) ?? [], mapBlueprintSha256: world.blueprintSha256 };

withNativeWorkspace({ factorio: values.factorio }, ({ scratch, saves, proofs, run }) => {
  const archive = resolve(saves, "factory-sample.zip");
  copyFileSync(source, archive);
  const hash = () => createHash("sha256").update(readFileSync(source)).digest("hex");
  if (hash() !== inputSha256 || createHash("sha256").update(readFileSync(archive)).digest("hex") !== inputSha256) {
    throw new Error("Source save changed during copy.");
  }
  writeFileSync(resolve(scratch, "bootstrap.lua"), script);
  patchArchive(archive, "Attach", resolve(scratch, "original-control.lua"), scratch, writeFixture(scratch, "observe", fixture));
  const path = resolve(proofs, "factory-sample.json");
  run(["--test-save", archive, "--test-ticks", String(minutes.at(-1) * 3600 + 120)],
    "Native district production and flow diagnosis");
  const native = JSON.parse(readFileSync(path, "utf8"));
  if (hash() !== inputSha256) throw new Error("Source save changed during the probe.");
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify({ inputSha256, ...native }, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ output, inputSha256, samples: native.samples.length, ports: fixture.ports.length }));
});
