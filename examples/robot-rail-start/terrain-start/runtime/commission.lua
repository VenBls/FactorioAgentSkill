local spec = helpers.json_to_table(require("rail_start_fixture"))
local state, finished

local function output(name, value)
  helpers.write_file(name .. ".json", helpers.table_to_json(value), false)
end

local function inspect(event)
  local surface = assert(game.surfaces.nauvis)
  local force = game.forces.player
  assert(#fleet.find(surface, force) == 0, "Expected the fresh native build to have no trains")
  audit.starter(surface, force, spec)
  output("terrain-activation-inspect", {pass=true,tick=event.tick})
  finished = true
  script.finish_test(true)
end

local raw = {["iron-ore"]=true,["copper-ore"]=true,coal=true,stone=true}
local mall_core = {["iron-plate"]=true,["copper-plate"]=true,["steel-plate"]=true,["electronic-circuit"]=true}

local function wave_priority(route)
  local district, item = route.berth.district, route.material
  if district == "services" or (district == "power" and (item == "water" or item == "coal")) then return 0 end
  if district == "smelters" and raw[item] then return 1 end
  if district == "mall-bulk" and mall_core[item] then return 2 end
  if item == "crude-oil" or (district == "circuits" and item == "plastic-bar")
    or (item == "sulfuric-acid" and route.destination == "铀矿|硫酸|输入") then return 3 end
  if district == "mall-bulk" then return 4 end
  return 5
end

local function place_trains(surface, force)
  local stations, occupied, launch = {}, {}, {}
  local interrupts = dispatch.interrupts(spec.demand)
  for _, stop in ipairs(surface.find_entities_filtered{name="train-stop",force=force}) do
    local group = stations[stop.backer_name] or {}
    group[#group+1] = stop
    stations[stop.backer_name] = group
  end
  for _, route in ipairs(spec.demand.trains) do
    local receiving = construction.at_train_stop(surface, route.berth)
    assert(receiving.connected_rail and receiving.backer_name == route.destination, "Incomplete receiving dock " .. route.destination)
    assert(not occupied[receiving.unit_number], "More than one train assigned to " .. route.destination)
    occupied[receiving.unit_number] = true
    if route.departurePriority then receiving.train_stop_priority = route.departurePriority end
    local stock = {}
    local train = construction.spawn_consist(surface, force, route.berth.railCenter, route.wagon, route.wagonCount, stock)
    dispatch.cargo_capacity(train, route, true)
    assert(stock[1].get_fuel_inventory().insert{name="coal",count=spec.demand.startingCoal} == spec.demand.startingCoal)
    train.manual_mode = true
    local schedule = train.get_schedule()
    schedule.group = route.group
    schedule.set_records(dispatch.records(route))
    schedule.set_interrupts(interrupts)
    local sources = assert(stations[route.source], "Missing native source " .. route.source)
    local reach = game.train_manager.request_train_path{type="all-goals-accessible",train=train,goals=sources}
    local accessible = false
    for _, path in pairs(reach.accessible) do if path then accessible = true end end
    assert(accessible, "New rolling stock cannot depart toward " .. route.source .. " from " .. route.destination)
    launch[#launch+1] = {train=train,priority=wave_priority(route),index=#launch+1}
  end
  table.sort(launch, function(a,b) return a.priority < b.priority or (a.priority == b.priority and a.index < b.index) end)
  local ordered = {}
  for _, row in ipairs(launch) do ordered[#ordered+1] = row.train end
  return ordered
end

local function activate(event)
  if not state then
    local surface, force = assert(game.surfaces.nauvis), game.forces.player
    assert(#fleet.find(surface, force) == 0, "Fresh activation may only add trains to an empty roster")
    if spec.demand.trains[1].loading.type == "full" then audit.station_limits(surface, force, true) end
    local caps = loading.prepare(surface, spec.stationSpecs, {loadingStacks=2})
    local trains = place_trains(surface, force)
    state = {surface=surface, force=force, trains=trains, nextWave=event.tick, firstTick=event.tick, released=0, releases={}, loading=caps}
  end
  if state.released < #state.trains and event.tick >= state.nextWave then
    local next_index = math.min(#state.trains, state.released + spec.batchSize)
    for index = state.released + 1, next_index do
      local train = state.trains[index]
      fleet.start(train)
      state.releases[#state.releases+1] = {id=train.id, group=train.get_schedule().group, tick=event.tick}
    end
    state.released = next_index
    state.nextWave = event.tick + (next_index == #state.trains and spec.quietTicks or spec.batchSpacing)
  end
  if state.released == #state.trains and event.tick >= state.nextWave then
    audit.roster(state.surface, state.force, spec)
    local summary = fleet.snapshot(state.surface, state.force)
    output("terrain-activation", {pass=true,engineVersion=script.active_mods.base,
      initialTick=state.firstTick,savedTick=event.tick,automatic=summary.automatic,trains=summary.trains,
      releases=state.releases,loading=state.loading})
    finished = true
  end
end

require("event_handler").add_lib{events={
  [defines.events.on_tick]=function(event)
    if finished then return end
    local is_inspect = script.test_arg == "inspect"
    local ok, problem = pcall(is_inspect and inspect or activate, event)
    if ok then return end
    output(is_inspect and "terrain-activation-inspect" or "terrain-activation", {pass=false,error=tostring(problem)})
    finished = true
    if is_inspect then script.finish_test(false) end
  end,
}}
