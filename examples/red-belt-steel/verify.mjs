import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const redBelt = "fast-transport-belt";
const redBeltRate = 1800;
const oreEquivalents = { "iron-ore": 1, "iron-plate": 1, "steel-plate": 5 };
const usage = "Usage: node examples/red-belt-steel/verify.mjs <blueprint.txt> [--manifest FILE] [--report FILE] [--warmup 10] [--minutes 6] [--factorio PATH]";
const verifier = fileURLToPath(new URL("../processing-cells/verify-cells.mjs", import.meta.url));

function checkPortsAndOutput(cells) {
  return cells.map((cell) => {
    const orePorts = cell.inputs.filter(({ item }) => item === "iron-ore");
    const coalPorts = cell.inputs.filter(({ item }) => item === "coal");
    return {
      id: cell.id,
      declaredInputs: cell.inputs.length === 6 && orePorts.length === 5 && coalPorts.length === 1 &&
        cell.inputs.every(({ belt }) => belt === redBelt) &&
        orePorts.every(({ ratedPerGameMinute }) => ratedPerGameMinute === redBeltRate),
      fullOreInput: orePorts.length === 5 && orePorts.every(({ acceptedPerLanePerGameMinute }) =>
        acceptedPerLanePerGameMinute.every((rate) => rate === redBeltRate / 2)),
      onlySteelAtOutlet: cell.item === "steel-plate" && Object.keys(cell.unexpectedOutputItems).length === 0,
      fullSteelOutput: cell.belt === redBelt && cell.targetPerGameMinute === redBeltRate &&
        cell.perLanePerGameMinute.every((rate) => rate === redBeltRate / 2) &&
        cell.minuteCounts.every((count) => count === redBeltRate),
    };
  });
}

function verify(report) {
  if (report.stage !== "complete") return;
  const statistics = report.nativeItemStatistics;
  const oreConsumed = statistics["iron-ore"]?.consumed ?? 0;
  const ironPlate = statistics["iron-plate"];
  const steelProduced = statistics["steel-plate"]?.produced ?? 0;
  const oreDelivered = report.cells.reduce((total, cell) => total +
    cell.inputs.filter(({ item }) => item === "iron-ore").reduce((sum, port) => sum + port.accepted, 0), 0);
  const steelDelivered = report.totalsByItem["steel-plate"]?.measuredItems ?? 0;
  const { before, after } = report.nativeStock;
  const expectedStoredChanges = {
    "iron-ore": oreDelivered - oreConsumed,
    "iron-plate": ironPlate.produced - ironPlate.consumed,
    "steel-plate": steelProduced - steelDelivered,
  };
  const expectedInCraftChanges = {
    "iron-ore": oreConsumed - ironPlate.produced,
    "iron-plate": ironPlate.consumed - 5 * steelProduced,
    "steel-plate": 0,
  };
  const itemBalances = Object.entries(oreEquivalents).map(([item, oreEquivalent]) => ({
    item,
    oreEquivalent,
    storedChange: after.stored[item] - before.stored[item],
    inCraftChange: after.inCraft[item] - before.inCraft[item],
    expectedStoredChange: expectedStoredChanges[item],
    expectedInCraftChange: expectedInCraftChanges[item],
  }));
  const ironEquivalentStockChange = itemBalances.reduce((sum, {
    oreEquivalent, storedChange, inCraftChange,
  }) => sum + oreEquivalent * (storedChange + inCraftChange), 0);
  const measuredOutletMatchesFeed = oreDelivered === 5 * steelDelivered;
  const inventoriesAccountForFlow = itemBalances.every(({
    storedChange, inCraftChange, expectedStoredChange, expectedInCraftChange,
  }) => storedChange === expectedStoredChange && inCraftChange === expectedInCraftChange);
  const massBalance = {
    oreDelivered,
    oreConsumed,
    ironPlateProduced: ironPlate.produced,
    ironPlateConsumed: ironPlate.consumed,
    steelProduced,
    steelDelivered,
    itemBalances,
    measuredOutletMatchesFeed,
    inventoriesAccountForFlow,
    ironEquivalentStockChange,
  };
  const cells = checkPortsAndOutput(report.cells);
  report.fullRedBeltVerification = { cells, massBalance };
  report.pass = report.pass && measuredOutletMatchesFeed && inventoriesAccountForFlow &&
    ironEquivalentStockChange === 0 && cells.every(({
    declaredInputs, fullOreInput, onlySteelAtOutlet, fullSteelOutput,
  }) => declaredInputs && fullOreInput && onlySteelAtOutlet && fullSteelOutput);
}

function main(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      manifest: { type: "string" },
      report: { type: "string" },
      warmup: { type: "string", default: "10" },
      minutes: { type: "string", default: "6" },
      factorio: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1) throw new Error(usage);

  const verifierArgs = [
    verifier, positionals[0], "--game", "space-age", "--flow-item", "iron-plate", "--exclusive-output",
    "--warmup", values.warmup, "--minutes", values.minutes,
  ];
  for (const item of Object.keys(oreEquivalents)) verifierArgs.push("--stock-item", item);
  if (values.manifest) verifierArgs.push("--manifest", values.manifest);
  if (values.factorio) verifierArgs.push("--factorio", values.factorio);
  const result = spawnSync(process.execPath, verifierArgs, { encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  if (!result.stdout) throw new Error(result.stderr.trim() || "No native report was produced");
  if (result.stderr) process.stderr.write(result.stderr);

  const report = JSON.parse(result.stdout);
  verify(report);
  const output = JSON.stringify(report, null, 2) + "\n";
  if (values.report) {
    const path = resolve(values.report);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, output);
  }
  process.stdout.write(output);
  if (!report.pass || result.status !== 0) process.exitCode = 1;
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
