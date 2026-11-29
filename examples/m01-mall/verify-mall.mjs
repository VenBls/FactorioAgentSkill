import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const scenario = "m01-mall";
const prefix = "factorio-m01-mall-";
const usage = "Usage: node examples/m01-mall/verify-mall.mjs <blueprint.txt> [--manifest FILE] [--report FILE] [--game base|space-age] [--minutes 60] [--quota ITEM] [--block ITEM] [--factorio PATH]";
const materials = ["coal", "copper-plate", "iron-plate", "steel-plate", "stone"];

function quoteLua(value) {
  let delimiter = "";
  while (value.includes("]" + delimiter + "]")) delimiter += "=";
  return "[" + delimiter + "[" + value + "]" + delimiter + "]";
}

function readManifest(path, hash, quotaOption, blockOption) {
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  if (manifest.blueprintSha256?.toLowerCase() !== hash) throw new Error("Manifest SHA-256 does not match the exact blueprint file");
  const position = ({ position }) => Number.isFinite(position?.x) && Number.isFinite(position?.y);
  const { ports, outputs, controls, manualInputs = [] } = manifest;
  if (!Array.isArray(ports) || !ports.every(position) ||
      ports.filter(port => port.role === "power").length !== 1) throw new Error("Manifest is missing the mall inputs or power port");
  const inputs = ports.filter(port => port.role === "input");
  if (inputs.map(port => port.item).sort().join(",") !== materials.join(",") ||
      inputs.some(port => ![0, 4, 8, 12].includes(port.direction) ||
        (port.itemsPerMinute != null && !(port.itemsPerMinute > 0)))) {
    throw new Error("Manifest must define exactly the five coal, stone and metal plate input belts");
  }
  if (!Array.isArray(outputs) || outputs.length < 2 || !outputs.every(position) ||
      outputs.some(({ item }) => typeof item !== "string" || !item) ||
      new Set(outputs.map(({ item }) => item)).size !== outputs.length ||
      new Set(outputs.map(({ position }) => JSON.stringify([position.x, position.y]))).size !== outputs.length) {
    throw new Error("Manifest must assign a distinct steel chest to each output");
  }
  if (!Array.isArray(controls) || !controls.every(position) ||
      controls.flatMap(control => control.items).sort().join(",") !== outputs.map(({ item }) => item).sort().join(",")) {
    throw new Error("Manifest must assign each output to a stack quota control");
  }
  const manualItems = outputs.filter(({ manual }) => manual).map(({ item }) => item).sort();
  if (!Array.isArray(manualInputs) || !manualInputs.every(position) ||
      manualInputs.some(({ item, perCraft }) => item !== "wood" || !Number.isInteger(perCraft) || perCraft < 1) ||
      manualInputs.map(({ feeds }) => feeds).sort().join(",") !== manualItems.join(",")) {
    throw new Error("Each optional manual output must declare its hand-fed wood chest");
  }
  const automatic = outputs.filter(({ manual }) => !manual).map(({ item }) => item);
  const quotaItem = quotaOption ?? (automatic.includes("pipe") ? "pipe" : automatic[0]);
  const blockedItem = blockOption ?? (automatic.includes("steel-chest") && quotaItem !== "steel-chest" ?
    "steel-chest" : automatic.find(item => item !== quotaItem));
  if (!automatic.includes(quotaItem) || !automatic.includes(blockedItem)) {
    throw new Error("Quota and blocked items must match declared automatic outputs");
  }
  const restockItem = automatic.includes("rail") && blockedItem !== "rail" ? "rail" :
    automatic.find(item => item !== blockedItem);
  if (!restockItem) throw new Error("The blocked fixture needs another automatic output for the restock check");
  return { ports, outputs, controls, manualInputs, reader: manifest.reader, quotaItem, blockedItem, restockItem };
}

function main(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      manifest: { type: "string" }, report: { type: "string" },
      game: { type: "string", default: "space-age" }, minutes: { type: "string", default: "60" },
      quota: { type: "string" }, block: { type: "string" }, factorio: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return console.log(usage);
  if (positionals.length !== 1) throw new Error(usage);
  if (!["base", "space-age"].includes(values.game)) throw new Error("--game must be base or space-age");
  const minutes = Number(values.minutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) throw new Error("--minutes must be a whole number between 1 and 120");
  const blueprint = resolve(positionals[0]);
  const manifest = resolve(values.manifest ?? join(dirname(blueprint), parse(blueprint).name + ".json"));
  const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ??
    "D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe");
  const gameData = resolve(dirname(executable), "..", "..", "data");
  if (!existsSync(executable) || !existsSync(gameData)) throw new Error("Factorio installation not found at " + executable);
  const bytes = readFileSync(blueprint);
  const blueprintSha256 = createHash("sha256").update(bytes).digest("hex");
  const config = { ...readManifest(manifest, blueprintSha256, values.quota, values.block), durationTicks: 3600 * minutes };
  const parent = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(parent, prefix));
  try {
    const scenarioDir = join(scratch, "scenarios", scenario);
    const modsDir = join(scratch, "mods");
    mkdirSync(scenarioDir, { recursive: true });
    mkdirSync(modsDir, { recursive: true });
    const factorioConfig = join(scratch, "config.ini");
    const asConfigPath = (path) => path.replaceAll("\\", "/");
    writeFileSync(factorioConfig, "[path]\nread-data=" + asConfigPath(gameData) + "\nwrite-data=" + asConfigPath(scratch) + "\n");
    const mods = ["base", "quality", "elevated-rails", "recycler", "space-age"]
      .map((name) => ({ name, enabled: name === "base" || values.game === "space-age" }));
    writeFileSync(join(modsDir, "mod-list.json"), JSON.stringify({ mods }));
    copyFileSync(fileURLToPath(new URL("verify-mall.lua", import.meta.url)), join(scenarioDir, "control.lua"));
    writeFileSync(join(scenarioDir, "fixture.lua"), "return { blueprint=" + quoteLua(bytes.toString("utf8").trim()) +
      ", config=" + quoteLua(JSON.stringify(config)) + " }\n");
    const result = spawnSync(executable, [
      "--config", factorioConfig, "--mod-directory", modsDir, "--test-scenario", scenario,
      "--test-ticks", String(config.durationTicks + 120),
    ], { cwd: scratch, windowsHide: true, encoding: "utf8", timeout: Math.max(240000, 4000 * minutes) });
    if (result.error) throw result.error;
    const reportName = join(scratch, "script-output", "mall-native.json");
    if (!existsSync(reportName)) {
      const logFile = join(scratch, "factorio-current.log");
      const log = existsSync(logFile) ? readFileSync(logFile, "utf8") : result.stderr + result.stdout;
      throw new Error("Native scenario produced no report (exit " + result.status + ").\n" +
        log.trim().split(/\r?\n/).slice(-22).join("\n"));
    }
    const report = JSON.parse(readFileSync(reportName, "utf8"));
    report.blueprintSha256 = blueprintSha256;
    const output = JSON.stringify(report, null, 2) + "\n";
    if (values.report) {
      const path = resolve(values.report);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, output);
    }
    process.stdout.write(output);
    if (!report.pass || result.status !== 0) process.exitCode = 1;
  } finally {
    const resolved = realpathSync(scratch);
    if (dirname(resolved) !== parent || !basename(resolved).startsWith(prefix)) throw new Error("Unexpected temporary path");
    rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
