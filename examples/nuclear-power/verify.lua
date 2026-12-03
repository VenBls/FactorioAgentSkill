local fixture = helpers.json_to_table(require("fixture"))
local layouts = fixture.layouts
local directions = {[0]={0,-1}, [4]={1,0}, [8]={0,1}, [12]={-1,0}}
local inserters = {"fast-inserter", "long-handed-inserter"}

local function finish(report, pass, message)
  report.pass = pass
  report.error = message
  report.engineVersion = script.active_mods.base
  report.activeMods = script.active_mods
  helpers.write_file("nuclear-power-native.json", helpers.table_to_json(report), false)
  script.finish_test(pass)
end

local function translated(p, offset)
  return {x = p.x + offset.x, y = p.y + offset.y}
end

local function place(plant, spec, anchor, overlay_offset)
  local surface, force = plant.surface, plant.force
  local inventory = game.create_inventory(1)
  local blueprint = inventory[1]
  assert(blueprint.import_stack(spec.blueprint) == 0, "Factorio could not import " .. spec.ratedMW)
  local originals = assert(blueprint.get_blueprint_entities())
  local min_x, min_y, x, y = math.huge, math.huge, math.huge, math.huge
  for _, source in ipairs(originals) do
    min_x = math.min(min_x, source.position.x)
    min_y = math.min(min_y, source.position.y)
  end
  surface.request_to_generate_chunks(anchor, 6)
  surface.force_generate_chunk_requests()
  local ghosts = blueprint.build_blueprint{surface=surface, force=force, position=anchor,
    build_mode=defines.build_mode.normal, skip_fog_of_war=false}
  local new_count = 0
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        new_count = new_count + 1
        x = math.min(x, entity.position.x)
        y = math.min(y, entity.position.y)
      end
    end
  end
  inventory.destroy()
  local offset = overlay_offset or {x = x - min_x, y = y - min_y}
  local entities = {}
  for _, source in ipairs(originals) do
    local position = translated(source.position, offset)
    local entity = surface.find_entity(source.name, position)
    assert(entity and entity.valid and entity.force == force and entity.position.x == position.x and entity.position.y == position.y,
      ("Missing %s at %.1f,%.1f in %s; newly placed %d"):format(source.name, position.x, position.y, plant.name, new_count))
    entities[#entities+1] = entity
  end
  assert(#entities == spec.entityCount, "Unexpected blueprint entity count")
  return offset, entities, new_count
end

local function attach_power(surface, force, pole, watts)
  for dy = -1, 1 do
    for dx = -3, 3 do
      local args = {name="electric-energy-interface", force=force, snap_to_tile=true,
        position={x=pole.position.x+dx,y=pole.position.y+dy}}
      if surface.can_place_entity(args) then
        local entity = surface.create_entity(args)
        if entity.electric_network_id == pole.electric_network_id then
          entity.power_production = 1600000
          entity.output_flow_limit = 1600000
          entity.power_usage = 0
          entity.input_flow_limit = watts
          return entity
        end
        entity.destroy()
      end
    end
  end
  error("Could not connect a test load to the declared grid connection.")
end

local function connect(plant, spec, offset)
  local surface, force = plant.surface, plant.force
  local function find(name, position)
    return assert(surface.find_entity(name, translated(position, offset)), "Missing port or entity " .. name)
  end
  local pole = find(spec.ports.power.name, spec.ports.power.position)
  local network = assert(pole.electric_network_id, "Power pole has no network")
  plant.loadWatts = spec.ratedMW * 1100000
  plant.socket = attach_power(surface, force, pole, plant.loadWatts)
  plant.turbines = surface.find_entities_filtered{name="steam-turbine",force=force}
  plant.exchangers = surface.find_entities_filtered{name="heat-exchanger",force=force}
  assert(#plant.turbines == spec.turbines and #plant.exchangers == spec.exchangers, "Incorrect turbine or exchanger count")
  for _, name in ipairs({"steam-turbine", table.unpack(inserters)}) do
    for _, device in ipairs(surface.find_entities_filtered{name=name,force=force}) do
      assert(device.electric_network_id == network, ("In %s, %s at relative %.1f,%.1f is on %s instead of network %s"):format(
        plant.name, name, device.position.x-offset.x, device.position.y-offset.y,
        tostring(device.electric_network_id), tostring(network)))
      if device.type == "inserter" then
        local target = name == "fast-inserter" and device.drop_target or device.pickup_target
        local reach = name == "fast-inserter" and device.drop_position or device.pickup_position
        local reactor = surface.find_entity("nuclear-reactor", reach)
        assert(reactor and reactor.force == force, ("%s at %.1f,%.1f points to %s at %.1f,%.1f, not a reactor"):format(
          name, device.position.x, device.position.y, target and target.name or "nothing", reach.x, reach.y))
      end
    end
  end
  plant.reactors = {}
  for _, row in ipairs(spec.reactors) do
    local reactor = find("nuclear-reactor", row.position)
    local neighbors = {}
    for _, neighbor in ipairs(reactor.heat_neighbours) do
      if neighbor.name == "nuclear-reactor" then neighbors[neighbor.unit_number] = true end
    end
    local count = 0
    for _ in pairs(neighbors) do count = count + 1 end
    assert(count == row.neighborCount, ("Wrong reactor adjacency at %.1f,%.1f: got %d, expected %d"):format(
      row.position.x, row.position.y, count, row.neighborCount))
    plant.reactors[#plant.reactors+1] = {entity=reactor, neighbors=count, nominalMW=row.nominalMW,
      minTemperature=1000, maxTemperature=0, chargingTicks=0}
  end
  local function extend_belt(port, multiplier)
    local belt = find("fast-transport-belt", port.position)
    assert(port.direction == belt.direction, "Belt port faces the wrong way")
    local step = directions[belt.direction]
    return assert(surface.create_entity{name=belt.name, force=force, direction=belt.direction,
      position={x=belt.position.x+multiplier*step[1], y=belt.position.y+multiplier*step[2]}},
      "Could not attach a belt to the outside of the blueprint")
  end
  plant.feed = extend_belt(spec.ports.fuel, -1).get_transport_line(1)
  local output = extend_belt(spec.ports.depleted, 1)
  plant.returnLanes = {output.get_transport_line(1),output.get_transport_line(2)}
  plant.fuelName = spec.ports.fuel.name
  plant.spentName = spec.ports.depleted.name
  plant.water = {}
  for _, port in ipairs(spec.ports.water) do
    local pipe = find("pipe", port.position)
    local step = directions[port.direction]
    local extension = assert(surface.create_entity{name="pipe", force=force,
      position={x=pipe.position.x-step[1],y=pipe.position.y-step[2]}}, "Water port is obstructed")
    plant.water[#plant.water+1] = {entity=extension, injected=0, perSecond=port.perSecond*1.1}
  end
  plant.spec = spec
  plant.spent = 0
  plant.powerSum = 0
  plant.powerSamples = 0
  plant.minimumMW = math.huge
  plant.minimumExchanger = math.huge
end

local function use_robots(plant, offset)
  local spec = plant.spec
  local surface, force = plant.surface, plant.force
  local ports = spec.ports.logistics
  local roboport = assert(surface.find_entity("roboport", translated(ports.roboport, offset)), "Missing roboport")
  local requester = assert(surface.find_entity("requester-chest", translated(ports.requester, offset)), "Missing requester")
  local provider = assert(surface.find_entity("active-provider-chest", translated(ports.provider, offset)), "Missing waste provider")
  local network = assert(roboport.logistic_network, "Roboport is outside the electric grid")
  local function external(name, position)
    local world = translated(position, offset)
    local chest = assert(surface.create_entity{name=name, position={world.x-4,world.y}, force=force}, "Cannot place a test logistics chest")
    assert(chest.logistic_network == network, "Fixture chest misses the logistics network")
    return chest.get_inventory(defines.inventory.chest)
  end
  assert(requester.logistic_network == network and provider.logistic_network == network, "Blueprint chests miss their logistics network")
  local fuel = external("passive-provider-chest", ports.requester)
  fuel.insert{name=plant.fuelName,count=20*#plant.reactors}
  local robots = roboport.get_inventory(defines.inventory.roboport_robot)
  assert(robots.insert{name="logistic-robot",count=10} == 10, "Could not seed the logistics network")
  plant.recovery = external("storage-chest", ports.provider)
  plant.feed = nil
  plant.returnLanes = {}
end

local function start_plant(name, surface)
  local force = game.create_force(name)
  if not surface then
    surface = game.create_surface(name)
    surface.generate_with_lab_tiles = true
  end
  return { name=name, surface=surface, force=force }
end

script.on_init(function()
  local ok, failure = pcall(function()
    local base, expanded = layouts["480"], layouts["800"]
    local grid = start_plant("base")
    local anchor = {x=0,y=0}
    local base_offset = place(grid, base, anchor)
    connect(grid, base, base_offset)
    local replica = start_plant("east-copy", grid.surface)
    local replica_offset = place(replica, base, {x=base.pitch.x,y=0})
    assert(replica_offset.x-base_offset.x == base.pitch.x and replica_offset.y == base_offset.y, "East repeat was not placed on its declared pitch")
    connect(replica, base, replica_offset)
    local fresh = start_plant("expanded")
    local expanded_offset = place(fresh, expanded, anchor)
    connect(fresh, expanded, expanded_offset)

    local overlay = start_plant("overlay")
    local old_offset, preserved = place(overlay, base, anchor)
    local aligned = {x=old_offset.x+base.ports.fuel.position.x-expanded.ports.fuel.position.x,
      y=old_offset.y+base.ports.fuel.position.y-expanded.ports.fuel.position.y}
    local delta = {x=aligned.x-expanded_offset.x, y=aligned.y-expanded_offset.y}
    local offset, _, additions = place(overlay, expanded, delta, aligned)
    assert(additions == expanded.entityCount - base.entityCount, "Overlay did not add exactly the missing equipment")
    for _, old in ipairs(preserved) do assert(old.valid, "Overlay removed existing equipment") end
    overlay.oldEntitiesPreserved = #preserved
    overlay.addedEntities = additions
    connect(overlay, expanded, offset)

    local efficient = start_plant("efficient")
    local efficient_offset = place(efficient, layouts["2400"], anchor)
    connect(efficient, layouts["2400"], efficient_offset)
    use_robots(efficient, efficient_offset)
    storage.plants = {grid, replica, fresh, overlay, efficient}
    storage.started = game.tick
  end)
  if not ok then finish({}, false, tostring(failure)) end
end)

local function summarize()
  local rows, passed = {}, true
  local minutes = fixture.measure / 3600
  for _, plant in ipairs(storage.plants) do
    local spec = plant.spec
    local average = plant.powerSum / plant.powerSamples
    local spent = plant.recovery and (plant.recovery.get_item_count(plant.spentName) - plant.recoveryStart) or plant.spent
    local water = {}
    for _, source in ipairs(plant.water) do
      water[#water+1] = {offeredPerSecond=source.perSecond, acceptedPerSecond=source.injected/(fixture.measure/60)}
    end
    local reactors = {}
    local expected = math.floor(minutes * spec.fuelPerMinute + 1e-6)
    local pass = average >= spec.ratedMW * 0.995 and plant.minimumMW >= spec.ratedMW * 0.99 and spent >= expected
    for _, reactor in ipairs(plant.reactors) do
      local active = reactor.chargingTicks / plant.powerSamples
      reactors[#reactors+1] = {neighbors=reactor.neighbors, nominalMW=reactor.nominalMW,
        minTemperature=reactor.minTemperature, maxTemperature=reactor.maxTemperature, fuelDutyFraction=active}
      if active < 0.99 then pass = false end
    end
    local thermal
    if not pass then
      thermal = {}
      for _, exchanger in ipairs(plant.exchangers) do
        if exchanger.temperature < 502 then
          thermal[#thermal+1] = {x=exchanger.position.x,y=exchanger.position.y,temperature=exchanger.temperature,
            status=exchanger.status,fluid=exchanger.get_fluid_contents()}
        end
      end
    end
    rows[#rows+1] = {name=plant.name, ratedMW=spec.ratedMW, averageMW=average, minimumMW=plant.minimumMW,
      measuredSeconds=fixture.measure/60, waterPorts=water, spentDelivered=spent, expectedSpent=expected,
      minimumHeatExchangerTemperature=plant.minimumExchanger, reactors=reactors, blueprintSha256=spec.sha256,
      oldEntitiesPreserved=plant.oldEntitiesPreserved, addedEntities=plant.addedEntities, coldExchangers=thermal,
      delivery=plant.recovery and "robots" or "belt",
      energyGJPerCell=average * fixture.measure / 60 / spent / 1000, pass=pass}
    passed = passed and pass
  end
  finish({plants=rows, warmupMinutes=fixture.warmup/3600,
    scope="Normal quality on lab tiles; fuel and spent cells travel through the declared belts or robot chests, rate-limited water at the blueprint ports, 110% electric load after startup."}, passed)
end

script.on_event(defines.events.on_tick, function(event)
  if not storage.started then return end
  local elapsed = event.tick-storage.started
  local measure = elapsed > fixture.warmup
  if elapsed <= 0 then return end
  for _, plant in ipairs(storage.plants) do
    if elapsed == (plant.recovery and 2400 or 900) then
      plant.socket.power_production = 0
      plant.socket.output_flow_limit = 0
      plant.socket.power_usage = plant.loadWatts
    end
    if plant.feed and elapsed % 30 == 1 then plant.feed.insert_at_back{name=plant.fuelName,count=1} end
    if plant.recovery and elapsed == fixture.warmup then
      plant.recoveryStart = plant.recovery.get_item_count(plant.spentName)
    end
    for _, line in ipairs(plant.returnLanes) do
      local collected = line.remove_item{name=plant.spentName,count=8}
      if measure then plant.spent = plant.spent + collected end
    end
    for _, source in ipairs(plant.water) do
      local added = source.entity.insert_fluid{name="water",amount=source.perSecond/60,temperature=15}
      if measure then source.injected = source.injected + added end
    end
    if measure and elapsed % 20 == 0 then
      local mw = 0
      for _, turbine in ipairs(plant.turbines) do mw = mw + turbine.energy_generated_last_tick * 60 / 1000000 end
      plant.powerSum = plant.powerSum + mw
      plant.powerSamples = plant.powerSamples + 1
      plant.minimumMW = math.min(plant.minimumMW, mw)
      for _, reactor in ipairs(plant.reactors) do
        local entity = reactor.entity
        reactor.minTemperature = math.min(reactor.minTemperature, entity.temperature)
        reactor.maxTemperature = math.max(reactor.maxTemperature, entity.temperature)
        if entity.burner.remaining_burning_fuel > 0 then reactor.chargingTicks = reactor.chargingTicks + 1 end
      end
      for _, exchanger in ipairs(plant.exchangers) do plant.minimumExchanger = math.min(plant.minimumExchanger, exchanger.temperature) end
    end
  end
  if elapsed == fixture.warmup + fixture.measure then summarize() end
end)
