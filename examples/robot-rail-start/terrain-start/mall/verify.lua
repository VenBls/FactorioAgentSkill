local setup = helpers.json_to_table(require("fixture"))
local spec = setup.spec
local minute = 3600
local demand = require("verify-demand")
local steadyDemand = { ["fast-transport-belt"]=24, rail=60, pipe=12, ["stone-wall"]=12 }
local force = nil
local status = {}
for name, value in pairs(defines.entity_status) do status[value] = name end

local function report(value)
  value.engineVersion = script.active_mods.base
  value.blueprintSha256 = spec.blueprintSha256
  helpers.write_file("hybrid.json", helpers.table_to_json(value), false)
  script.finish_test(value.pass)
end

local function place(surface)
  local inventory = game.create_inventory(1)
  local stack = inventory[1]
  assert(stack.import_stack(setup.blueprint) == 0, "Unable to import the complete mall blueprint")
  local expected = stack.get_blueprint_entities()
  local min_x, min_y = math.huge, math.huge
  for _, row in ipairs(expected) do
    min_x, min_y = math.min(min_x, row.position.x), math.min(min_y, row.position.y)
    if row.recipe then assert(force.recipes[row.recipe].enabled, "Missing recipe " .. row.recipe) end
  end
  surface.request_to_generate_chunks({0, 0}, 5)
  surface.force_generate_chunk_requests()
  local ghosts = stack.build_blueprint{surface=surface, force=force, position={0, 0}, skip_fog_of_war=false}
  local found_x, found_y, count = math.huge, math.huge, 0
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        found_x, found_y = math.min(found_x, entity.position.x), math.min(found_y, entity.position.y)
        count = count + 1
      end
    end
  end
  inventory.destroy()
  assert(count == spec.entityCount and count == #expected, "Incomplete physical mall placement " .. count .. "/" .. #expected)
  return {x=found_x-min_x, y=found_y-min_y}
end

local function start()
  force = game.forces.player
  for _, name in ipairs(setup.researched) do force.technologies[name].research_recursive() end
  local surface = game.create_surface("hybrid-mall-benchmark")
  surface.generate_with_lab_tiles = true
  local shift = place(surface)
  local function map(p) return {x=p.x+shift.x, y=p.y+shift.y} end
  local function at(name, p)
    return assert(surface.find_entity(name, map(p)), "Missing " .. name .. " at " .. p.x .. "," .. p.y)
  end
  local supply
  local anchor = at("substation", spec.power)
  for dy=-4,4 do
    for dx=-4,4 do
      local mark = map{x=spec.power.x+dx+0.5, y=spec.power.y+dy+0.5}
      local args = {name="electric-energy-interface", position=mark, force=force}
      if surface.can_place_entity(args) then
        local trial = surface.create_entity(args)
        if trial.electric_network_id == anchor.electric_network_id then supply = trial; break end
        trial.destroy()
      end
    end
    if supply then break end
  end
  assert(supply, "Fixture power is disconnected")
  supply.power_production, supply.output_flow_limit = 100000000, 100000000
  local inputs, outputs, machines, buses = {}, {}, {}, {}
  for _, row in ipairs(spec.solidInputs) do
    local ext = assert(surface.create_entity{name="fast-transport-belt", position=map{x=row.position.x-1,y=row.position.y},
      direction=defines.direction.east, force=force})
    local target = at("fast-transport-belt", row.position)
    assert(ext.belt_neighbours.outputs[1] == target, "Wrong external port for " .. row.item)
    inputs[#inputs+1] = {entity=ext, item=row.item, count=0,
      batches=setup.arrivals and (setup.arrivals[row.item] or {}), nextBatch=1, available=0}
  end
  for _, pair in ipairs(spec.busLanes) do
    buses[#buses+1] = {entity=at("fast-transport-belt", pair.sample), wanted=pair.items, received={{}, {}}}
  end
  for _, row in ipairs(spec.outputs) do
    local chest = at(row.pickup and "passive-provider-chest" or "steel-chest", row.stock)
    at("fast-inserter", row.quotaInserter)
    local inv = chest.get_inventory(defines.inventory.chest)
    outputs[row.key] = {item=row.item, inv=inv, floor=row.pickupFloor, cap=row.maxCount, peak=0,
      start=0, drawn=0, pickup=row.pickup, requestPerMinute=setup.steady and (steadyDemand[row.item] or 10) or (demand[row.item] or 5)}
  end
  for _, row in ipairs(spec.machines) do
    local entity = at(row.name, row.position)
    assert(entity.get_recipe().name == row.recipe, "Missing or unexpected recipe " .. row.item)
    machines[#machines+1] = {key=row.key, entity=entity}
  end
  local logistics = {}
  for _, pos in ipairs(spec.roboports) do logistics[#logistics+1] = at("roboport", pos) end
  storage.test = {inputs=inputs, outputs=outputs, machines=machines, buses=buses, anchor=anchor, logistics=logistics,
    sameNetwork=true}
end

local function sample(test, tick)
  for _, bus in ipairs(test.buses) do
    for lane=1,2 do
      for _, item in pairs(bus.entity.get_transport_line(lane).get_contents()) do
        bus.received[lane][item.name] = true
      end
    end
  end
  for _, machine in ipairs(test.machines) do
    test.sameNetwork = test.sameNetwork and machine.entity.electric_network_id == test.anchor.electric_network_id
  end
  for _, row in pairs(test.outputs) do
    local count = row.inv.get_item_count(row.item)
    row.peak = math.max(row.peak, count)
    if count > 0 and not row.first then row.first = tick end
    if row.floor > 0 and not row.floorReached and count >= row.floor then row.floorReached = tick end
    if tick == setup.warmup * minute then
      row.start = count
    elseif row.pickup and tick > setup.warmup * minute and tick % 300 == 0 then
      local rate = row.requestPerMinute
      local sequence = tick / 300
      local wanted = math.floor(sequence * rate / 12) - math.floor((sequence - 1) * rate / 12)
      if wanted > 0 then row.drawn = row.drawn + row.inv.remove{name=row.item, count=wanted} end
    end
  end
end

local function finish(test, tick)
  local outputs, bus_read, supplied, checks = {}, {}, {}, {}
  local all_buses, all_pickups = true, true
  for _, bus in ipairs(test.buses) do
    local one, two = next(bus.received[1]), next(bus.received[2])
    local correct = one and two and one ~= two and not next(bus.received[1], one) and not next(bus.received[2], two)
      and (one == bus.wanted[1] and two == bus.wanted[2] or one == bus.wanted[2] and two == bus.wanted[1])
    all_buses = all_buses and correct == true
    bus_read[#bus_read+1] = {expected=bus.wanted, nativeLanes={bus.received[1], bus.received[2]}, correct=correct == true}
  end
  for _, input in ipairs(test.inputs) do supplied[input.item] = input.count end
  local by_key = {}
  for _, machine in ipairs(test.machines) do
    local detail = by_key[machine.key] or {}
    detail[#detail+1] = {crafts=machine.entity.products_finished, status=status[machine.entity.status],
      input=machine.entity.get_inventory(defines.inventory.crafter_input).get_contents()}
    by_key[machine.key] = detail
  end
  for _, config in ipairs(spec.outputs) do
    local row = test.outputs[config.key]
    local stock = row.inv.get_item_count(row.item)
    local normalized = (row.drawn + stock - row.start) / setup.minutes
    if row.pickup then
      local minimum = setup.steady and 6 or 1
      all_pickups = all_pickups and row.peak > 0 and normalized >= minimum
        and (not setup.steady or row.drawn >= minimum * setup.minutes)
    end
    checks[row.item] = row.pickup and normalized or nil
    outputs[#outputs+1] = {key=config.key, item=row.item, delivered=row.drawn, startStock=row.start, endStock=stock,
      perMinute=normalized, peak=row.peak, firstTick=row.first, floorReachedTick=row.floorReached,
      requestedPerMinute=row.pickup and row.requestPerMinute or nil, machines=by_key[config.key]}
  end
  local lower = test.outputs["transport-belt"]
  local upper = test.outputs["fast-transport-belt"]
  local priority = lower.floorReached and upper.first and lower.floorReached < upper.first
  local adequate = checks["fast-transport-belt"] >= 12 and checks["fast-underground-belt"] >= 3
    and checks["fast-splitter"] >= 3 and checks.rail >= 25 and checks["electric-mining-drill"] >= 3
    and checks["steel-furnace"] >= 8
  local network = test.logistics[1].logistic_network
  local logistics = network ~= nil
  for _, roboport in ipairs(test.logistics) do logistics = logistics and roboport.logistic_network == network end
  local method = setup.arrivals
    and "Completed railway unloads replayed at observed arrival times into standalone inlet belts. Native checkout uses drawn plus final inventory minus initial inventory."
    or "12 attached red belts, standard researched inserters, no logistic robots. Capped chest makeup is extracted plus final inventory minus initial inventory."
  if setup.steady then method = method .. " All public products are requested simultaneously and must sustain at least 6 items per minute." end
  report{pass=all_buses and all_pickups and priority == true and test.sameNetwork and adequate and logistics, method=method,
    arrivals=setup.arrivals,
    warmupGameMinutes=setup.warmup, measuredGameMinutes=setup.minutes, finalTick=tick, placed=spec.entityCount,
    allPickupProducts=all_pickups, singlePowerNetwork=test.sameNetwork, singleLogisticsNetwork=logistics, priorityBeforeUpgrade=priority == true,
    dataInputs=supplied, buses=bus_read, checks=checks, outputs=outputs}
end

script.on_init(function()
  local ok, why = pcall(start)
  if not ok then report{pass=false, stage="placement", error=tostring(why)} end
end)

script.on_nth_tick(4, function(event)
  local test = storage.test
  if not test then return end
  for _, feed in ipairs(test.inputs) do
    if feed.batches then
      local batch = feed.batches[feed.nextBatch]
      while batch and batch[1] <= event.tick do
        feed.available = feed.available + batch[2]
        feed.nextBatch = feed.nextBatch + 1
        batch = feed.batches[feed.nextBatch]
      end
    end
    for lane=1,2 do
      if (not feed.batches or feed.available > 0) and feed.entity.get_transport_line(lane).insert_at_back{name=feed.item,count=1} then
        feed.count = feed.count + 1
        if feed.batches then feed.available = feed.available - 1 end
      end
    end
  end
  if event.tick % 60 == 0 then
    local ok, why = pcall(function()
      sample(test, event.tick)
      if event.tick >= (setup.warmup + setup.minutes) * minute then finish(test, event.tick) end
    end)
    if not ok then report{pass=false, stage="measurement", error=tostring(why)} end
  end
end)
