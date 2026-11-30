import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { patchArchive, withNativeWorkspace, writeFixture } from "../commission/commission-save.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  output: { type: "string" }, minutes: { type: "string", default: "10" }, factorio: { type: "string" },
} });
const minutes = Number(values.minutes);
if (positionals.length !== 1 || !values.output || !Number.isInteger(minutes) || minutes < 2 || minutes > 40) {
  throw new Error("Usage: node inspect-mall.mjs SOURCE.zip --output REPORT.json [--minutes 10] [--factorio PATH]");
}
const source = resolve(positionals[0]);
const output = resolve(values.output);
const plan = JSON.parse(readFileSync(new URL("../commission/quota-plan.json", import.meta.url), "utf8"));
const scope = new Set(["transport-belt", "fast-transport-belt", "fast-underground-belt", "fast-splitter", "rail",
  "rail-signal", "rail-chain-signal", "fast-inserter", "bulk-inserter", "electric-mining-drill", "stone-furnace", "steel-furnace",
  "assembling-machine-2", "pipe", "medium-electric-pole"]);
const targets = plan.mall.products.filter(({ item }) => scope.has(item));
const bootstrap = `
local spec=helpers.json_to_table(require("rail_start_fixture"))
local start, report, surface, network
local inventories={}
local function locate(name, p)
  return surface.find_entity(name,{x=p.x-904,y=p.y+250})
end
local function sample(event)
  if not start then
    start=event.tick
    surface=game.surfaces.nauvis
    report={engine=script.active_mods.base,seed=surface.map_gen_settings.seed,startTick=start,products={},robots={},stations={}}
    for _, target in ipairs(spec.targets) do
      local chest=locate("passive-provider-chest",target.position)
      if chest then
        local inventory=chest.get_inventory(defines.inventory.chest)
        inventories[target.item]=inventory
        local quantity=inventory.get_item_count(target.item)
        if quantity>0 then inventory.remove{name=target.item,count=quantity} end
        report.products[target.item]={initialStock=quantity,delivered=0,maxInOneMinute=0,checkpoint=0}
        network=network or chest.logistic_network
      else
        report.products[target.item]={missing=true}
      end
    end
    for _, stop in ipairs(surface.find_entities_filtered{type="train-stop",force="player"}) do
      if stop.backer_name:match("^超市|") then
        report.stations[#report.stations+1]={name=stop.backer_name,reserved=stop.trains_count,limit=stop.trains_limit}
      end
    end
  end
  local elapsed=event.tick-start
  if elapsed>0 and elapsed%60==0 then
    for item, inventory in pairs(inventories) do
      local row=report.products[item]
      local count=inventory.get_item_count(item)
      if count>0 then row.delivered=row.delivered+inventory.remove{name=item,count=count} end
      if elapsed%3600==0 then
        row.maxInOneMinute=math.max(row.maxInOneMinute,row.delivered-row.checkpoint)
        row.checkpoint=row.delivered
      end
    end
    if network and network.valid then
      local available=network.available_logistic_robots
      local total=network.all_logistic_robots
      report.robots.total=total
      report.robots.samples=(report.robots.samples or 0)+1
      if available==0 then report.robots.allBusy=(report.robots.allBusy or 0)+1 end
      report.robots.minimumAvailable=math.min(available,report.robots.minimumAvailable or total)
    end
  end
  if elapsed>=spec.minutes*3600 then
    for item, row in pairs(report.products) do
      if not row.missing then row.perMinute=row.delivered/spec.minutes; row.checkpoint=nil end
    end
    report.minutes=spec.minutes
    helpers.write_file("mall-baseline.json",helpers.table_to_json(report),false)
    script.finish_test(true)
  end
end
require("event_handler").add_lib{events={[defines.events.on_tick]=sample}}
`;
const inputSha256 = createHash("sha256").update(readFileSync(source)).digest("hex");
withNativeWorkspace({ factorio: values.factorio }, ({ scratch, saves, proofs, run }) => {
  const copy = resolve(saves, "mall-baseline.zip");
  copyFileSync(source, copy);
  if (createHash("sha256").update(readFileSync(copy)).digest("hex") !== inputSha256) throw new Error("Source ZIP changed while copying");
  writeFileSync(resolve(scratch, "bootstrap.lua"), bootstrap);
  patchArchive(copy, "Attach", resolve(scratch, "original.lua"), scratch, writeFixture(scratch, "audit", { targets, minutes }));
  run(["--test-save", copy, "--test-ticks", String(minutes * 3600 + 60)], "Baseline stock replenishment");
  const report = JSON.parse(readFileSync(resolve(proofs, "mall-baseline.json"), "utf8"));
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify({ inputSha256, ...report }, null, 2) + "\n");
  console.log(JSON.stringify({ inputSha256, output, minutes, robots: report.robots, rates: Object.fromEntries(
    Object.entries(report.products).map(([item, row]) => [item, row.perMinute ?? null])) }));
});
