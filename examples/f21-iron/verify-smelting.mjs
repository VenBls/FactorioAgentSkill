import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const prefix = "factorio-f21-";
const scenario = "smelting";
const reportName = "smelting-throughput.json";
const usage = "Usage: node examples/f21-iron/verify-smelting.mjs <blueprint.txt> [--offset x,y] [--cells 1|2] [--game base|space-age] [--report file] [--target 1800] [--warmup 3] [--minutes 5] [--factorio PATH]";

function positive(value, label, minimum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum) throw new Error(label + " must be at least " + minimum);
  return parsed;
}

function parseOptions(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      factorio: { type:"string" },
      game: { type:"string", default:"base" },
      cells: { type:"string", default:"2" },
      offset: { type:"string", default:"0,0" },
      target: { type:"string", default:"1800" },
      warmup: { type:"string", default:"3" },
      minutes: { type:"string", default:"5" },
      report: { type:"string" },
      help: { type:"boolean", short:"h" }
    }
  });
  if (values.help) return null;
  if (positionals.length !== 1) throw new Error(usage);
  if (!["base", "space-age"].includes(values.game)) throw new Error("--game must be base or space-age");
  if (!['1','2'].includes(values.cells)) throw new Error('--cells must be 1 or 2');
  const offsets = values.offset.split(",");
  if (offsets.length !== 2 || offsets.some((part) => !/^-?\d+$/.test(part.trim()))) {
    throw new Error("--offset must contain two integers, e.g. --offset 0,24");
  }
  const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE
    ?? "D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe");
  return {
    blueprint: resolve(positionals[0]),
    game: values.game,
    cells: Number(values.cells),
    executable,
    targetPerCell: positive(values.target, "--target", 1),
    warmupTicks: Math.round(positive(values.warmup, "--warmup", 0)*3600),
    measureTicks: Math.round(positive(values.minutes, "--minutes", 1)*3600),
    offset: {x:Number(offsets[0]),y:Number(offsets[1])},
    report: values.report && resolve(values.report),
  };
}

function quoteLua(string) {
  let equals = "";
  while (string.includes("]" + equals + "]")) equals += "=";
  return "[" + equals + "[" + string + "]" + equals + "]";
}

function main(args) {
  const options = parseOptions(args);
  if (!options) {
    console.log(usage);
    return;
  }
  const { blueprint, executable, game, report, ...config } = options;
  if (!existsSync(executable)) throw new Error("Factorio executable not found: " + executable);
  const gameData = resolve(dirname(executable), "..", "..", "data");
  const bytes = readFileSync(blueprint);
  const source = bytes.toString("utf8").trim();
  const parent = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(parent, prefix));
  try {
    const scenarioDir = join(scratch, "scenarios", scenario);
    const modsDir = join(scratch, "mods");
    mkdirSync(scenarioDir, {recursive:true});
    mkdirSync(modsDir, {recursive:true});
    const factorioConfig = join(scratch, "config.ini");
    const readData = gameData.replaceAll("\\", "/");
    const writeData = scratch.replaceAll("\\", "/");
    writeFileSync(factorioConfig, "[path]\nread-data=" + readData + "\nwrite-data=" + writeData + "\n");
    const mods = ["base","quality","elevated-rails","recycler","space-age"]
      .map((name) => ({ name, enabled: name === "base" || game === "space-age" }));
    writeFileSync(join(modsDir, "mod-list.json"), JSON.stringify({mods}));
    copyFileSync(fileURLToPath(new URL("verify-smelting.lua",import.meta.url)),join(scenarioDir,"control.lua"));
    writeFileSync(join(scenarioDir, "fixture.lua"),
      "return {blueprint=" + quoteLua(source) + ",config=" + quoteLua(JSON.stringify(config)) + "}\n");
    const result = spawnSync(executable, [
      "--config", factorioConfig, "--mod-directory", modsDir,
      "--test-scenario", scenario, "--test-ticks", String(config.measureTicks+config.warmupTicks+240)
    ], { cwd:scratch, windowsHide:true, encoding:"utf8", timeout:60000 });
    if (result.error) throw result.error;
    const foundReport = join(scratch, "script-output",reportName);
    if (!existsSync(foundReport)) {
      const lastLog = (result.stderr + result.stdout).trim().split(/\r?\n/).slice(-15).join("\n");
      throw new Error("Native scenario produced no report (exit " + result.status + ").\n" + lastLog);
    }
    const testReport = JSON.parse(readFileSync(foundReport,"utf8"));
    testReport.blueprintSha256 = createHash("sha256").update(bytes).digest("hex");
    const output = JSON.stringify(testReport,null,2)+"\n";
    if (report) {
      mkdirSync(dirname(report), {recursive:true});
      writeFileSync(report,output);
    }
    process.stdout.write(output);
    if (!testReport.pass || result.status !== 0) process.exitCode = 1;
  } finally {
    const resolved = realpathSync(scratch);
    if (dirname(resolved) !== parent || !basename(resolved).startsWith(prefix)) {
      throw new Error("Refusing to delete an unexpected temporary path");
    }
    rmSync(resolved, {recursive:true, force:true, maxRetries:3, retryDelay:100});
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
