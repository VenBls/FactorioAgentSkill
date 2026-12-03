import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const scenario = "processing-cells";
const prefix = "factorio-processing-cells-";
const reportName = "cell-throughput.json";
const usage = "Usage: node examples/processing-cells/verify-cells.mjs <blueprint.txt> [--manifest FILE] [--report FILE] [--game base|space-age] [--warmup 5] [--minutes 6] [--inserter-capacity-level 0] [--flow-item NAME] [--stock-item NAME] [--exclusive-output] [--factorio PATH]";

function gameMinutes(value, option, minimum) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > 30) {
    throw new Error("--" + option + " must be a whole number of minutes from " + minimum + " to 30");
  }
  return number * 3600;
}

function quoteLua(value) {
  let delimiter = "";
  while (value.includes("]" + delimiter + "]")) delimiter += "=";
  return "[" + delimiter + "[" + value + "]" + delimiter + "]";
}

function loadCells(manifestPath, hash) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.blueprintSha256?.toLowerCase() !== hash) {
    throw new Error("Manifest SHA-256 does not match the exact blueprint file");
  }
  if (!Array.isArray(manifest.cells) || manifest.cells.length === 0) {
    throw new Error("Manifest must contain at least one cell");
  }
  const identifiers = new Set();
  const positions = new Set();
  return manifest.cells.map((cell, index) => {
    const id = String(cell.id ?? index + 1);
    if (identifiers.has(id)) throw new Error("Duplicate cell ID " + id);
    identifiers.add(id);
    if (!Array.isArray(cell.ports)) throw new Error("Cell has no ports: " + id);
    const ports = cell.ports.map(({ role, item, position, direction, itemsPerMinute, supplyPerMinute }) => {
      if (!["input", "output", "power"].includes(role) || !Number.isFinite(position?.x) || !Number.isFinite(position?.y)) {
        throw new Error("Cell " + id + " has an invalid port role or position");
      }
      const key = JSON.stringify([position.x, position.y]);
      if (positions.has(key)) throw new Error("Cells declare more than one port at " + key);
      positions.add(key);
      if (role === "power") return { role, position };
      const feed = supplyPerMinute ?? itemsPerMinute;
      if (typeof item !== "string" || !item || ![0, 4, 8, 12].includes(direction) ||
          !Number.isFinite(itemsPerMinute) || itemsPerMinute <= 0 ||
          (role === "input" && (!Number.isFinite(feed) || feed < itemsPerMinute))) {
        throw new Error("Cell " + id + " has invalid item, direction or rate for a belt port");
      }
      return { role, item, position, direction, itemsPerMinute, supplyPerMinute: feed };
    });
    if (!ports.some((port) => port.role === "input") ||
        ports.filter((port) => port.role === "output").length !== 1 ||
        ports.filter((port) => port.role === "power").length !== 1) {
      throw new Error("Cell " + id + " must have input ports, one product output and one power port");
    }
    return { id, ports };
  });
}

function main(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      manifest: { type: "string" },
      report: { type: "string" },
      game: { type: "string", default: "space-age" },
      warmup: { type: "string", default: "5" },
      minutes: { type: "string", default: "6" },
      "inserter-capacity-level": { type: "string", default: "0" },
      "flow-item": { type: "string", multiple: true, default: [] },
      "stock-item": { type: "string", multiple: true, default: [] },
      "exclusive-output": { type: "boolean", default: false },
      factorio: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1) throw new Error(usage);
  if (!["base", "space-age"].includes(values.game)) throw new Error("--game must be base or space-age");
  const blueprint = resolve(positionals[0]);
  const extensionless = join(dirname(blueprint), parse(blueprint).name);
  const manifest = resolve(values.manifest ?? extensionless + ".json");
  const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ??
    "D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe");
  const gameData = resolve(dirname(executable), "..", "..", "data");
  if (!existsSync(executable) || !existsSync(gameData)) throw new Error("Factorio installation not found at " + executable);

  const bytes = readFileSync(blueprint);
  const blueprintSha256 = createHash("sha256").update(bytes).digest("hex");
  const inserterCapacityLevel = Number(values["inserter-capacity-level"]);
  if (!Number.isInteger(inserterCapacityLevel) || inserterCapacityLevel < 0 || inserterCapacityLevel > 7) {
    throw new Error("--inserter-capacity-level must be an integer between 0 and 7");
  }
  const config = {
    cells: loadCells(manifest, blueprintSha256),
    warmupTicks: gameMinutes(values.warmup, "warmup", 0),
    measureTicks: gameMinutes(values.minutes, "minutes", 1),
    inserterCapacityLevel,
    flowItems: values["flow-item"],
    stockItems: values["stock-item"],
    exclusiveOutput: values["exclusive-output"],
  };
  const parent = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(parent, prefix));
  try {
    const scenarioDir = join(scratch, "scenarios", scenario);
    const modsDir = join(scratch, "mods");
    mkdirSync(scenarioDir, { recursive: true });
    mkdirSync(modsDir);
    const factorioConfig = join(scratch, "config.ini");
    const readData = gameData.replaceAll("\\", "/");
    const writeData = scratch.replaceAll("\\", "/");
    writeFileSync(factorioConfig, "[path]\nread-data=" + readData + "\nwrite-data=" + writeData + "\n");
    const mods = ["base", "quality", "elevated-rails", "recycler", "space-age"]
      .map((name) => ({ name, enabled: name === "base" || values.game === "space-age" }));
    writeFileSync(join(modsDir, "mod-list.json"), JSON.stringify({ mods }));
    copyFileSync(fileURLToPath(new URL("verify-cells.lua", import.meta.url)), join(scenarioDir, "control.lua"));
    writeFileSync(join(scenarioDir, "fixture.lua"), "return { blueprint=" + quoteLua(bytes.toString("utf8").trim()) +
      ", config=" + quoteLua(JSON.stringify(config)) + " }\n");
    const result = spawnSync(executable, [
      "--config", factorioConfig, "--mod-directory", modsDir, "--test-scenario", scenario,
      "--test-ticks", String(config.warmupTicks + config.measureTicks + 120),
    ], { cwd: scratch, windowsHide: true, encoding: "utf8", timeout: 120000 });
    if (result.error) throw result.error;
    const foundReport = join(scratch, "script-output", reportName);
    if (!existsSync(foundReport)) {
      const logFile = join(scratch, "factorio-current.log");
      const log = existsSync(logFile) ? readFileSync(logFile, "utf8") : result.stderr + result.stdout;
      throw new Error("Native scenario produced no report (exit " + result.status + ").\n" +
        log.trim().split(/\r?\n/).slice(-22).join("\n"));
    }
    const report = JSON.parse(readFileSync(foundReport, "utf8"));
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
    if (dirname(resolved) !== parent || !basename(resolved).startsWith(prefix)) {
      throw new Error("Refusing to delete an unexpected temporary path");
    }
    rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
