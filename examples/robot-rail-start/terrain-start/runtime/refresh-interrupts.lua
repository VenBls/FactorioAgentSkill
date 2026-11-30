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

local function refresh(event, inspect)
  local surface, force = assert(game.surfaces.nauvis), game.forces.player
  audit.starter(surface, force, spec)
  local roster = audit.roster(surface, force, spec, false)
  if inspect then return {pass=true,tick=event.tick,trains=#roster} end
  local interrupts = dispatch.interrupts(spec.demand)
  local removed, renamed = 0, 0
  for _, row in ipairs(roster) do
    local train = row.train
    local cargo, coal = fleet.cargo(train), fleet.coal(train)
    local schedule = train.get_schedule()
    if schedule.group ~= row.planned.group then
      schedule.group = row.planned.group
      renamed = renamed + 1
    end
    schedule.set_interrupts(interrupts)
    removed = removed + cancel_legacy_returns(schedule, row.planned.destination, cargo)
    assert(fleet.cargo(train) == cargo and fleet.coal(train) == coal, "Refreshing interrupts altered a train inventory")
  end
  audit.roster(surface, force, spec)
  return {pass=true,savedTick=event.tick,updatedTrains=#roster,renamedGroups=renamed,
    removedLegacyReturns=removed,engineVersion=script.active_mods.base}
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
