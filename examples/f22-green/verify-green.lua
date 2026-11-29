local fixture = require("fixture")
local config = helpers.json_to_table(fixture.config)
local east = defines.direction.east
local west = defines.direction.west
local minute = 3600
local status_name = {}
for name, id in pairs(defines.entity_status) do status_name[id] = name end
local stages = config.stages
local first_role, second_role, output_role = stages[1].role, stages[2].role, stages[3].role
local first_unloaded = first_role .. "Unloaded"
local second_unloaded = second_role .. "Unloaded"
local output_loaded = output_role .. "Loaded"
local output_per_minute = output_role .. "PerGameMinute"

local function finish(passed, message)
  local report = storage.report or {}
  report.pass = passed
  report.engineVersion = script.active_mods.base
  report.activeMods = script.active_mods
  report.stage = storage.stage
  report.error = message
  helpers.write_file("train-throughput.json", helpers.table_to_json(report), false)
  script.finish_test(passed)
end

local function energize(surface, force)
  local supplied = {}
  local count = 0
  for _, pole in ipairs(surface.find_entities_filtered{type="electric-pole",force=force}) do
    local network = pole.electric_network_id
    local found = supplied[network]
    if network and not found then
      for y = -4, 4 do
        for x = -4, 4 do
          if not found then
            local args = {name="electric-energy-interface",position={pole.position.x+x,pole.position.y+y},
              force=force,snap_to_tile=true}
            if surface.can_place_entity(args) then
              local source = surface.create_entity(args)
              if source.electric_network_id == network then
                source.power_production = 50000000
                source.output_flow_limit = 50000000
                source.power_usage = 0
                found = true
                supplied[network] = true
                count = count+1
              else
                source.destroy()
              end
            end
          end
        end
      end
      assert(found, "Could not connect power fixture to network " .. network)
    end
  end
  assert(count > 0, "No electric networks found")
  return count
end

local function make(name, x, y, direction)
  local entity = storage.surface.create_entity{name=name,position={x,y},direction=direction,force="player"}
  assert(entity, ("Could not place fixture %s at %s,%s"):format(name,x,y))
  return entity
end

local function assign(train, stop)
  train.schedule = {current=1,records={{station=stop.backer_name,wait_conditions={{type="time",ticks=720000}}}}}
  train.manual_mode = false
end

local function launch(x, station)
  local head = make("locomotive",x,storage.mainY,east)
  head.get_fuel_inventory().insert{name="solid-fuel",count=20}
  local wagons = {}
  for index = 1, 4 do
    local wagon = make("cargo-wagon",x-7*index,storage.mainY,east)
    wagons[index] = wagon
  end
  assert(#head.train.carriages == 5,"Fixture did not couple a 1+4 train")
  station.trainHead = head
  station.wagons = wagons
  assign(head.train,station.stop)
end

local function place_blueprint(surface, force)
  local inventory = game.create_inventory(1)
  local blueprint = inventory[1]
  assert(blueprint.import_stack(fixture.blueprint) == 0,"Blueprint import failed")
  local entities = assert(blueprint.get_blueprint_entities(),"Blueprint has no entities")
  local outstanding = {}
  local first_stop_x
  for _, entry in ipairs(entities) do
    outstanding[entry.name] = (outstanding[entry.name] or 0)+1
    if entry.name=="train-stop" and entry.station==stages[1].name then first_stop_x=entry.position.x end
  end
  local ghosts = blueprint.build_blueprint{
    surface=surface,force=force,position={0,0},build_mode=defines.build_mode.normal,skip_fog_of_war=false
  }
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name=="tile-ghost" then ghost.silent_revive{raise_revive=false} end
  end
  local count = 0
  for attempt = 1, 2 do
    for _, ghost in ipairs(ghosts) do
      if ghost.valid and ghost.name=="entity-ghost" then
        local _, entity = ghost.silent_revive{raise_revive=false}
        if entity then
          count = count+1
          outstanding[entity.name] = (outstanding[entity.name] or 0)-1
        end
      end
    end
  end
  inventory.destroy()
  storage.report.placedEntities = count
  storage.report.blueprintEntities = #entities
  if count ~= #entities then
    local mismatched = {}
    for name, missing in pairs(outstanding) do
      if missing~=0 then mismatched[name] = missing end
    end
    storage.report.blueprintEntityCountDifferences = mismatched
  end
  assert(count == #entities,("Only %d of %d blueprint entities were built"):format(count,#entities))
  return assert(first_stop_x,"Blueprint does not name its first station " .. stages[1].name)
end

local function find_station(surface, spec)
  local found = surface.find_entities_filtered{type="train-stop",name="train-stop"}
  for _, stop in ipairs(found) do
    if stop.backer_name == spec.name then
      assert(stop.direction==east and stop.connected_rail,"Invalid rail connection at " .. spec.name)
      return stop
    end
  end
  error("Station missing from blueprint: " .. spec.name)
end

local function find_mainline(surface)
  local entry, exit
  for _, rail in ipairs(surface.find_entities_filtered{name="straight-rail"}) do
    if rail.direction==east or rail.direction==west then
      local p = rail.position
      if not entry or p.x<entry.x then entry=p end
      if not exit or p.x>exit.x then exit=p end
    end
  end
  assert(entry and exit and entry.x<exit.x and entry.y==exit.y,"Unable to identify both external ends of the eastbound mainline")
  return entry,exit
end

local function yard_stock()
  local counts = {}
  for _, station in ipairs(storage.yard) do
    local count = 0
    local occupied = 0
    for _, chest in ipairs(station.chests) do
      local amount = chest.get_inventory(defines.inventory.chest).get_item_count(station.item)
      count = count+amount
      if amount > 0 then occupied = occupied+1 end
    end
    counts[station.role] = {count=count,occupiedChests=occupied,chests=#station.chests,slotsPerChest=station.slots}
  end
  return counts
end

local function setup()
  storage.stage = "setup"
  storage.report = {targetPerGameMinute=config.targetPerMinute,trainTests={},
    fixture="External eastbound approaches, three 1+4 trains, periodic inbound wagon refill and outbound wagon counting, isolated power"}
  local surface = game.create_surface("Factory train throughput test")
  surface.generate_with_lab_tiles = true
  surface.request_to_generate_chunks({0,0},12)
  surface.force_generate_chunk_requests()
  local force = game.forces.player
  storage.report.enabledRecipes = config.enabledRecipes
  for _, recipe in ipairs(storage.report.enabledRecipes) do
    force.recipes[recipe].enabled = true
  end
  storage.surface = surface
  local first_stop_x = place_blueprint(surface,force)
  local first_stop = find_station(surface,stages[1])
  local geometry = config.interfaces
  local expected_first = geometry and geometry.stations[1].position
  storage.offset = {
    x=first_stop.position.x-(expected_first and expected_first.x or first_stop_x),
    y=first_stop.position.y-(expected_first and expected_first.y or 2)
  }
  storage.report.blueprintRelativeOriginInWorld = storage.offset
  storage.report.poweredNetworks = energize(surface,force)
  storage.yard = {}
  for index, spec in ipairs(stages) do
    local stop = find_station(surface,spec)
    local track = stop.connected_rail.position.y
    assert(stop.position.y==track+2,"Station does not face its south-side loader: " .. spec.name)
    if geometry then
      local expected = geometry.stations[index]
      assert(stop.position.x==expected.position.x+storage.offset.x
        and stop.position.y==expected.position.y+storage.offset.y and track==expected.trackY+storage.offset.y,
        "Station and rail position disagree with the interfaces manifest for " .. spec.name)
    end
    local y = track+2.5
    local x = stop.position.x
    local chests = surface.find_entities_filtered{name="iron-chest",area={{x-34,y-0.1},{x-7,y+0.1}}}
    assert(#chests==24,("Expected 24 buffer chests at %s, found %d"):format(spec.name,#chests))
    storage.yard[index] = {
      role=spec.role,item=spec.item,stop=stop,trackY=track,chests=chests,
      slots=#chests[1].get_inventory(defines.inventory.chest)
    }
  end

  local equipment = {}
  for _, kind in ipairs({"assembling-machine","inserter","logistic-robot","logistic-container","roboport"}) do
    equipment[kind] = surface.count_entities_filtered{type=kind,force=force}
  end
  if config.includeFurnaces then equipment.furnace=surface.count_entities_filtered{type="furnace",force=force} end
  storage.report.equipment = equipment
  storage.report.inserterCapacityBonus = force.inserter_stack_size_bonus
  assert(equipment["logistic-robot"]==0 and equipment["logistic-container"]==0 and equipment.roboport==0,
    "Blueprint contains logistics robots or their infrastructure")

  local west_rail, east_rail = find_mainline(surface)
  local entry, exit, track_y = west_rail.x,east_rail.x,west_rail.y
  storage.mainY = track_y
  local attachment = {entry=entry-storage.offset.x,exit=exit-storage.offset.x,trackY=track_y-storage.offset.y}
  if geometry then
    assert(attachment.entry==geometry.entry.x and attachment.exit==geometry.exit.x and attachment.trackY==geometry.entry.y,
      "Native mainline endpoints disagree with the interfaces manifest")
    storage.report.interfacesVerified = true
  end
  storage.report.mainlineFixtureAttachment = attachment
  for x = entry-114, entry-2, 2 do make("straight-rail",x,track_y,east) end
  for x = exit+2, exit+110, 2 do make("straight-rail",x,track_y,east) end
  for _, x in ipairs({entry-50.5,entry-2.5,exit+40.5}) do
    local signal = make("rail-signal",x,track_y+1.5,west)
    assert(signal.signal_state~=defines.signal_state.not_connected,"Unconnected fixture approach signal")
  end
  storage.exit = make("train-stop",exit+90,track_y+2,east)
  assert(storage.exit.connected_rail, "Exit fixture stop is unconnected")
  storage.exit.backer_name = "Fixture exit"
  storage.launchPosition = entry-16
  launch(storage.launchPosition,storage.yard[1])
  launch(entry-70,storage.yard[2])
  storage.stage = "inbound"
  storage.stageStarted = game.tick
end

local function refill(station, wagon_totals)
  local added = 0
  local stack_size = prototypes.item[station.item].stack_size
  for index, wagon in ipairs(station.wagons) do
    local inventory = wagon.get_inventory(defines.inventory.cargo_wagon)
    local stock = math.floor(#inventory*stack_size*0.8)
    local remaining = inventory.get_item_count(station.item)
    if remaining < stock then
      local amount = inventory.insert{name=station.item,count=stock-remaining}
      added = added+amount
      if wagon_totals then wagon_totals[index] = wagon_totals[index]+amount end
    end
  end
  return added
end

local function collect(station, wagon_totals)
  local removed = 0
  for index, wagon in ipairs(station.wagons) do
    local inventory = wagon.get_inventory(defines.inventory.cargo_wagon)
    local amount = inventory.remove{name=station.item,count=20000}
    removed = removed+amount
    if wagon_totals then wagon_totals[index] = wagon_totals[index]+amount end
  end
  return removed
end

local function arrivals(event)
  local all = true
  for _, station in ipairs(storage.yard) do
    local head = station.trainHead
    if not head or head.train.station ~= station.stop then all = false end
    if head and head.train.station == station.stop and not station.arrived then
      station.arrived = event.tick
      local wagons = {}
      local x, y = station.stop.position.x, station.trackY
      local arms = storage.surface.find_entities_filtered{type="inserter",
        area={{x-34,y+1.4},{x-7,y+1.6}}}
      for i, wagon in ipairs(station.wagons) do
        local linked = 0
        for _, arm in ipairs(arms) do
          if arm.pickup_target==wagon or arm.drop_target==wagon then linked = linked+1 end
        end
        wagons[i] = {unit=wagon.unit_number,x=wagon.position.x-storage.offset.x,linkedInserters=linked}
      end
      storage.report.trainTests[station.role] = {
        station=station.stop.backer_name,trackY=station.trackY-storage.offset.y,
        arrivalTick=event.tick,cargoWagons=wagons,locomotives=1
      }
    end
  end
  return all
end

local function describe_train(station)
  local head = station.trainHead
  if not head then return {} end
  return {position=head.position,state=head.train.state,speed=head.train.speed}
end

local function begin_departure(index, tick)
  storage.departing = index
  storage.stage = "departure"
  storage.stageStarted = tick
  assign(storage.yard[index].trainHead.train,storage.exit)
end

local function production_results(kind, count_key)
  local result = {}
  for _, entity in ipairs(storage.surface.find_entities_filtered{type=kind,force="player"}) do
    local recipe = entity.get_recipe()
    local name = recipe and recipe.name or "no-recipe"
    local entry = result[name] or {[count_key]=0,craftsFinished=0,statuses={}}
    entry[count_key] = entry[count_key]+1
    entry.craftsFinished = entry.craftsFinished+entity.products_finished
    local status = status_name[entity.status] or tostring(entity.status)
    entry.statuses[status] = (entry.statuses[status] or 0)+1
    result[name] = entry
  end
  return result
end

local function production_snapshot(report)
  if config.includeFurnaces then
    report.furnaces = production_results("furnace","furnaces")
  else
    report.assemblers = production_results("assembling-machine","assemblers")
  end
end

local function station_arms()
  local result = {}
  for _, station in ipairs(storage.yard) do
    local x, y = station.stop.position.x, station.trackY
    local summary = {}
    for _, arm in ipairs(storage.surface.find_entities_filtered{type="inserter",
      area={{x-34,y+3.4},{x-7,y+3.6}}}) do
      local status = status_name[arm.status] or tostring(arm.status)
      local pickup = arm.pickup_target
      local drop = arm.drop_target
      local key = status .. "/" .. (pickup and pickup.name or "none") .. "/" .. (drop and drop.name or "none")
      summary[key] = (summary[key] or 0)+1
    end
    result[station.role] = summary
  end
  return result
end

local function advance(event)
  local report = storage.report
  local tick = event.tick
  local elapsed = tick-storage.stageStarted
  local first, second, output = storage.yard[1], storage.yard[2], storage.yard[3]
  if storage.stage=="inbound" then
    local all = arrivals(event)
    if first.trainHead.train.speed~=0 and second.trainHead.train.speed~=0 then
      report.concurrentInboundMovement = true
    end
    refill(first)
    refill(second)
    if first.arrived and second.arrived and not output.trainHead then launch(storage.launchPosition,output) end
    if all then
      report.simultaneousDockedTrains = 3
      storage.stage = "warmup"
      storage.stageStarted = tick
    elseif elapsed >= 12000 then
      report.trainStates = {[first_role]=describe_train(first),[second_role]=describe_train(second),[output_role]=describe_train(output)}
      finish(false,"Timed out waiting for the three trains to dock")
    end
  elseif storage.stage=="warmup" then
    refill(first)
    refill(second)
    collect(output)
    if elapsed >= config.warmupTicks then
      report.warmupGameMinutes = config.warmupTicks/minute
      report.chestsAtMeasurementStart = yard_stock()
      report.measurement = {[first_unloaded]=0,[second_unloaded]=0,[output_loaded]=0,minuteCounts={}}
      if config.includeFurnaces then
        report.measurement.wagonCargo = {[first_role]={0,0,0,0},[second_role]={0,0,0,0},[output_role]={0,0,0,0}}
      end
      storage.previousOutput = 0
      storage.stage = "measure"
      storage.stageStarted = tick
    end
  elseif storage.stage=="measure" then
    local measured = report.measurement
    local wagons = measured.wagonCargo or {}
    measured[first_unloaded] = measured[first_unloaded]+refill(first,wagons[first_role])
    measured[second_unloaded] = measured[second_unloaded]+refill(second,wagons[second_role])
    measured[output_loaded] = measured[output_loaded]+collect(output,wagons[output_role])
    if elapsed%minute == 0 then
      measured.minuteCounts[#measured.minuteCounts+1] = measured[output_loaded]-storage.previousOutput
      storage.previousOutput = measured[output_loaded]
    end
    if elapsed >= config.measureTicks then
      measured.gameMinutes = config.measureTicks/minute
      measured[output_per_minute] = measured[output_loaded]/measured.gameMinutes
      measured[first_role.."PerGameMinute"] = measured[first_unloaded]/measured.gameMinutes
      measured[second_role.."PerGameMinute"] = measured[second_unloaded]/measured.gameMinutes
      production_snapshot(measured)
      measured.stationBeltInserters = station_arms()
      measured.chests = yard_stock()
      if config.includeFurnaces then
        measured.itemsTakenFromInputChests = {}
        for _, role in ipairs({first_role,second_role}) do
          measured.itemsTakenFromInputChests[role] =
            measured[role.."Unloaded"]+report.chestsAtMeasurementStart[role].count-measured.chests[role].count
        end
      end
      begin_departure(1,tick)
    end
  elseif storage.stage=="departure" then
    local station = storage.yard[storage.departing]
    if station.trainHead.train.station == storage.exit then
      report.trainTests[station.role].reachedExternalExitTick = tick
      for _, carriage in ipairs(station.trainHead.train.carriages) do carriage.destroy() end
      if storage.departing < #storage.yard then
        begin_departure(storage.departing+1,tick)
      else
        for _, dock in ipairs(storage.yard) do
          assert(not dock.stop.get_stopped_train(),"Train still at station " .. dock.stop.backer_name)
        end
        report.reserve = {start=yard_stock(),gameMinutes=config.reserveTicks/minute,stationTrains=0}
        storage.stage = "reserve"
        storage.stageStarted = tick
      end
    elseif elapsed >= 6000 then
      report.outboundTrainState = describe_train(station)
      finish(false,"Timed out waiting for " .. station.role .. " train to leave the module")
    end
  elseif storage.stage=="reserve" and elapsed >= config.reserveTicks then
    local reserve = report.reserve
    reserve.finish = yard_stock()
    local output_increase = reserve.finish[output_role].count-reserve.start[output_role].count
    local first_decrease = reserve.start[first_role].count-reserve.finish[first_role].count
    local second_decrease = reserve.start[second_role].count-reserve.finish[second_role].count
    reserve[output_role.."ChestIncrease"] = output_increase
    reserve[first_role.."ChestDecrease"] = first_decrease
    reserve[second_role.."ChestDecrease"] = second_decrease
    reserve[output_per_minute] = output_increase/reserve.gameMinutes
    production_snapshot(reserve)
    local adequate = report.measurement[output_per_minute]>=config.targetPerMinute
    local sustained = output_increase>0 and first_decrease>0 and second_decrease>0
    local allArms = true
    for _, result in pairs(report.trainTests) do
      for _, wagon in ipairs(result.cargoWagons) do
        if wagon.linkedInserters~=6 then allArms = false end
      end
    end
    report.allWagonsConnectedBySixInserters = allArms
    report.throughputTargetMet = adequate
    report.reserveContinuedProduction = sustained
    storage.stage = "complete"
    finish(adequate and allArms and sustained)
  end
end

script.on_init(function()
  local success, message = pcall(setup)
  if not success then finish(false,tostring(message)) end
end)

script.on_nth_tick(30,function(event)
  if not storage.stageStarted or event.tick==0 then return end
  local success, message = pcall(advance,event)
  if not success then finish(false,tostring(message)) end
end)
