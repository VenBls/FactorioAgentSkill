local spec = helpers.json_to_table(require("rail_start_fixture"))
local finished

local function cancel_legacy_returns(schedule, destination, cargo)
  local removed = 0
  local records = schedule.get_records()
  for index = #records, 1, -1 do
    local entry = records[index]
    local wait = entry.wait_conditions or {}
    if entry.created_by_interrupt and entry.station == destination and #wait == 1
        and wait[1].type == "time" and wait[1].ticks == 60 then
      assert(cargo < 0.05, "Legacy empty return unexpectedly carries freight")
      schedule.remove_record{schedule_index=index}
      removed = removed + 1
    end
  end
  return removed
end

local function update_cargo_cycle(schedule, route)
  local regular = 0
  local wanted = dispatch.records(route)
  for index, record in ipairs(schedule.get_records()) do
    if not record.temporary and not record.created_by_interrupt then
      regular = regular + 1
      local position = {schedule_index=index}
      schedule.change_wait_condition(position, 1, wanted[regular].wait_conditions[1])
      for condition = #(record.wait_conditions or {}), 2, -1 do
        schedule.remove_wait_condition(position, condition)
      end
    end
  end
end

local function assert_current_trip(schedule, previous, current)
  local records = schedule.get_records()
  local temporary = 0
  assert(schedule.current == current and #records == #previous, "Refreshing changed the active trip")
  for index, old in ipairs(previous) do
    local new = records[index]
    assert(new.station == old.station and new.rail == old.rail and new.rail_direction == old.rail_direction
      and new.temporary == old.temporary and new.created_by_interrupt == old.created_by_interrupt,
      "Refreshing changed the scheduled trip")
    if old.temporary or old.created_by_interrupt then
      dispatch.assert_conditions(new.wait_conditions or {}, old.wait_conditions or {}, "active temporary trip")
      temporary = temporary + 1
    end
  end
  return temporary
end

local function refresh(event, inspect)
  local surface, force = assert(game.surfaces.nauvis), game.forces.player
  audit.starter(surface, force, spec)
  local prior = spec.previousDemand and {demand=spec.previousDemand} or spec
  local roster = audit.roster(surface, force, prior, false)
  if inspect then return {pass=true,tick=event.tick,trains=#roster} end
  local interrupts = dispatch.interrupts(spec.demand)
  local removed, renamed, station_limits = 0, 0, nil
  local temporary = 0
  local capacities, planned = {}, {}
  for _, route in ipairs(spec.demand.trains) do planned[route.destination] = route end
  if spec.previousDemand then station_limits = audit.station_limits(surface, force, true) end
  for _, row in ipairs(roster) do
    local train = row.train
    local cargo, coal = fleet.cargo(train), fleet.coal(train)
    local schedule = train.get_schedule()
    local route = planned[row.planned.destination]
    local records, current = schedule.get_records(), schedule.current
    if schedule.group ~= route.group then
      schedule.group = route.group
      renamed = renamed + 1
    end
    schedule.set_interrupts(interrupts)
    if spec.previousDemand then
      local wagons = fleet.wagon_cargo(train)
      capacities[route.group] = dispatch.cargo_capacity(train, route, true)
      for wagon, amount in ipairs(fleet.wagon_cargo(train)) do
        assert(amount == wagons[wagon], "Refreshing changed the distribution of loaded cargo")
      end
      update_cargo_cycle(schedule, route)
      temporary = temporary + assert_current_trip(schedule, records, current)
    else
      removed = removed + cancel_legacy_returns(schedule, route.destination, cargo)
    end
    assert(fleet.cargo(train) == cargo and fleet.coal(train) == coal, "Refreshing interrupts altered a train inventory")
  end
  audit.roster(surface, force, spec)
  return {pass=true,savedTick=event.tick,updatedTrains=#roster,renamedGroups=renamed,
    removedLegacyReturns=removed,stationLimits=station_limits,cargoCapacities=spec.previousDemand and capacities or nil,
    preservedTemporaryStops=spec.previousDemand and temporary or nil,
    engineVersion=script.active_mods.base}
end

require("event_handler").add_lib{events={
  [defines.events.on_tick]=function(event)
    if finished then return end
    finished = true
    local inspect = script.test_arg == "inspect"
    local ok, result = pcall(refresh, event, inspect)
    local name = inspect and "terrain-activation-inspect.json" or "terrain-activation.json"
    helpers.write_file(name, helpers.table_to_json(ok and result or {pass=false,error=tostring(result)}), false)
    if inspect then script.finish_test(ok) end
  end,
}}
