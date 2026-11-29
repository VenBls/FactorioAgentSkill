local fixture = helpers.json_to_table(require("rail_start_fixture"))
local spec = fixture.plan
local mode = script.test_arg == "inspect" and "inspect" or fixture.mode
local rail_types = {"straight-rail", "curved-rail-a", "curved-rail-b", "half-diagonal-rail"}
local report_name = "commission-" .. mode .. ".json"
local report, ordered, next_release, released
local finished = false

local function write_report(value)
  helpers.write_file(report_name, helpers.table_to_json(value), false)
end

local function world_position(position)
  return {x=position.x + fixture.mallOrigin.x, y=position.y + fixture.mallOrigin.y}
end

local function stock_controls(surface, apply)
  local rows, stock = {}, {}
  for _, control in ipairs(spec.mall.controls) do
    local position = world_position(control.position)
    local entity = assert(surface.find_entity("constant-combinator", position),
      "Missing stock combinator at " .. position.x .. "," .. position.y)
    assert(entity.force.name == fixture.force, "Wrong force for the stock combinator")
    local section = assert(entity.get_control_behavior().get_section(1), "Missing warehouse control section")
    local filters, expected = section.filters, {}
    for _, row in ipairs(control.filters) do expected[row.item] = row.stacks end
    for _, filter in pairs(filters) do
      local item = filter.value and filter.value.name
      local target = assert(expected[item], "Unexpected warehouse signal " .. tostring(item))
      assert(not stock[item], "Duplicate warehouse signal " .. item)
      local stack_size = prototypes.item[item].stack_size
      assert(stack_size == control.stackSize, "Mismatched stack size for " .. item)
      stock[item] = {item=item, beforeStacks=filter.min, stacks=target, count=target * stack_size}
      if apply then filter.min = target end
      expected[item] = nil
    end
    assert(not next(expected), "Missing warehouse signal " .. tostring(next(expected)))
    if apply then section.filters = filters end
    for _, filter in pairs(section.filters) do
      local row = assert(stock[filter.value.name], "Stock signal readback failed")
      assert(filter.min == row.stacks, "Unexpected warehouse limit for " .. row.item)
    end
  end
  for _, product in ipairs(spec.mall.products) do
    local row = assert(stock[product.item], "Missing product quota " .. product.item)
    local position = world_position(product.position)
    local chest = assert(surface.find_entity("passive-provider-chest", position),
      "Missing pickup chest for " .. product.item)
    assert(chest.force.name == fixture.force, "Wrong force for pickup chest")
    local inventory = chest.get_inventory(defines.inventory.chest)
    assert(#inventory >= row.stacks, "Pickup quota exceeds chest capacity for " .. product.item)
    row.pickup = product.pickup
    row.stock = inventory.get_item_count({name=product.item, quality="normal"})
    rows[#rows+1] = row
  end
  return rows
end

local function clearance(surface, apply)
  local cells, count = {}, 0
  local cell_size = 32
  local function cell(x, y) return x .. "," .. y end
  for _, rail in ipairs(surface.find_entities_filtered{type=rail_types, force=fixture.force}) do
    local p = rail.position
    local key = cell(math.floor(p.x/cell_size), math.floor(p.y/cell_size))
    local bucket = cells[key] or {}
    bucket[#bucket+1] = p
    cells[key] = bucket
    count = count + 1
  end
  assert(count > 0, "No ground tracks matched the commissioned force")
  local details, kept = {}, {}
  for _, entity in ipairs(surface.find_entities_filtered{force="enemy", type={"unit-spawner", "turret", "unit"}}) do
    local p = entity.position
    local radius = entity.type == "unit" and fixture.unitRadius or fixture.nestRadius
    local nearest = math.huge
    for x=math.floor((p.x-radius)/cell_size),math.floor((p.x+radius)/cell_size) do
      for y=math.floor((p.y-radius)/cell_size),math.floor((p.y+radius)/cell_size) do
        for _, track in ipairs(cells[cell(x,y)] or {}) do
          nearest = math.min(nearest, (p.x-track.x)^2 + (p.y-track.y)^2)
        end
      end
    end
    if nearest <= radius^2 then
      details[#details+1] = {name=entity.name, type=entity.type, position=p, railDistance=math.sqrt(nearest)}
      if apply then assert(entity.destroy(), "Could not remove a hostile entity near the tracks") end
    else
      kept[entity.type] = (kept[entity.type] or 0) + 1
    end
  end
  return {railEntities=count, nestRadius=fixture.nestRadius, unitRadius=fixture.unitRadius,
    matched=#details, details=details, outside=kept, peaceful=surface.peaceful_mode}
end

local function train_groups(surface)
  local groups, train_count = {}, 0
  for _, train in ipairs(fleet.find(surface, fixture.force)) do
    assert(not train.manual_mode, "Train remains manual " .. train.id)
    local schedule = train.get_schedule()
    local records = fleet.records(train)
    assert(#records == 2 and schedule.group, "Train lost its two permanent stops or group " .. train.id)
    assert(records[1].wait_conditions[1].type == "full" and records[2].wait_conditions[1].type == "empty",
      "Permanent cargo conditions changed for " .. train.id)
    local interrupts = schedule.get_interrupts()
    assert(#interrupts == 2, "Unexpected interrupt count on train " .. train.id)
    local fuel, wait = interrupts[1], interrupts[2]
    local condition = fuel.conditions[1].condition
    assert(fuel.conditions[1].type == "fuel_item_count_any" and condition.first_signal.name == "coal"
      and condition.comparator == "<" and condition.constant == 50 and fuel.targets[1].station == "煤炭|加油"
      and fuel.targets[1].wait_conditions[1].type == "fuel_full", "Refueling interrupt changed for " .. train.id)
    assert(wait.conditions[1].type == "destination_full_or_no_path" and wait.targets[1].station == "候车|等待"
      and wait.targets[1].wait_conditions[1].type == "time" and wait.targets[1].wait_conditions[1].ticks == 300,
      "Waiting interrupt changed for " .. train.id)
    groups[schedule.group] = true
    train_count = train_count + 1
  end
  local group_count = 0
  for _ in pairs(groups) do group_count = group_count + 1 end
  assert(train_count == fixture.trainCount, "Unexpected automatic train count")
  assert(group_count == fixture.groupCount, "Unexpected train group count")
  return {automatic=train_count, groups=group_count, nativeInterruptsPerTrain=2}
end

local function armor_at_start(surface, player)
  local armor = player.get_inventory(defines.inventory.character_armor)
  local worn = armor and armor[1]
  local inventory = player.get_main_inventory()
  local capacity = inventory and #inventory
  if worn and worn.valid_for_read then
    return {name=worn.name, quality=worn.quality.name, location="equipped", mainInventorySlots=capacity}
  end
  local chest = surface.find_entity("steel-chest", fixture.armorChest)
  local stored = chest and chest.get_inventory(defines.inventory.chest)
  for index=1,stored and #stored or 0 do
    local stack = stored[index]
    if stack.valid_for_read and stack.name == "mech-armor" then
      return {name=stack.name, quality=stack.quality.name, location="starter-chest",
        position=chest.position, mainInventorySlots=capacity}
    end
  end
  return {mainInventorySlots=capacity}
end

local function tick(event)
  local surface = assert(game.surfaces[fixture.surface], "Commissioned surface is missing")
  local player = assert(game.get_player(spec.targetPlayerName), "Commissioned player is missing")
  if mode == "inspect" then
    assert(player.character, "The saved player is missing their character")
    write_report({pass=true, tick=event.tick})
    finished = true
    script.finish_test(true)
    return
  end
  if mode == "audit" then
    local result = {pass=true, tick=event.tick}
    result.stock = stock_controls(surface, false)
    result.player = profile.audit(player, spec)
    result.armor = armor_at_start(surface, player)
    result.clearance = clearance(surface, false)
    assert(result.clearance.matched == 0, "Hostile entities remain inside the rail clearance corridor")
    result.fleet = train_groups(surface)
    result.fleet.states = fleet.snapshot(surface, fixture.force).states
    write_report(result)
    finished = true
    script.finish_test(true)
    return
  end
  if not report then
    ordered = fleet.ordered(surface, fixture.force)
    assert(#ordered == fixture.trainCount, "Unexpected train count in the input archive")
    report = {inputTick=event.tick, engineVersion=script.active_mods.base, releases={}}
    report.player = profile.apply(player, spec)
    report.stock = stock_controls(surface, true)
    report.clearance = clearance(surface, true)
    assert(clearance(surface, false).matched == 0, "Rail clearance did not remove every matched entity")
    report.loading = loading.prepare(surface, fixture.loadingSites, fixture.fuel)
    released, next_release = 0, event.tick
  end
  if event.tick < next_release then return end
  if released < #ordered then
    local first = released + 1
    released = math.min(released + fixture.batchSize, #ordered)
    for index=first,released do
      local train = ordered[index]
      if train.manual_mode then fleet.start(train) end
      report.releases[#report.releases+1] = {id=train.id, tick=event.tick}
    end
    next_release = event.tick + (released == #ordered and fixture.quietTicks or fixture.batchSpacing)
    return
  end
  report.fleet = train_groups(surface)
  report.fleet.states = fleet.snapshot(surface, fixture.force).states
  report.savedTick = event.tick
  report.pass = true
  write_report(report)
  finished = true
end

require("event_handler").add_lib{events={[defines.events.on_tick]=function(event)
  if finished then return end
  local ok, problem = pcall(tick, event)
  if ok then return end
  finished = true
  write_report({pass=false, error=tostring(problem)})
  if mode ~= "build" then script.finish_test(false) end
end}}
