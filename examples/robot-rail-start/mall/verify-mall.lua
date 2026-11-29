local fixture = require("fixture")
local config = helpers.json_to_table(fixture.config)
local statuses = {}
for name, code in pairs(defines.entity_status) do statuses[code] = name end

local function finish(pass, fields)
  fields.pass = pass
  fields.engineVersion = script.active_mods.base
  fields.blueprintSha256 = config.blueprintSha256
  helpers.write_file("robot-mall-result.json", helpers.table_to_json(fields), false)
  script.finish_test(pass)
end

local function place(surface, force)
  local inventory = game.create_inventory(1)
  local stack = inventory[1]
  assert(stack.import_stack(fixture.blueprint) == 0, "Factorio could not import the mall")
  local contents = stack.get_blueprint_entities()
  local min_x, min_y = math.huge, math.huge
  for _, item in pairs(contents) do
    min_x = math.min(min_x, item.position.x)
    min_y = math.min(min_y, item.position.y)
    if item.recipe then
      assert(force.recipes[item.recipe] and force.recipes[item.recipe].enabled, "Recipe not available at the target stage: " .. item.recipe)
    end
  end
  surface.request_to_generate_chunks({0,0}, 5)
  surface.force_generate_chunk_requests()
  local ghosts = stack.build_blueprint{surface=surface, force=force, position={0,0}, skip_fog_of_war=false}
  local count, actual_x, actual_y = 0, math.huge, math.huge
  for _, ghost in pairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        count = count + 1
        actual_x = math.min(actual_x, entity.position.x)
        actual_y = math.min(actual_y, entity.position.y)
      end
    end
  end
  inventory.destroy()
  assert(count == #contents and count == config.entityCount, "Incomplete mall build: " .. count .. "/" .. #contents)
  return {x=actual_x-min_x, y=actual_y-min_y}
end

local function setup()
  local s = game.surfaces.nauvis
  s.generate_with_lab_tiles = true
  s.always_day = true
  local force = game.forces.player
  for _, tech in ipairs(config.researched) do force.technologies[tech].research_recursive() end
  assert(force.technologies["logistic-system"].researched and force.technologies["space-science-pack"].researched,
    "The target stage must include the actual logistics prerequisites")

  local surface = game.create_surface("robot-mall-test")
  surface.generate_with_lab_tiles = true
  local offset = place(surface, force)
  local function mapped(p) return {p.x+offset.x, p.y+offset.y} end
  local function at(name, p)
    return assert(surface.find_entity(name, mapped(p)), ("Missing %s at %.1f,%.1f"):format(name, p.x, p.y))
  end

  local result = { dimensions=config.bounds, placedEntities=config.entityCount, engineOffset=offset,
    testInputs="Twelve attached belt inputs, four attached fluid sources, electrical supply and startup logistics robots. No recipes or products injected.",
    startingRobots=config.startupLogisticRobots,
    solidInputs={}, fluidInputs={}, outputs={}, pickupReached=0, pickupTotal=0 }
  local power_network = at("substation", config.power).electric_network_id
  local external
  for y=0.5,8.5 do
    for x=3.5,8.5 do
      local spec = {name="electric-energy-interface", position=mapped({x=x,y=y}), force=force}
      if surface.can_place_entity(spec) then
        local candidate = surface.create_entity(spec)
        if candidate.electric_network_id == power_network then external = candidate; break end
        candidate.destroy()
      end
    end
    if external then break end
  end
  assert(external, "Fixture power did not join the mall")
  external.power_production = 50000000
  external.output_flow_limit = 50000000

  local ports = {}
  for _, p in ipairs(config.roboports) do ports[#ports+1] = at("roboport", p) end
  local remainder = config.startupLogisticRobots
  for index, port in ipairs(ports) do
    local count = math.ceil(remainder / (#ports + 1 - index))
    local seed = assert(port.get_inventory(defines.inventory.roboport_robot))
    if count > 0 then assert(seed.insert{name="logistic-robot", count=count} == count, "Unable to seed logistics robots") end
    remainder = remainder - count
  end

  local inputs, fluids, outputs, machines, stock_controls, requesters = {}, {}, {}, {}, {}, {}
  for _, p in ipairs(config.solidInputs) do
    local upstream = assert(surface.create_entity{name="fast-transport-belt",
      position=mapped({x=p.position.x-1, y=p.position.y}), direction=defines.direction.east, force=force})
    assert(upstream.belt_neighbours.outputs[1] == at("fast-transport-belt", p.position), "Test belt does not feed " .. p.item)
    local provider = at("passive-provider-chest", p.buffer)
    inputs[#inputs+1] = { name=p.item, belt=upstream, provider=provider, supplied=0, received=0 }
  end
  for _, p in ipairs(config.fluidInputs) do
    local source = assert(surface.create_entity{name="infinity-pipe", position=mapped({x=p.position.x-1,y=p.position.y}), force=force})
    local temperature = prototypes.fluid[p.fluid].default_temperature
    source.set_infinity_pipe_filter{name=p.fluid, percentage=1, mode="at-least", temperature=temperature}
    fluids[#fluids+1] = { name=p.fluid, port=at("pipe", p.position), temperature=temperature }
  end

  for _, output in ipairs(config.outputs) do
    local provider = at("passive-provider-chest", output.position)
    local cap = output.stackSize * output.defaultStacks
    outputs[#outputs+1] = { name=output.item, provider=provider, inventory=provider.get_inventory(defines.inventory.chest),
      cap=cap, pickup=output.pickup, seen=0 }
    if output.pickup then result.pickupTotal = result.pickupTotal + 1 end
  end
  for _, row in ipairs(config.machineAnchors) do
    machines[row.item] = at(row.machine, row.position)
    if row.requester then requesters[row.item] = at("requester-chest", row.requester) end
  end
  for _, control in ipairs(config.controls) do
    local section = assert(at("constant-combinator", control.position).get_control_behavior().get_section(1))
    for index, filter in pairs(section.filters) do
      if filter.value and filter.value.name then
        stock_controls[filter.value.name] = { section=section, index=index, stackSize=control.stackSize }
      end
    end
  end
  storage.test = { surface=surface, ports=ports, inputs=inputs, fluids=fluids, outputs=outputs, result=result,
    machines=machines, requesters=requesters, stockControls=stock_controls }
end

local function take_sample(tick)
  local test = storage.test
  local reached, overfilled = 0, {}
  local network = test.ports[1].logistic_network
  test.result.roboportsConnected = network ~= nil
  for _, port in ipairs(test.ports) do
    test.result.roboportsConnected = test.result.roboportsConnected and port.logistic_network == network
  end
  for _, input in ipairs(test.inputs) do
    local count = input.provider.get_item_count(input.name)
    input.received = math.max(input.received, count)
  end

  for _, row in ipairs(test.outputs) do
    local count = row.inventory.get_item_count(row.name)
    if count > 0 and not row.firstSeenTick then row.firstSeenTick = tick end
    row.seen = math.max(row.seen, count)
    if row.pickup and row.seen > 0 then reached = reached + 1 end
    if row.seen > row.cap then overfilled[#overfilled+1] = {name=row.name, maximum=row.seen, cap=row.cap} end
    if row.name == "wooden-chest" and count == row.cap then
      if not test.result.stockRefill then
        local removed = row.inventory.remove{name=row.name, count=11}
        test.result.stockRefill = { name=row.name, target=row.cap, removed=removed, drainedAtTick=tick, replenished=false }
      elseif tick > test.result.stockRefill.drainedAtTick then
        test.result.stockRefill.replenished = true
        test.result.stockRefill.refilledAtTick = test.result.stockRefill.refilledAtTick or tick
        if not test.result.stockRefill.editedAtTick then
          local control = assert(test.stockControls[row.name], "Missing stock control for " .. row.name)
          local filters = control.section.filters
          filters[control.index].min = 2
          control.section.filters = filters
          assert(control.section.get_slot(control.index).min == 2, "Updated stack quota did not persist")
          row.cap = 2 * control.stackSize
          test.result.stockRefill.editedTarget = row.cap
          test.result.stockRefill.editedAtTick = tick
        else
          test.result.stockRefill.editedTargetReached = true
        end
      end
    end
  end
  test.result.pickupReached = reached
  test.result.overfilled = overfilled
end

local function complete(tick)
  local test = storage.test
  local result = test.result
  local supplied, fluids_arrived = true, true
  for _, input in ipairs(test.inputs) do
    result.solidInputs[input.name] = { insertedAtBoundary=input.supplied, maximumObservedBuffer=input.received }
    supplied = supplied and input.received > 0
  end
  for _, fluid in ipairs(test.fluids) do
    result.fluidInputs[fluid.name] = { temperature=fluid.temperature, received=fluid.port.get_fluid_count(fluid.name) > 0 }
    fluids_arrived = fluids_arrived and result.fluidInputs[fluid.name].received
  end
  for _, row in ipairs(test.outputs) do
    local machine = test.machines[row.name]
    result.outputs[row.name] = { maximumObserved=row.seen, cap=row.cap, pickup=row.pickup,
      status=statuses[machine.status], firstSeenTick=row.firstSeenTick }
    if row.seen == 0 then
      local entry = result.outputs[row.name]
      local ingredient_inventory = machine.get_inventory(defines.inventory.crafter_input)
      if ingredient_inventory then entry.machineInputs = ingredient_inventory.get_contents() end
      if test.requesters[row.name] then
        entry.requestInventory = test.requesters[row.name].get_inventory(defines.inventory.chest).get_contents()
      end
    end
  end
  result.sampleTick = tick
  result.minutesInGame = tick/3600
  local passed = result.roboportsConnected and supplied and fluids_arrived and result.pickupReached == result.pickupTotal
    and #result.overfilled == 0 and result.stockRefill and result.stockRefill.replenished and result.stockRefill.editedTargetReached
  finish(passed == true, result)
end

script.on_init(function()
  local ok, err = pcall(setup)
  if not ok then finish(false, { stage="setup", error=tostring(err) }) end
end)

script.on_nth_tick(4, function(event)
  local test = storage.test
  if not test then return end
  for _, input in ipairs(test.inputs) do
    for lane=1,2 do
      if input.belt.get_transport_line(lane).insert_at_back{name=input.name, count=1} then input.supplied = input.supplied + 1 end
    end
  end
  if event.tick % 120 == 0 then
    take_sample(event.tick)
    local result = test.result
    if event.tick >= config.testTicks or #result.overfilled > 0 or
      (result.pickupReached == result.pickupTotal and result.stockRefill and result.stockRefill.editedTargetReached) then
      complete(event.tick)
    end
  end
end)
