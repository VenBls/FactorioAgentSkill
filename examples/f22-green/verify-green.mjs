import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const prefix = "factorio-train-throughput-";
const scenario = "train-throughput";
const reportName = "train-throughput.json";
const greenProfile = {
  stages: [
    { role: "iron", name: "铁板入料", item: "iron-plate" },
    { role: "copper", name: "铜板入料", item: "copper-plate" },
    { role: "green", name: "绿板出料", item: "electronic-circuit" },
  ],
  enabledRecipes: ["copper-cable", "electronic-circuit"],
  targetPerMinute: 1200,
};

function wholeNumber(value, name, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error("--" + name + " must be an integer from " + minimum + " to " + maximum);
  }
  return parsed;
}

function quoteLua(string) {
  let equals = "";
  while (string.includes("]" + equals + "]")) equals += "=";
  return "[" + equals + "[" + string + "]" + equals + "]";
}

function loadInterfaces(path, blueprintSha256, stages) {
  const manifest = JSON.parse(readFileSync(resolve(path), "utf8"));
  if (manifest.blueprintSha256 && manifest.blueprintSha256.toLowerCase() !== blueprintSha256) {
    throw new Error("Interfaces manifest SHA-256 does not match the blueprint");
  }
  const { entry, exit } = manifest.railPorts ?? {};
  const hasPosition = (point) => Number.isFinite(point?.x) && Number.isFinite(point?.y);
  if (!hasPosition(entry) || !hasPosition(exit) || entry.y !== exit.y || entry.x >= exit.x) {
    throw new Error("Interfaces manifest does not declare west and east rail ports on one row");
  }
  if (!Array.isArray(manifest.stationDeck)) throw new Error("Interfaces manifest is missing stationDeck");
  const stations = stages.map(({ name }) => {
    const spec = manifest.stationDeck.find(({ label }) => label === name);
    if (!hasPosition(spec?.station) || !Number.isFinite(spec.trackY)) {
      throw new Error("Interfaces manifest has no usable stop and track for " + name);
    }
    return { position: spec.station, trackY: spec.trackY };
  });
  return { entry, exit, stations };
}

function main(args, { command, profile, profiles }) {
  const profileNames = profiles && Object.keys(profiles).join("|");
  const usage = "Usage: node " + command + " <blueprint.txt>" + (profiles ? " --profile " + profileNames : "") +
    " [--interfaces FILE] [--game base|space-age] [--report FILE] [--warmup 8] [--minutes N] [--reserve 2] [--target ITEMS_PER_MINUTE] [--factorio PATH]";
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      factorio: { type: "string" },
      game: { type: "string", default: "space-age" },
      report: { type: "string" },
      interfaces: { type: "string" },
      warmup: { type: "string", default: "8" },
      minutes: { type: "string" },
      reserve: { type: "string", default: "2" },
      target: { type: "string" },
      help: { type: "boolean", short: "h" },
      ...(profiles && { profile: { type: "string" } }),
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1) throw new Error(usage);
  if (!["base", "space-age"].includes(values.game)) throw new Error("--game must be base or space-age");
  if (profiles) {
    if (!Object.hasOwn(profiles, values.profile)) throw new Error("--profile must be " + profileNames);
    profile = profiles[values.profile];
  }
  const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ??
    "D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe");
  const gameData = resolve(dirname(executable), "..", "..", "data");
  if (!existsSync(executable) || !existsSync(gameData)) throw new Error("Factorio installation not found at " + executable);

  const bytes = readFileSync(resolve(positionals[0]));
  const blueprintSha256 = createHash("sha256").update(bytes).digest("hex");
  const config = {
    ...profile,
    warmupTicks: 3600 * wholeNumber(values.warmup, "warmup", 1, 30),
    measureTicks: 3600 * wholeNumber(values.minutes ?? profile.measureMinutes ?? 5, "minutes", 1, 30),
    reserveTicks: 3600 * wholeNumber(values.reserve, "reserve", 1, 30),
    targetPerMinute: wholeNumber(values.target ?? profile.targetPerMinute, "target", 1, 100000),
    interfaces: values.interfaces && loadInterfaces(values.interfaces, blueprintSha256, profile.stages),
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
    copyFileSync(fileURLToPath(new URL("verify-green.lua", import.meta.url)), join(scenarioDir, "control.lua"));
    writeFileSync(join(scenarioDir, "fixture.lua"), "return { blueprint=" + quoteLua(bytes.toString("utf8").trim()) +
      ", config=" + quoteLua(JSON.stringify(config)) + " }\n");
    const testTicks = config.warmupTicks + config.measureTicks + config.reserveTicks + 30000;
    const result = spawnSync(executable, [
      "--config", factorioConfig, "--mod-directory", modsDir, "--test-scenario", scenario,
      "--test-ticks", String(testTicks),
    ], { cwd: scratch, windowsHide: true, encoding: "utf8", timeout: 180000 });
    if (result.error) throw result.error;
    const foundReport = join(scratch, "script-output", reportName);
    if (!existsSync(foundReport)) {
      const logFile = join(scratch, "factorio-current.log");
      const engineLog = existsSync(logFile) ? readFileSync(logFile, "utf8") : result.stderr + result.stdout;
      throw new Error("Native scenario produced no report (exit " + result.status + ").\n" +
        engineLog.trim().split(/\r?\n/).slice(-24).join("\n"));
    }
    const nativeReport = JSON.parse(readFileSync(foundReport, "utf8"));
    nativeReport.blueprintSha256 = blueprintSha256;
    const output = JSON.stringify(nativeReport, null, 2) + "\n";
    if (values.report) {
      const report = resolve(values.report);
      mkdirSync(dirname(report), { recursive: true });
      writeFileSync(report, output);
    }
    process.stdout.write(output);
    if (!nativeReport.pass || result.status !== 0) process.exitCode = 1;
  } finally {
    const resolved = realpathSync(scratch);
    if (dirname(resolved) !== parent || !basename(resolved).startsWith(prefix)) {
      throw new Error("Refusing to delete an unexpected temporary path");
    }
    rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

export function runTrainThroughput(args, configuration) {
  try {
    main(args, configuration);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  runTrainThroughput(process.argv.slice(2), {
    command: "examples/f22-green/verify-green.mjs",
    profile: greenProfile,
  });
}
