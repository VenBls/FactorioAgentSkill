import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { decodeBlueprint, encodeBlueprint } from "../../../lib/blueprint.mjs";
import { designBlueprint } from "../../../lib/index.mjs";
import { createRoundabout } from "../roundabout.mjs";
import { nativeProcess, withNativeWorkspace, writeFixture } from "./commission-save.mjs";

const nativeAudit = `
local spec = helpers.json_to_table(require("fixture"))
script.on_event(defines.events.on_tick, function()
  local inventory = game.create_inventory(1)
  local stack = inventory[1]
  assert(stack.import_stack(spec.exchange) == 0 and stack.is_blueprint_book, "Blueprint book import failed")
  local seen = {}
  local function walk(item)
    if item.is_blueprint_book then
      local pages = item.get_inventory(defines.inventory.item_main)
      for index=1,#pages do
        local page = pages[index]
        if page.valid_for_read then walk(page) end
      end
    else
      assert(item.is_blueprint and item.is_blueprint_setup(), "Invalid native blueprint page")
      assert(#item.get_blueprint_entities() > 0, "Empty native blueprint page")
      seen[#seen+1] = item.label
    end
  end
  walk(stack)
  assert(#seen == spec.pages, "Unexpected page count in native import")
  helpers.write_file("book-audit.json", helpers.table_to_json{pass=true, engineVersion=script.active_mods.base, pages=seen}, false)
  inventory.destroy()
  script.finish_test(true)
end)`;

const read = (file) => readFileSync(file, "utf8");
const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  output: { type: "string" }, audit: { type: "string" }, factorio: { type: "string" }, terrain: { type: "boolean" },
} });
if (!values.output || !values.audit || values.output === values.audit || (values.terrain && positionals.length === 0)) {
  throw new Error("Usage: node make-blueprint-book.mjs [--terrain] [PAGE.txt ...] --output BOOK.txt --audit BOOK-AUDIT.json");
}
const extra = positionals.map((file) => decodeBlueprint(read(resolve(file))));
const track = values.terrain ? null : decodeBlueprint(designBlueprint({
  label: "四轨环岛 · 右侧行车",
  description: "每个方向两股道，外股道接站场。链式信号保护环岛入口。",
  gameVersion: "2.1.25",
  entities: createRoundabout().entities,
}).blueprint);
const mall = values.terrain ? null : decodeBlueprint(read(here("../mall/M02-robot-mall.txt")));
const output = resolve(values.output);
const auditFile = resolve(values.audit);
if (existsSync(output) || existsSync(auditFile) || output === auditFile) throw new Error("Choose new book and report paths");

withNativeWorkspace({ factorio: values.factorio }, ({ scratch, proofs, run }) => {
  const industry = resolve(scratch, "industry");
  nativeProcess(process.execPath, [here("../industries/build.mjs"), industry], scratch, "Industry blueprint book");
  const industryBook = decodeBlueprint(read(resolve(industry, "industry-book.txt")));
  const sections = values.terrain ? [...extra, industryBook] : [track, mall, industryBook, ...extra];
  const pagesIn = ({ blueprint_book: book }) => book ? book.blueprints.reduce((sum, item) => sum + pagesIn(item), 0) : 1;
  const version = 2 * 2 ** 48 + 1 * 2 ** 32 + 25 * 2 ** 16;
  const exchange = encodeBlueprint({ blueprint_book: {
    item: "blueprint-book", label: values.terrain ? "沿矿双轨 · 中期开局蓝图库" : "铁路棋盘格 · 中期开局蓝图库",
    version, active_index: 0,
    description: values.terrain ? "沿矿双轨、半带总线超市、采掘站以及可独立扩建的生产单元。" :
      "四轨环岛、机器人超市、可并排扩展的铁路工场和中期新增模块。",
    blueprints: sections.map((entry, index) => ({ index, ...entry })),
  } });
  const scenario = resolve(scratch, "scenarios/blueprint-book-audit");
  mkdirSync(scenario, { recursive: true });
  writeFileSync(resolve(scenario, "control.lua"), nativeAudit);
  const payload = writeFixture(scenario, "compile", { exchange, pages: sections.reduce((sum, item) => sum + pagesIn(item), 0) });
  writeFileSync(resolve(scenario, "fixture.lua"), read(payload));
  run(["--test-scenario", "blueprint-book-audit", "--test-ticks", "30"], "Native blueprint book import");
  const audit = JSON.parse(read(resolve(proofs, "book-audit.json")));
  if (!audit.pass) throw new Error("Native blueprint book import did not pass");
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(dirname(auditFile), { recursive: true });
  writeFileSync(output, exchange + "\n", { flag: "wx" });
  writeFileSync(auditFile, JSON.stringify({ ...audit, sha256: createHash("sha256").update(exchange).digest("hex") }, null, 2) + "\n",
    { flag: "wx" });
  console.log(JSON.stringify({ output, audit: auditFile, pages: audit.pages.length }));
});
