local fixture = require("fixture")
local config = helpers.json_to_table(fixture.config)
local steps = {[0]={0,-1}, [4]={1,0}, [8]={0,1}, [12]={-1,0}}
local names = {}
for name, value in pairs(defines.train_state) do names[value] = name end
local state_names = {}
for name, value in pairs(defines.entity_status) do state_names[value] = name end

local function finish(pass, error_message)
  local report = { pass=pass, error=error_message, engineVersion=script.active_mods.base, blueprintSha256=config.sha256,
    case="Two isolated copies of the same four-stop track blueprint. Each train loads out of station buffers, runs to the marked unloading stop, and transfers into its station buffers. Only downstream cargo belt arms were removed to measure exact chest totals." }
  for _, test in ipairs(storage.cases or {}) do report[test.medium] = test.report end
  helpers.write_file("rail-docks.json", helpers.table_to_json(report), false)
  script.finish_test(pass)
end

local function add(a, b) return {x=a.x+b.x, y=a.y+b.y} end
local function less(a, b) return {x=a.x-b.x, y=a.y-b.y} end
local function locate(surface, name, position)
  return assert(surface.find_entity(name, position), ("Missing %s at %.1f,%.1f"):format(name, position.x, position.y))
end

local function place(surface, force)
  local inventory = game.create_inventory(1)
  local stack = inventory[1]
  assert(stack.import_stack(fixture.blueprint) == 0, "Cannot load rail fixture")
  local expected = #stack.get_blueprint_entities()
  surface.request_to_generate_chunks({0,0},10)
  surface.force_generate_chunk_requests()
  local ghosts = stack.build_blueprint{surface=surface, force=force, position={0,0}, skip_fog_of_war=false}
  local placed = 0
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, revived = ghost.silent_revive{raise_revive=false}
      if revived then placed = placed + 1 end
    end
  end
  assert(placed == expected, "Incomplete rail build " .. placed .. "/" .. expected)
  inventory.destroy()
  return placed
end

local function power(surface, force, pole)
  local function try_source(center)
    for dy=-5,5 do
      for dx=-5,5 do
        local position = {x=center.position.x+dx, y=center.position.y+dy}
        local spec = {name="electric-energy-interface", position=position, force=force, snap_to_tile=true}
        if surface.can_place_entity(spec) then
          local source = assert(surface.create_entity(spec))
          if source.electric_network_id == pole.electric_network_id then
            source.power_production, source.output_flow_limit = 5000000, 5000000
            return true
          end
          source.destroy()
        end
      end
    end
    return false
  end
  if try_source(pole) then return end
  for _, shift in ipairs({{-6,-6},{0,-7},{6,-6},{6,6},{0,7},{-6,6}}) do
    local position = {x=pole.position.x+shift[1], y=pole.position.y+shift[2]}
    local spec = {name="substation", position=position, force=force, snap_to_tile=true}
    if surface.can_place_entity(spec) then
      local feeder = assert(surface.create_entity(spec))
      local connector_id = defines.wire_connector_id.pole_copper
      feeder.get_wire_connector(connector_id,true).connect_to(pole.get_wire_connector(connector_id,true))
      if feeder.electric_network_id == pole.electric_network_id and try_source(feeder) then return end
      feeder.destroy()
    end
  end
  error(("Power fixture could not join dock pole at %.1f,%.1f"):format(pole.position.x,pole.position.y))
end

local function dock(surface, force, spec, offset, stop)
  assert(stop.connected_rail, "Unconnected station " .. spec.label)
  local buffers, equipment = {}, {}
  local direction = steps[spec.station.direction]
  local inside = {x=-direction[2], y=direction[1]}
  local is_fluid = spec.fluid ~= nil
  for _, pos in ipairs(spec.buffers) do
    local location = add(pos,offset)
    buffers[#buffers+1] = locate(surface, is_fluid and "storage-tank" or "steel-chest", location)
    if is_fluid then
      local pump_position = {x=location.x-direction[1]-2.5*inside.x, y=location.y-direction[2]-2.5*inside.y}
      equipment[#equipment+1] = locate(surface,"pump",pump_position)
    else
      equipment[#equipment+1] = locate(surface,"fast-inserter",less(location,inside))
      if spec.mode == "unload" then locate(surface,"fast-inserter",add(location,inside)).destroy() end
    end
  end
  local powered_networks = {}
  for _, pos in ipairs(spec.powerPoints) do
    local pole = locate(surface,"medium-electric-pole",add(pos,offset))
    local key = assert(pole.electric_network_id)
    if not powered_networks[key] then
      power(surface,force,pole)
      powered_networks[key] = true
    end
  end
  return { stop=stop, direction=direction, equipment=equipment, buffers=buffers, label=spec.label,
    mode=spec.mode, railCenter=add(spec.railCenter.position,offset) }
end

local function schedule(locomotive, stop)
  locomotive.train.schedule = {current=1, records={{station=stop.backer_name, wait_conditions={{type="time", ticks=720000}}}}}
  locomotive.train.manual_mode = false
end

local function create_train(surface, force, test)
  local face = test.direction
  local function create(name, distance)
    local point = test.load.railCenter
    return assert(surface.create_entity{name=name, position={x=point.x-face[1]*distance, y=point.y-face[2]*distance},
      direction=test.direction_code, force=force}, "Could not place " .. name)
  end
  local locomotive = create("locomotive",16)
  assert(locomotive.get_fuel_inventory().insert{name="coal",count=50} == 50)
  local carriages = {}
  for i=1,4 do carriages[i] = create(test.is_fluid and "fluid-wagon" or "cargo-wagon", 16+i*7) end
  assert(#locomotive.train.carriages == 5,"Rolling stock does not form one 1+4 consist")
  schedule(locomotive,test.load.stop)
  return locomotive, carriages
end

local function count(entity,test)
  if test.is_fluid then return entity.get_fluid_count(test.material) end
  local kind = entity.name == "cargo-wagon" and defines.inventory.cargo_wagon or defines.inventory.chest
  return entity.get_inventory(kind).get_item_count(test.material)
end

local function setup_case(is_fluid)
  local medium = is_fluid and "fluid" or "cargo"
  local surface = game.create_surface("dock-transfer-" .. medium)
  surface.generate_with_lab_tiles = true
  surface.always_day = true
  local force = game.forces.player
  local placed = place(surface,force)
  local specs, stops = {}, {}
  for _, spec in ipairs(config.stops) do
    if (spec.fluid ~= nil) == is_fluid then specs[spec.mode] = spec end
  end
  for _, entity in ipairs(surface.find_entities_filtered{name="train-stop"}) do
    for role,spec in pairs(specs) do if entity.backer_name == spec.label then stops[role] = entity end end
  end
  local offset = less(assert(stops.load).position,specs.load.station.position)
  assert(stops.unload.position.x == specs.unload.station.position.x+offset.x and
    stops.unload.position.y == specs.unload.station.position.y+offset.y,"Station offset changed between docks")
  local test = { phase="approach-load", medium=medium, material=specs.load.item or specs.load.fluid,
    direction_code=specs.load.station.direction, direction=steps[specs.load.station.direction], is_fluid=is_fluid,
    load=dock(surface,force,specs.load,offset,stops.load), unload=dock(surface,force,specs.unload,offset,stops.unload),
    report={ medium=medium, placedEntities=placed, blueprintOffset=offset, from=specs.load.label, to=specs.unload.label,
      load={}, unload={}, seedBuffered={}, locomotiveCount=1, wagonCount=4 } }
  for index, buffer in ipairs(test.load.buffers) do
    if is_fluid then
      buffer.set_fluid(1,{name=test.material, amount=16000, temperature=prototypes.fluid[test.material].default_temperature})
    else
      local amount = 120 + 30 * math.ceil(index/6)
      assert(buffer.get_inventory(defines.inventory.chest).insert{name=test.material, count=amount} == amount)
    end
  end
  for index, buffer in ipairs(test.load.buffers) do test.report.seedBuffered[index] = count(buffer,test) end
  test.locomotive, test.wagons = create_train(surface,force,test)
  return test
end

local function audit(test,dock,record)
  local offset = test.report.blueprintOffset
  record.station = less(dock.stop.position,offset)
  record.buffers, record.equipment, record.wagons = {}, {}, {}
  for index, arm in ipairs(dock.equipment) do
    local pair = {position=less(arm.position,offset), direction=arm.direction, status=state_names[arm.status]}
    if test.is_fluid then
      local connections = arm.get_fluid_box_pipe_connections(1) or {}
      for _, entry in ipairs(connections) do
        if entry.target then
          pair.pipeTarget = entry.target.name
          pair.targetPosition = less(entry.target.position,offset)
        end
      end
    else
      local target = dock.mode == "load" and arm.drop_target or arm.pickup_target
      if target and target.name == "cargo-wagon" then pair.wagon = target.unit_number end
    end
    record.equipment[index] = pair
  end
  for index, buffer in ipairs(dock.buffers) do record.buffers[index] = count(buffer,test) end
  for index,wagon in ipairs(test.wagons) do
    local linked = 0
    for _, equipment in ipairs(record.equipment) do if equipment.wagon == wagon.unit_number then linked = linked + 1 end end
    record.wagons[index] = {unit=wagon.unit_number, position=less(wagon.position,offset), amount=count(wagon,test),
      linkedInserters=not test.is_fluid and linked or nil}
  end
end

local function total(rows)
  local result = 0
  for _, value in ipairs(rows) do result = result + value end
  return result
end

local function good_load(test)
  local load = test.report.load
  if test.is_fluid then
    for _, wagon in ipairs(load.wagons) do if wagon.amount < 1000 then return false end end
    return total(test.report.seedBuffered) - total(load.buffers) >= 4000
  end
  for index, wagon in ipairs(load.wagons) do
    if wagon.linkedInserters ~= 6 or wagon.amount ~= 6*(120+30*index) then return false end
  end
  return total(load.buffers) == 0
end

local function good_unload(test)
  local unload = test.report.unload
  local loaded = 0
  for index, wagon in ipairs(unload.wagons) do
    local earlier = test.report.load.wagons[index].amount
    loaded = loaded + earlier
    wagon.delivered = earlier - wagon.amount
    if test.is_fluid then
      if wagon.amount > 0.5 or wagon.delivered < 1000 then return false end
    else
      if wagon.linkedInserters ~= 6 or wagon.amount ~= 0 then return false end
      local sum = 0
      for k=6*(index-1)+1, 6*index do sum = sum+unload.buffers[k] end
      if sum ~= earlier then return false end
    end
  end
  return total(unload.buffers) >= loaded*(test.is_fluid and 0.95 or 1)
end

local function update(test,tick)
  if test.phase == "complete" then return end
  local train = test.locomotive.train
  local report = test.report
  report.phase = test.phase
  report.train = {position=less(test.locomotive.position,report.blueprintOffset), speed=train.speed, state=names[train.state]}
  if train.station == test.load.stop and test.phase == "approach-load" then
    report.load.arrivalTick = report.load.arrivalTick or tick
    audit(test,test.load,report.load)
    local minimum = test.is_fluid and 900 or 60
    if tick-report.load.arrivalTick >= minimum and good_load(test) then
      report.load.completedTick = tick
      test.phase = "approach-unload"
      schedule(test.locomotive,test.unload.stop)
    end
  elseif train.station == test.unload.stop and test.phase == "approach-unload" then
    report.unload.arrivalTick = report.unload.arrivalTick or tick
    audit(test,test.unload,report.unload)
    if good_unload(test) then
      report.unload.completedTick = tick
      report.phase = "complete"
      test.phase = "complete"
    end
  end
end

script.on_init(function()
  storage.cases = {}
  local ok, error_message = pcall(function()
    table.insert(storage.cases,setup_case(false))
    table.insert(storage.cases,setup_case(true))
  end)
  if not ok then finish(false,tostring(error_message)) end
end)

script.on_nth_tick(15,function(event)
  local ok, error_message = pcall(function()
    local all = true
    for _, test in ipairs(storage.cases) do
      update(test,event.tick)
      all = all and test.phase == "complete"
    end
    if all then finish(true)
    elseif event.tick >= 16000 then finish(false,"Timed out waiting for both train transfers") end
  end)
  if not ok then finish(false,tostring(error_message)) end
end)
