import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const usage = "Usage: node commission-save.mjs SOURCE.zip --output NEW.zip --report REPORT.json [--factorio PATH] [--keep-workdir]";
const prefix = "factorio-commission-";
const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const lastLines = (log) => log.trim().split(/\r?\n/).slice(-18).join("\n");

export function nativeProcess(command, args, cwd, label) {
  const result = spawnSync(command, args, { cwd, windowsHide: true, encoding: "utf8", timeout: 300_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(label + " failed.\n" + lastLines(result.stdout + result.stderr));
}

export function patchArchive(archive, mode, originalControl, scratch, payload) {
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    here("../native/patch-save.ps1"), "-Archive", archive, "-Mode", mode, "-OriginalControl", originalControl];
  if (payload) args.push("-Bootstrap", join(scratch, "bootstrap.lua"), "-Fixture", payload);
  nativeProcess("powershell.exe", args, scratch, "Save ZIP " + mode);
}

export function writeFixture(scratch, mode, spec) {
  const path = join(scratch, mode + "-fixture.lua");
  const json = JSON.stringify({ ...spec, mode });
  let bracket = "=";
  while (json.includes("]" + bracket + "]")) bracket += "=";
  writeFileSync(path, "return [" + bracket + "[" + json + "]" + bracket + "]\n");
  return path;
}

export function withNativeWorkspace({ factorio, keepWorkdir }, useWorkspace) {
  const executable = resolve(factorio ?? process.env.FACTORIO_EXE ??
    "D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe");
  const gameData = resolve(dirname(executable), "..", "..", "data");
  if (!existsSync(executable) || !existsSync(gameData)) throw new Error("Factorio installation missing at " + executable);
  const parent = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(parent, prefix));
  try {
    const saves = join(scratch, "saves");
    const mods = join(scratch, "mods");
    const config = join(scratch, "config.ini");
    const proofs = join(scratch, "script-output");
    const engineArgs = ["--config", config, "--mod-directory", mods, "--disable-audio"];
    const dataPath = (path) => path.replaceAll("\\", "/");
    mkdirSync(saves);
    mkdirSync(mods);
    writeFileSync(config, "[path]\nread-data=" + dataPath(gameData) + "\nwrite-data=" + dataPath(scratch) + "\n");
    const enabled = ["base", "quality", "elevated-rails", "recycler", "space-age"].map((name) => ({ name, enabled: true }));
    writeFileSync(join(mods, "mod-list.json"), JSON.stringify({ mods: enabled }));
    const run = (args, label) => nativeProcess(executable, [...engineArgs, ...args], scratch, label);
    return useWorkspace({ scratch, saves, proofs, run });
  } finally {
    if (keepWorkdir) {
      console.error("Commissioning work directory " + scratch);
    } else {
      const checked = realpathSync(scratch);
      if (dirname(checked) !== parent || !basename(checked).startsWith(prefix)) throw new Error("Unexpected commissioning directory");
      rmSync(checked, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}

function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    output: { type: "string" }, report: { type: "string" }, factorio: { type: "string" },
    "keep-workdir": { type: "boolean" }, help: { type: "boolean", short: "h" },
  } });
  if (values.help) return console.log(usage);
  if (positionals.length !== 1 || !values.output?.toLowerCase().endsWith(".zip") || !values.report) {
    throw new Error(usage);
  }
  const source = resolve(positionals[0]);
  const output = resolve(values.output);
  const reportPath = resolve(values.report);
  if (output === reportPath || existsSync(output) || existsSync(reportPath)) {
    throw new Error("Choose new, distinct paths for the commissioned ZIP and report");
  }
  const inputSha256 = sha256(source);
  const plan = readJson(here("quota-plan.json"));
  plan.targetPlayerName = "VenBls";
  plan.forceName = "player";
  const spec = { plan, surface: "nauvis", force: plan.forceName, trainCount: 45, groupCount: 32,
    batchSize: 3, batchSpacing: 180, quietTicks: 180, mallOrigin: { x: -904, y: 250 },
    armorChest: { x: -895.5, y: 306.5 }, nestRadius: 64, unitRadius: 12,
    loadingSites: readJson(here("loading-sites.json")).stops, fuel: { loadingStacks: 2, steamReserve: 21600 } };
  withNativeWorkspace({ factorio: values.factorio, keepWorkdir: values["keep-workdir"] }, ({ scratch, saves, proofs, run }) => {
    const original = join(scratch, "original-control.lua");
    const modules = [["fleet", "fleet-launch.lua"], ["profile", "player-logistics.lua"], ["loading", "fleet-loading.lua"]];
    const bootstrap = modules.map(([name, file]) => "local " + name + " = (function()\n" +
      readFileSync(here(file), "utf8") + "\nend)()\n").join("") + readFileSync(here("commission-world.lua"), "utf8");
    writeFileSync(join(scratch, "bootstrap.lua"), bootstrap);
    const built = join(saves, basename(output));
    copyFileSync(source, built);
    if (sha256(built) !== inputSha256 || sha256(source) !== inputSha256) throw new Error("The source save changed during copying");
    patchArchive(built, "Attach", original, scratch, writeFixture(scratch, "build", spec));
    run(["--test-save", built, "--test-arg", "inspect", "--test-ticks", "60"], "Source state readback");
    const initial = readJson(join(proofs, "commission-inspect.json"));
    if (!initial.pass) throw new Error(initial.error ?? "Source state readback failed");
    const endTick = initial.tick + (Math.ceil(spec.trainCount / spec.batchSize) - 1) * spec.batchSpacing + spec.quietTicks;
    // The native single-player runner saves back to the disposable copy at the target tick.
    run(["--load-game", built, "--until-tick", String(endTick + 1)], "Native save commissioning");
    const build = readJson(join(proofs, "commission-build.json"));
    if (!build.pass || build.savedTick !== endTick) throw new Error(build.error ?? "Unexpected commissioning tick");
    patchArchive(built, "Restore", original, scratch);
    run(["--benchmark", built, "--benchmark-ticks", "1"], "Stock Freeplay reopen");
    const auditCopy = join(saves, "audit.zip");
    const auditProof = join(proofs, "commission-audit.json");
    copyFileSync(built, auditCopy);
    patchArchive(auditCopy, "Attach", join(scratch, "audit-control.lua"), scratch, writeFixture(scratch, "audit", spec));
    try {
      run(["--test-save", auditCopy, "--test-ticks", "60"], "Commissioning readback");
    } catch (error) {
      if (existsSync(auditProof)) throw new Error(readJson(auditProof).error ?? error.message);
      throw error;
    }
    const reopen = readJson(auditProof);
    if (!reopen.pass || reopen.tick <= build.savedTick) throw new Error("Native readback test did not pass");
    const digest = sha256(built);
    const report = { pass: true, engineVersion: build.engineVersion, inputSha256, saveSha256: digest,
      nativeFreeplay: true, build, reopen };
    mkdirSync(dirname(output), { recursive: true });
    mkdirSync(dirname(reportPath), { recursive: true });
    copyFileSync(built, output, constants.COPYFILE_EXCL);
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ output, reportPath, sha256: digest, fleet: reopen.fleet,
      removed: build.clearance.matched, player: reopen.player.player, armor: reopen.armor }));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
