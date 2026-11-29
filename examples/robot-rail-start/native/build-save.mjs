import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const prefix = "factorio-robot-rail-start-";
const saveName = "RobotRailStartBuilt";
const usage = "Usage: node examples/robot-rail-start/native/build-save.mjs <fixture.json> --output FILE.zip [--report FILE] [--factorio PATH] [--timeout SECONDS] [--keep-workdir]";
const nativeFile = (name) => fileURLToPath(new URL(name, import.meta.url));

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadFixture(path) {
  const spec = readJson(path);
  if (!Number.isInteger(spec.seed) || spec.seed < 0 || spec.seed > 4294967295) {
    throw new Error("Fixture seed must be a Factorio uint32");
  }
  if (!Number.isFinite(spec.armor?.position?.x) || !Number.isFinite(spec.armor?.position?.y)) {
    throw new Error("Fixture must place the armor chest with armor.position");
  }
  if (spec.resources?.length) throw new Error("The new world uses native default resource generation");
  spec.blueprints = (spec.blueprints ?? []).map((asset, index) => {
    const id = asset.id ?? "blueprint-" + (index + 1);
    const blueprint = (asset.blueprint ?? (asset.path && readFileSync(resolve(dirname(path), asset.path), "utf8")))?.trim();
    if (!blueprint?.startsWith("0")) throw new Error("Missing blueprint string for " + id);
    if (!Number.isFinite(asset.position?.x) || !Number.isFinite(asset.position?.y)) {
      throw new Error("Missing native placement position for " + id);
    }
    return { ...asset, id, blueprint };
  });
  return spec;
}

function quoteLua(value) {
  let padding = "";
  while (value.includes("]" + padding + "]")) padding += "=";
  return "[" + padding + "[" + value + "]" + padding + "]";
}

function lastLines(value) {
  return value.trim().split(/\r?\n/).slice(-20).join("\n");
}

function direct(exec, args, options, label) {
  const result = spawnSync(exec, args, { ...options, encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(label + " failed (exit " + result.status + ").\n" + lastLines(result.stdout + result.stderr));
  }
  return result.stdout;
}

function patchSave(archive, mode, sourceControl, payload, cwd) {
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", nativeFile("patch-save.ps1"),
    "-Archive", archive, "-Mode", mode, "-OriginalControl", sourceControl];
  if (payload) args.push("-Bootstrap", nativeFile("build-world.lua"), "-Fixture", payload);
  direct("powershell.exe", args, { cwd, timeout: 30000 }, "Factorio save ZIP " + mode);
}

function saveFromLocalServer(executable, args, scratch, savePath, proofPath, timeout) {
  return new Promise((answer, reject) => {
    const child = spawn(executable, args, { cwd: scratch, windowsHide: true });
    let log = "";
    let failed;
    let done = false;
    const append = (data) => { log += data; };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const poll = setInterval(() => {
      if (!existsSync(proofPath)) return;
      let proof;
      try {
        proof = readJson(proofPath);
      } catch {
        return;
      }
      if (proof.error) {
        failed = new Error("World construction failed. " + proof.error);
        child.kill();
      } else if (log.includes("Saving finished") && existsSync(savePath)) {
        done = true;
        child.kill();
      }
    }, 250);
    const deadline = setTimeout(() => {
      failed = new Error("Timed out waiting for the native save.\n" + lastLines(log));
      child.kill();
    }, timeout);
    child.once("error", (error) => { failed = error; });
    child.once("close", (code) => {
      clearInterval(poll);
      clearTimeout(deadline);
      if (!failed && !done && existsSync(proofPath)) {
        const proof = readJson(proofPath);
        if (proof.error) failed = new Error("World construction failed. " + proof.error);
      }
      if (failed) reject(failed);
      else if (!done) reject(new Error("Native build server exited before saving (exit " + code + ").\n" + lastLines(log)));
      else answer(readJson(proofPath));
    });
  });
}

async function main(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      output: { type: "string" }, report: { type: "string" }, factorio: { type: "string" },
      timeout: { type: "string", default: "180" }, "keep-workdir": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return console.log(usage);
  if (positionals.length !== 1 || !values.output || extname(values.output).toLowerCase() !== ".zip") {
    throw new Error(usage);
  }
  const timeout = Number(values.timeout) * 1000;
  if (!Number.isFinite(timeout) || timeout < 10000 || timeout > 900000) throw new Error("--timeout must be 10 to 900 seconds");
  const fixture = loadFixture(resolve(positionals[0]));
  const output = resolve(values.output);
  const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ??
    "D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe");
  const gameData = resolve(dirname(executable), "..", "..", "data");
  if (!existsSync(executable) || !existsSync(gameData)) throw new Error("Factorio installation not found at " + executable);

  const parent = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(parent, prefix));
  try {
    const saves = join(scratch, "saves");
    const mods = join(scratch, "mods");
    mkdirSync(saves);
    mkdirSync(mods);
    const cliConfig = join(scratch, "config.ini");
    const dataPath = (p) => p.replaceAll("\\", "/");
    writeFileSync(cliConfig, "[path]\nread-data=" + dataPath(gameData) + "\nwrite-data=" + dataPath(scratch) + "\n");
    const enabled = ["base", "quality", "elevated-rails", "recycler", "space-age"].map((name) => ({ name, enabled: true }));
    writeFileSync(join(mods, "mod-list.json"), JSON.stringify({ mods: enabled }));
    const mapGen = join(scratch, "map-gen.json");
    writeFileSync(mapGen, JSON.stringify({ peaceful_mode: true }));
    const engineArgs = ["--config", cliConfig, "--mod-directory", mods];
    const engine = (options, label) => direct(executable, [...engineArgs, ...options], { cwd: scratch, timeout }, label);
    const raw = join(saves, "raw.zip");
    engine(["--create", raw, "--map-gen-settings", mapGen, "--map-gen-seed", String(fixture.seed)], "Default Nauvis generation");
    const sourceControl = join(scratch, "original-control.lua");
    const buildPayload = join(scratch, "build-fixture.lua");
    writeFileSync(buildPayload, "return {mode='build',saveName='" + saveName + "',data=" + quoteLua(JSON.stringify(fixture)) + "}\n");
    patchSave(raw, "Attach", sourceControl, buildPayload, scratch);
    const serverSettingsPath = join(scratch, "server-settings.json");
    const serverSettings = readJson(join(gameData, "server-settings.example.json"));
    Object.assign(serverSettings, {
      name: "Local Factorio save builder", visibility: { public: false, lan: false },
      require_user_verification: false, auto_pause: false, autosave_interval: 0,
    });
    writeFileSync(serverSettingsPath, JSON.stringify(serverSettings));
    const built = join(saves, saveName + ".zip");
    const proofs = join(scratch, "script-output");
    const buildReport = await saveFromLocalServer(executable, [
      ...engineArgs, "--start-server", raw, "--bind", "127.0.0.1", "--port", "0", "--server-settings", serverSettingsPath,
    ], scratch, built, join(proofs, "robot-rail-build.json"), timeout);
    patchSave(built, "Restore", sourceControl, undefined, scratch);
    engine(["--benchmark", built, "--benchmark-ticks", "1"], "Vanilla save reopen");

    const auditCopy = join(saves, "audit.zip");
    copyFileSync(built, auditCopy);
    const auditPayload = join(scratch, "audit-fixture.lua");
    const powerAuditTicks = (fixture.powerAudit?.length || fixture.logisticsAudit || fixture.fleet) ? (fixture.powerAuditTicks ?? 60) : 0;
    const auditData = { seed: fixture.seed, armor: fixture.armor, spawn: buildReport.spawn,
      entities: buildReport.entities, blueprints: buildReport.blueprints,
      researched: buildReport.researched, enabledRecipes: buildReport.enabledRecipes, railAudit: fixture.railAudit,
      fluids: fixture.fluids, powerAudit: fixture.powerAudit, powerAuditTicks,
      expectedPowerNetworks: fixture.expectedPowerNetworks, expectedWorkingWaterSources: fixture.expectedWorkingWaterSources,
      logisticsAudit: fixture.logisticsAudit, fleet: fixture.fleet,
      worldWires: fixture.worldWires, materialAudit: fixture.materialAudit };
    writeFileSync(auditPayload, "return {mode='audit',data=" + quoteLua(JSON.stringify(auditData)) + "}\n");
    patchSave(auditCopy, "Attach", join(scratch, "audit-control.lua"), auditPayload, scratch);
    const auditFile = join(proofs, "robot-rail-audit.json");
    try {
      engine(["--test-save", auditCopy, "--test-ticks", String(powerAuditTicks + 60)], "Reopened save readback");
    } catch (error) {
      if (existsSync(auditFile)) throw new Error("Saved world readback failed. " + readJson(auditFile).error);
      throw error;
    }
    const audit = readJson(auditFile);
    if (!audit.pass) throw new Error("Saved world did not pass native readback");
    const report = { engineVersion: buildReport.engineVersion, save: output,
      sha256: createHash("sha256").update(readFileSync(built)).digest("hex"),
      nativeFreeplay: true, build: buildReport, reopen: audit };
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(built, output);
    const reportText = JSON.stringify(report, null, 2) + "\n";
    if (values.report) {
      const reportFile = resolve(values.report);
      mkdirSync(dirname(reportFile), { recursive: true });
      writeFileSync(reportFile, reportText);
    }
    process.stdout.write(reportText);
  } finally {
    if (values["keep-workdir"]) {
      console.error("Native work directory: " + scratch);
    } else {
      const checked = realpathSync(scratch);
      if (dirname(checked) !== parent || !basename(checked).startsWith(prefix)) throw new Error("Unexpected native work directory");
      rmSync(checked, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
