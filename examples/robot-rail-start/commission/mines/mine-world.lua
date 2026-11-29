local spec = helpers.json_to_table(require("rail_start_fixture"))
local plan = spec.plan
local mode = script.test_arg == "inspect" and "inspect" or spec.mode
local probe_ticks = spec.auditTicks
local finished, test_tick, test_result, test_train, observe_campus

local function write_report(value)
  helpers.write_file("mine-" .. mode .. ".json", helpers.table_to_json(value), false)
end

local function local_build(surface, force, event)
  local drill_obstacles = 0
  local rock = {["big-rock"]=true, ["huge-rock"]=true, ["big-sand-rock"]=true,
    ["rock-big"]=true, ["rock-huge"]=true, ["sand-rock-big"]=true}
  -- Mining drills cannot be calibrated on the resource-free laboratory surface.
  for _, row in ipairs(plan.drills) do
    local p = row.position
    local args = {name="electric-mining-drill", position=p, force=force}
    if not surface.can_place_entity(args) then
      local area = {{p.x-1.4,p.y-1.4},{p.x+1.4,p.y+1.4}}
      for _, obstacle in ipairs(surface.find_entities_filtered{area=area, type={"tree","simple-entity"}}) do
        if obstacle.type == "tree" or rock[obstacle.name] then
          assert(obstacle.destroy(), "Could not clear the planned drill footprint")
          drill_obstacles = drill_obstacles + 1
          if surface.can_place_entity(args) then break end
        end
      end
    end
  end
  local placement = construction.place_blueprint(surface, force, {
    id=plan.id, blueprint=spec.blueprint, origin={x=0, y=0}, position=plan.blueprintOrigin,
    clearCollisions={natural=true},
  })
  assert(placement.placed == plan.entityCount, "Unexpected entity count")
  local stop = construction.at_train_stop(surface, plan.station)
  assert(stop.connected_rail and stop.backer_name == plan.station.label, "New stop has no connecting rail")
  if plan.powerConnection then
    construction.connect_one(construction.find_exact(surface, plan.powerConnection.from),
      construction.find_exact(surface, plan.powerConnection.to), {})
  end
  -- Two wagons share each feed belt. Constrain only the leading bank of each pair.
  for _, wagon in ipairs({2, 4}) do
    for index=(wagon-1)*6+1,wagon*6 do
      local entity = construction.find_exact(surface, {name="steel-chest", position=plan.station.buffers[index]})
      entity.get_inventory(defines.inventory.chest).set_bar(3)
    end
  end
  local chart_tag = force.add_chart_tag(surface, {
    position=stop.position, icon={type="item", name=plan.item}, text=plan.id .. " · " .. plan.station.label,
  })
  assert(chart_tag, "The mine map label could not be placed")
  local nuclear = spec.campus and campus.build(surface, force, plan, spec.campus)
  local calibration = game.surfaces[construction.calibration_name]
  if calibration then assert(game.delete_surface(calibration), "Could not clean up the calibration surface") end
  return {pass=true, tick=event.tick, engineVersion=script.active_mods.base, positioned=placement.placed,
    cleared=placement.clearedCollisions, clearedDrillObstacles=drill_obstacles,
    foundation=placement.foundationTiles, station=stop.position, nuclear=nuclear}
end

local function verify_start(surface, force, event)
  local stop = construction.at_train_stop(surface, plan.station)
  assert(stop.connected_rail and stop.backer_name == plan.station.label and stop.trains_limit == plan.station.trainLimit,
    "Saved station interface does not match the plan")
  local colocated = {}
  for _, row in ipairs(plan.drills) do
    local drill = construction.find_exact(surface, {name="electric-mining-drill", position=row.position})
    local n = surface.count_entities_filtered{area=drill.mining_area, name=plan.item, type="resource"}
    assert(n > 0, "Drill covers no natural " .. plan.item .. " at " .. helpers.table_to_json(drill.position))
    colocated[#colocated+1] = drill
  end
  local incoming, fleet_count = 0, 0
  local candidates = {}
  for _, train in ipairs(fleet.find(surface, force.name)) do
    fleet_count = fleet_count + 1
    assert(not train.manual_mode, "Existing train reverted to manual")
    local records = fleet.records(train)
    if records[1] and records[1].station == stop.backer_name then
      candidates[#candidates+1] = train.id
      local path = game.train_manager.request_train_path{type="all-goals-accessible", train=train, goals={stop}}
      if path.accessible[1] then incoming = incoming + 1 end
    end
  end
  local expected_fleet = spec.campus and 47 or 45
  assert(fleet_count == expected_fleet and incoming > 0, "No automatic train for this material can enter the mine")
  local stock = {}
  local train = construction.spawn_consist(surface, force, plan.station.railCenter, "cargo-wagon", 4, stock)
  local goals = {}
  for _, destination in ipairs(surface.find_entities_filtered{type="train-stop", force=force}) do
    if destination ~= stop then goals[#goals+1] = destination end
  end
  local routes = game.train_manager.request_train_path{type="all-goals-accessible", train=train, goals=goals}
  local reachable, receivers = 0, {}
  for index, ok in ipairs(routes.accessible) do
    if ok then
      reachable = reachable + 1
      if goals[index].backer_name == plan.receiver then receivers[#receivers+1] = goals[index].position end
    end
  end
  assert(reachable == #goals and #receivers > 0, "New mine cannot route to the existing network and its receiver")
  if spec.campus then
    for _, entity in ipairs(stock) do entity.destroy() end
  end
  return {pass=true, tick=event.tick, stop=stop.backer_name, position=stop.position, stationLimit=stop.trains_limit,
    automaticExisting=fleet_count, candidateTrains=candidates, candidateTrainsWithPath=incoming,
    outgoingReachable=reachable, outgoingGoals=#goals, receiver=plan.receiver, receiverPositions=receivers,
    sampledTicks=probe_ticks}, {train=train, drills=colocated}
end

local function tick(event)
  if mode == "inspect" then
    write_report({pass=true, tick=event.tick})
    finished = true
    script.finish_test(true)
    return
  end
  local surface = assert(game.surfaces.nauvis, "Nauvis is missing")
  local force = assert(game.forces.player, "Player force is missing")
  if mode == "build" then
    write_report(local_build(surface, force, event))
    finished = true
    return
  end
  if not test_tick then
    test_result, test_train = verify_start(surface, force, event)
    test_tick = event.tick + probe_ticks
    if spec.campus then test_result.nuclear, observe_campus = campus.observe(surface, force, plan, spec.campus) end
  end
  if observe_campus then
    if (event.tick - test_result.tick) % 15 == 0 then observe_campus() end
    if event.tick < test_tick then return end
    local nuclear = test_result.nuclear
    test_result.pass = nuclear.watts > 0 and nuclear.recoveredBatches > 0 and nuclear.fuelCrafts > 0 and
      nuclear.oreDestVisits > 0 and nuclear.oreCargoOnArrival > 0 and nuclear.acidUnloadedHigh > 0
    if not test_result.pass then test_result.error = "Campus trains, generation and spent-rod return did not all run during the audit" end
    write_report(test_result)
    finished = true
    script.finish_test(test_result.pass)
    return
  end
  if event.tick < test_tick then return end
  local power, cargo, wagon_loads = 0, 0, {}
  for _, drill in ipairs(test_train.drills) do
    if drill.is_connected_to_electric_network() and drill.energy > 0 then power = power + 1 end
  end
  assert(power == #test_train.drills, "At least one mining drill has no power")
  for _, wagon in ipairs(test_train.train.cargo_wagons) do
    local count = wagon.get_inventory(defines.inventory.cargo_wagon).get_item_count(plan.item)
    assert(count > 0, "A wagon received no naturally mined material")
    wagon_loads[#wagon_loads+1] = count
    cargo = cargo + count
  end
  assert(cargo > 0, "Naturally mined material never reached the test train")
  test_result.poweredDrills = power
  test_result.naturalCargo = cargo
  test_result.wagonLoads = wagon_loads
  write_report(test_result)
  finished = true
  script.finish_test(true)
end

require("event_handler").add_lib{events={[defines.events.on_tick]=function(event)
  if finished then return end
  local ok, problem = pcall(tick, event)
  if ok then return end
  write_report({pass=false, error=tostring(problem)})
  finished = true
  if mode ~= "build" then script.finish_test(false) end
end}}
