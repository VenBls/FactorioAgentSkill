local spec = helpers.json_to_table(require("fixture"))
local demand = require("verify-demand")
local draw_start, draw_end = 12 * 3600, 22 * 3600
local step = {
  [defines.direction.north]={0,-1}, [defines.direction.east]={1,0},
  [defines.direction.south]={0,1}, [defines.direction.west]={-1,0},
}
local status = {}
for name, value in pairs(defines.entity_status) do status[value] = name end

local function emit(fields)
  fields.engineVersion = script.active_mods.base
  fields.placements = spec.placements
  fields.placementBridge = spec.placementBridge
  fields.reach = { bulk=spec.reach.bulk, catalog=spec.reach.catalog, separation=spec.reach.separation }
  helpers.write_file("catalog-bridge.json", helpers.table_to_json(fields), false)
  script.finish_test(fields.pass)
end

local function place(surface, force)
  local inventory = game.create_inventory(1)
  local stack = inventory[1]
  assert(stack.import_stack(spec.blueprint) == 0, "Combined hybrid blueprint did not import")
  local expected = stack.get_blueprint_entities()
  local min_x, min_y = math.huge, math.huge
  for _, entry in ipairs(expected) do
    min_x, min_y = math.min(min_x, entry.position.x), math.min(min_y, entry.position.y)
  end
  surface.request_to_generate_chunks({0,0}, 7)
  surface.force_generate_chunk_requests()
  local ghosts = stack.build_blueprint{surface=surface, force=force, position={0,0}, skip_fog_of_war=false}
  local built, low_x, low_y = 0, math.huge, math.huge
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        built = built + 1
        low_x, low_y = math.min(low_x, entity.position.x), math.min(low_y, entity.position.y)
      end
    end
  end
  inventory.destroy()
  assert(built == #expected and built == spec.entities, "Incomplete combined rotation: " .. built .. "/" .. #expected)
  return {x=low_x-min_x, y=low_y-min_y}
end

local function start()
  local force = game.forces.player
  for _, name in ipairs(spec.researched) do force.technologies[name].research_recursive() end
  local surface = game.create_surface("catalog-bridge-audit")
  surface.generate_with_lab_tiles = true
  local shift = place(surface, force)
  local function point(p) return {x=p.x+shift.x,y=p.y+shift.y} end
  local function at(name, position)
    return assert(surface.find_entity(name, point(position)), ("Missing %s at %.2f,%.2f"):format(name, position.x, position.y))
  end
  for _, p in ipairs(spec.power) do
    local endpoint = at("substation", p)
    local supplied = false
    for dx=-4,4 do
      for dy=-4,4 do
        local args = {name="electric-energy-interface", position=point{x=p.x+dx+0.5,y=p.y+dy+0.5}, force=force}
        if surface.can_place_entity(args) then
          local trial = surface.create_entity(args)
          if trial.electric_network_id == endpoint.electric_network_id then
            trial.power_production, trial.output_flow_limit = 100000000, 100000000
            supplied = true
            break
          end
          trial.destroy()
        end
      end
      if supplied then break end
    end
    assert(supplied, "No fixture power socket")
  end
  local nodes, inputs, machines, high = {}, {}, {}, {}
  for _, position in ipairs(spec.reach.bulkWorld) do nodes[#nodes+1] = at("roboport", position) end
  for _, position in ipairs(spec.placementBridge.roboports) do nodes[#nodes+1] = at("roboport", position) end
  for _, position in ipairs(spec.reach.catalogWorld) do
    local port = at("roboport", position)
    local inventory = port.get_inventory(defines.inventory.roboport_robot)
    assert(inventory.insert{name="logistic-robot", count=60} == 60, "Failed to stock the catalog roboports")
    nodes[#nodes+1] = port
  end
  local function upstream(row)
    local inset = step[row.direction]
    return point{x=row.position.x-inset[1], y=row.position.y-inset[2]}
  end
  for _, row in ipairs(spec.inputs) do
    local p = upstream(row)
    local belt = assert(surface.create_entity{name="fast-transport-belt", position=p, force=force, direction=row.direction})
    assert(belt.belt_neighbours.outputs[1] == at("fast-transport-belt", row.position), "Wrong inlet for " .. row.item)
    inputs[#inputs+1] = {item=row.item, belt=belt, entered=0}
  end
  for _, row in ipairs(spec.fluids) do
    local pipe = assert(surface.create_entity{name="infinity-pipe", position=upstream(row), force=force})
    pipe.set_infinity_pipe_filter{name=row.fluid, percentage=1, mode="at-least", temperature=prototypes.fluid[row.fluid].default_temperature}
  end
  for _, row in ipairs(spec.targets) do
    machines[row.item] = at(row.machine, row.position)
  end
  for _, row in ipairs(spec.highOutputs) do
    local stock = at("passive-provider-chest", row.stock)
    high[row.item] = { inventory=stock.get_inventory(defines.inventory.chest), start=0, taken=0, final=0 }
  end
  local supply = at("passive-provider-chest", spec.provider)
  local gears = at("passive-provider-chest", spec.dedicatedGear)
  local take = at("requester-chest", spec.requester)
  local section = take.get_logistic_point(defines.logistic_member_index.logistic_container).sections[1]
  assert(section.filters[1].value.name == "iron-plate" and section.filters[1].min == 200, "Requester did not import the iron rule")
  storage.bridge = {inputs=inputs, nodes=nodes, machines=machines, high=high, provider=supply, requester=take, dedicatedGear=gears,
    maximumProvider=0, maximumRequester=0, maximumGear=0, firstSupply=0, firstRequest=0}
end

local function sample(tick)
  local data = storage.bridge
  if not data then return end
  local first = data.nodes[1].logistic_network
  local same = first ~= nil
  for _, node in ipairs(data.nodes) do same = same and node.logistic_network == first end
  local offer = data.provider.get_inventory(defines.inventory.chest).get_item_count("iron-plate")
  local arrived = data.requester.get_inventory(defines.inventory.chest).get_item_count("iron-plate")
  data.maximumProvider, data.maximumRequester = math.max(data.maximumProvider, offer), math.max(data.maximumRequester, arrived)
  data.maximumGear = math.max(data.maximumGear, data.dedicatedGear.get_inventory(defines.inventory.chest).get_item_count("iron-gear-wheel"))
  if data.firstSupply == 0 and offer > 0 then data.firstSupply = tick end
  if data.firstRequest == 0 and arrived > 0 then data.firstRequest = tick end
  local items = {}
  for item, machine in pairs(data.machines) do
    items[item] = { crafts=machine.products_finished, status=status[machine.status],
      input=machine.get_inventory(defines.inventory.crafter_input).get_contents() }
  end
  for item, row in pairs(data.high) do
    if tick == draw_start then row.start = row.inventory.get_item_count(item)
    elseif tick > draw_start and tick <= draw_end and tick % 300 == 0 then
      local seq = tick / 300
      local demand = assert(demand[item])
      local wanted = math.floor(seq * demand / 12) - math.floor((seq - 1) * demand / 12)
      if wanted > 0 then row.taken = row.taken + row.inventory.remove{name=item,count=wanted} end
      if tick == draw_end then row.final = row.inventory.get_item_count(item) end
    end
  end
  local high, all_high = {}, tick >= draw_end
  if all_high then
    for item, row in pairs(data.high) do
      local rate = (row.taken + row.final - row.start) / 10
      high[item] = { perMinute=rate, taken=row.taken, stockStart=row.start, stockEnd=row.final }
      all_high = all_high and rate >= 1
    end
  end
  local passed = same and data.maximumProvider > 0 and data.maximumRequester > 0 and data.maximumGear > 0 and all_high
    and items["iron-gear-wheel"].crafts > 0 and items.pipe.crafts > 0 and items["engine-unit"].crafts > 0
    and items["locomotive"].crafts > 0 and items["train-stop"].crafts > 0
  if passed or tick >= spec.minutes * 3600 then
    local entered = {}
    for _, row in ipairs(data.inputs) do entered[row.item] = row.entered end
    emit{ pass=passed, singleNetwork=same, robots=first and first.all_logistic_robots,
      maximumProvider=data.maximumProvider, maximumRequester=data.maximumRequester, maximumGear=data.maximumGear,
      firstSupply=data.firstSupply, firstRequest=data.firstRequest, inputs=entered,
      provider=spec.provider, requester=spec.requester, items=items, tick=tick, entities=spec.entities,
      catalogDuplicatesRemoved=spec.catalogDuplicatesRemoved, sharedEngineFeed=spec.sharedEngineFeed,
      concurrentHigh=high, allHighProducts=all_high }
  end
end

script.on_init(function()
  local ok, why = pcall(start)
  if not ok then emit{pass=false, error=tostring(why)} end
end)

script.on_nth_tick(4, function(event)
  local data = storage.bridge
  if not data then return end
  for _, row in ipairs(data.inputs) do
    for lane=1,2 do
      if row.belt.get_transport_line(lane).insert_at_back{name=row.item,count=1} then row.entered = row.entered + 1 end
    end
  end
  if event.tick % 60 == 0 then
    local ok, why = pcall(sample, event.tick)
    if not ok then emit{pass=false, error=tostring(why)} end
  end
end)
