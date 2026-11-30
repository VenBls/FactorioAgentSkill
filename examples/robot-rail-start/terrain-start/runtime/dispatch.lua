local dispatch = {}

function dispatch.records(route)
  local load = {route.loading}
  if route.maxLoadTicks then
    load[2] = {type="time",compare_type="or",ticks=route.maxLoadTicks}
    load[3] = {type=route.loading.type,compare_type="and",condition={
      first_signal=route.loading.condition.first_signal,comparator="≥",constant=route.minTimedLoad or 1,
    }}
  end
  local unload = {{type="empty"}}
  if route.unloadDwellTicks then
    unload[2] = {type="time",compare_type="and",ticks=route.unloadDwellTicks}
  end
  return {{station=route.source,wait_conditions=load},{station=route.destination,wait_conditions=unload}}
end

function dispatch.interrupts(plan)
  local interrupts = construction.schedule_interrupts(plan)
  local fuel, holding = interrupts[1], interrupts[2]
  fuel.conditions[1].condition.constant = plan.fuelMinimumCoal
  -- Only reserve a free berth, or reuse the berth this train already occupies.
  -- An unavailable fallback would take precedence over a newly freed regular destination.
  holding.conditions = {
    {type="destination_full_or_no_path"},
    {type="specific_destination_not_full",station=plan.waitingLabel},
    {type="destination_full_or_no_path",compare_type="or"},
    {type="at_station",station=plan.waitingLabel},
  }
  return interrupts
end

function dispatch.assert_conditions(actual, expected, label)
  assert(#actual == #expected, "Incorrect native condition count for " .. label)
  for index, wanted in ipairs(expected) do
    local got = actual[index]
    assert(got.type == wanted.type and got.compare_type == (wanted.compare_type or "and"),
      "Incorrect native condition type or logic for " .. label)
    if wanted.ticks then assert(got.ticks == wanted.ticks, "Incorrect native dwell time for " .. label) end
    if wanted.station then assert(got.station == wanted.station, "Incorrect native condition target for " .. label) end
    if wanted.condition then
      local test, reference = got.condition, wanted.condition
      assert(test.comparator == reference.comparator and test.constant == reference.constant
        and test.first_signal.name == reference.first_signal.name
        and (test.first_signal.type or "item") == (reference.first_signal.type or "item")
        and (test.first_signal.quality or "normal") == (reference.first_signal.quality or "normal"),
        "Incorrect native load quantity for " .. label .. " at condition " .. index)
    end
  end
end

return dispatch
