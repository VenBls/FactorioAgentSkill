local fixture = require("fixture")
local config = helpers.json_to_table(fixture.config)
local sides = {"north", "east", "south", "west"}
local directions = {[0]={0,-1}, [4]={1,0}, [8]={0,1}, [12]={-1,0}}
local turns = {[0]="u-turn", [1]="left", [2]="straight", [3]="right"}
local train_states = {}
for name, value in pairs(defines.train_state) do train_states[value] = name end

local function finish(passed, error_message)
  local report = storage.report or {}
  report.pass, report.error = passed, error_message
  report.engineVersion, report.blueprintSha256 = script.active_mods.base, config.sha256
  report.bounds, report.ports = config.bounds, config.ports
  report.moduleEntityCount, report.fixtureEntityCount = config.moduleEntities, config.fixtureEntities
  report.scope = "One signaled intersection, two lanes in each direction on each arm. Separate automatic runs of one locomotive and four wagons from every incoming lane to every outgoing lane."
  if storage.active then
    local train = storage.active.locomotive.train
    report.pending = { route=storage.active.route, state=train_states[train.state], speed=train.speed,
      position=storage.active.locomotive.position, hasPath=train.has_path }
  end
  helpers.write_file("roundabout.json", helpers.table_to_json(report), false)
  script.finish_test(passed)
end

local function map(p)
  return {x=p.x+storage.offset.x, y=p.y+storage.offset.y}
end

local function place(surface, force)
  surface.generate_with_lab_tiles = true
  surface.request_to_generate_chunks({0,0}, 7)
  surface.force_generate_chunk_requests()

  local inventory = game.create_inventory(1)
  local stack = inventory[1]
  assert(stack.import_stack(fixture.blueprint) == 0, "Roundabout fixture import failed")
  local ghosts = stack.build_blueprint{surface=surface, force=force, position={0,0}, skip_fog_of_war=false}
  local count = 0
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then count = count + 1 end
    end
  end
  inventory.destroy()
  assert(count == config.fixtureEntities,("Roundabout fixture revived %d out of %d entities"):format(count,config.fixtureEntities))
  storage.report.placed = count
end

local function setup()
  local surface = game.create_surface("four-way-roundabout-test")
  local force = game.forces.player
  storage.surface, storage.force = surface, force
  storage.report = { routes={}, signals={}, routesExpected=64, routesPassed=0 }
  place(surface, force)

  local stations_by_name = {}
  for _, station in ipairs(surface.find_entities_filtered{name="train-stop"}) do
    stations_by_name[station.backer_name] = station
  end
  local anchor = config.stops.north[1]
  local actual = assert(stations_by_name[anchor.station], "Missing the alignment station").position
  storage.offset = {x=actual.x-anchor.position.x, y=actual.y-anchor.position.y}
  storage.stations = {}
  for _, side in ipairs(sides) do
    storage.stations[side] = {}
    for _, fixture_stop in ipairs(config.stops[side]) do
      local stop = assert(stations_by_name[fixture_stop.station], "Missing test exit " .. fixture_stop.station)
      local expected = map(fixture_stop.position)
      assert(stop.connected_rail and stop.position.x == expected.x and stop.position.y == expected.y,
        "Test exit is disconnected or moved " .. fixture_stop.station)
      table.insert(storage.stations[side],stop)
    end
  end

  for _, spec in ipairs(config.signals) do
    local signal = assert(surface.find_entity(spec.name,map(spec.position)), "Missing roundabout signal")
    local rails = signal.get_connected_rails()
    local row = {name=spec.name, position=spec.position, direction=signal.direction, connectedRails=#rails}
    table.insert(storage.report.signals,row)
    assert(signal.direction == spec.direction and #rails > 0,
      ("Unattached %s at %.1f,%.1f facing %s"):format(spec.name,spec.position.x,spec.position.y,tostring(signal.direction)))
  end

  storage.plan = {}
  for si, from in ipairs(sides) do
    for incoming_lane=1,2 do
      for ei, to in ipairs(sides) do
        for outgoing_lane=1,2 do
          table.insert(storage.plan,{from=from, incomingLane=incoming_lane, to=to, outgoingLane=outgoing_lane, turn=turns[(ei-si)%4]})
        end
      end
    end
  end
  storage.next = 1
end

local function launch(tick)
  local route = storage.plan[storage.next]
  local incoming = config.ports[route.from].incoming[route.incomingLane]
  local step = directions[incoming.direction]
  local origin = map(incoming.position)
  local function vehicle(name, distance)
    local position = {x=origin.x-step[1]*distance, y=origin.y-step[2]*distance}
    local entity = assert(storage.surface.create_entity{name=name,position=position,direction=incoming.direction,force=storage.force},
      "Could not place test vehicle " .. name)
    return entity
  end
  local locomotive = vehicle("locomotive",25)
  assert(locomotive.get_fuel_inventory().insert{name="coal",count=50} == 50)
  local carriages = {locomotive}
  for index=1,4 do table.insert(carriages,vehicle("cargo-wagon",25+7*index)) end
  assert(#locomotive.train.carriages == 5,"Test vehicles did not couple into one 1+4 train")
  local destination = storage.stations[route.to][route.outgoingLane]
  locomotive.train.schedule = {current=1,records={{station=destination.backer_name,wait_conditions={{type="time",ticks=720000}}}}}
  locomotive.train.manual_mode = false
  storage.active = {locomotive=locomotive, carriages=carriages, destination=destination, route=route, startTick=tick}
end

local function update(tick)
  if not storage.active then
    if storage.next > #storage.plan then finish(true) else launch(tick) end
    return
  end
  local active = storage.active
  local train = active.locomotive.train
  if train.station == active.destination then
    local record = active.route
    record.ticks = tick-active.startTick
    record.carriages = #train.carriages
    table.insert(storage.report.routes,record)
    storage.report.routesPassed = #storage.report.routes
    for i = #active.carriages, 1, -1 do active.carriages[i].destroy() end
    storage.next = storage.next + 1
    storage.active = nil
  elseif tick-active.startTick >= 7200 then
    finish(false,"A 1+4 train did not reach its designated exit lane")
  end
end

script.on_init(function()
  local ok, error_message = pcall(setup)
  if not ok then finish(false,tostring(error_message)) end
end)

script.on_nth_tick(10,function(event)
  local ok, error_message = pcall(update,event.tick)
  if not ok then finish(false,tostring(error_message)) end
end)
