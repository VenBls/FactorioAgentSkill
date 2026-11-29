import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { patchArchive, withNativeWorkspace, writeFixture } from "../commission-save.mjs";

const textFile = (path) => readFileSync(path, "utf8");
const readJson = (path) => JSON.parse(textFile(path));
const sha256 = (content) => createHash("sha256").update(content).digest("hex");
const sourceFile = (path) => textFile(new URL(path, import.meta.url));

function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    output: { type: "string" }, report: { type: "string" }, factorio: { type: "string" },
    campus: { type: "string" },
    "keep-workdir": { type: "boolean" },
  } });
  if (positionals.length !== 3 || !values.output?.toLowerCase().endsWith(".zip") || !values.report) {
    throw new Error("Usage: node apply-mine.mjs SOURCE.zip PLAN.json BLUEPRINT.txt --output NEW.zip --report REPORT.json [--campus CAMPUS.json]");
  }
  const [source, planFile, blueprintFile] = positionals.map((path) => resolve(path));
  const output = resolve(values.output);
  const reportPath = resolve(values.report);
  if (output === reportPath || existsSync(output) || existsSync(reportPath)) {
    throw new Error("Choose new, distinct paths for the expanded ZIP and report");
  }
  const plan = readJson(planFile);
  const blueprint = textFile(blueprintFile).trim();
  if (!blueprint.startsWith("0") || plan.blueprintSha256 !== sha256(blueprint)) throw new Error("Mine blueprint does not match the plan");
  const campus = values.campus && readJson(resolve(values.campus));
  if (Boolean(campus) !== Boolean(plan.acid)) throw new Error("The uranium mine and nuclear campus must be attached together");
  if (campus) {
    campus.blueprint = textFile(resolve(dirname(values.campus), "campus.txt")).trim();
    if (campus.blueprintSha256 !== sha256(campus.blueprint)) throw new Error("Campus blueprint does not match its plan");
  }
  const auditTicks = campus ? 144000 : 25200;
  const spec = { plan, blueprint, campus: campus || undefined, auditTicks };
  const inputSha256 = sha256(readFileSync(source));
  withNativeWorkspace({ factorio: values.factorio, keepWorkdir: values["keep-workdir"] }, ({ scratch, saves, proofs, run }) => {
    const built = resolve(saves, basename(output));
    const stockControl = resolve(scratch, "stock-control.lua");
    copyFileSync(source, built);
    if (sha256(readFileSync(built)) !== inputSha256 || sha256(readFileSync(source)) !== inputSha256) {
      throw new Error("Source archive changed during copying");
    }
    const modules = [["construction", "../../native/build-world.lua"], ["fleet", "../fleet-launch.lua"]];
    if (campus) modules.push(["campus", "../nuclear/campus-world.lua"]);
    const bootstrap = modules
      .map(([name, path]) => "local " + name + " = (function()\n" + sourceFile(path) + "\nend)()\n").join("") +
      sourceFile("./mine-world.lua");
    writeFileSync(resolve(scratch, "bootstrap.lua"), bootstrap);
    patchArchive(built, "Attach", stockControl, scratch, writeFixture(scratch, "build", spec));
    run(["--test-save", built, "--test-arg", "inspect", "--test-ticks", "60"], "Source save inspection");
    const firstTick = readJson(resolve(proofs, "mine-inspect.json")).tick;
    run(["--load-game", built, "--until-tick", String(firstTick + 3)], "Native mine placement");
    const build = readJson(resolve(proofs, "mine-build.json"));
    if (!build.pass) throw new Error(build.error);
    patchArchive(built, "Restore", stockControl, scratch);
    run(["--benchmark", built, "--benchmark-ticks", "1"], "Stock Freeplay reopen");
    const test = resolve(saves, "audit-mine.zip");
    copyFileSync(built, test);
    patchArchive(test, "Attach", resolve(scratch, "audit-control.lua"), scratch, writeFixture(scratch, "audit", spec));
    const auditPath = resolve(proofs, "mine-audit.json");
    try {
      run(["--test-save", test, "--test-ticks", String(auditTicks + 120)], "Mine extraction and train readback");
    } catch (error) {
      if (existsSync(auditPath)) throw new Error(readJson(auditPath).error ?? error.message);
      throw error;
    }
    const audit = readJson(auditPath);
    if (!audit.pass || audit.tick <= build.tick) throw new Error("Expanded save did not pass native readback");
    const outputSha256 = sha256(readFileSync(built));
    mkdirSync(dirname(output), { recursive: true });
    mkdirSync(dirname(reportPath), { recursive: true });
    copyFileSync(built, output, constants.COPYFILE_EXCL);
    writeFileSync(reportPath, JSON.stringify({ pass: true, inputSha256, outputSha256,
      blueprintSha256: plan.blueprintSha256, campusSha256: campus?.blueprintSha256,
      plan: plan.id, nativeFreeplay: true, build, audit }, null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ output, reportPath, sha256: outputSha256, ...audit }));
  });
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
