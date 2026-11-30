local dispatch = {}

function dispatch.records(route)
  local legacy = route.loading.type ~= "full"
  local load = {route.loading}
  if legacy and route.maxLoadTicks then
    load[2] = {type="time",compare_type="or",ticks=route.maxLoadTicks}
    load[3] = {type=route.loading.type,compare_type="and",condition={
      first_signal=route.loading.condition.first_signal,comparator="≥",constant=route.minTimedLoad or 1,
    }}
  end
  local unload = {{type="empty"}}
  if legacy and route.unloadDwellTicks then
    unload[2] = {type="time",compare_type="and",ticks=route.unloadDwellTicks}
  end
  return {{station=route.source,wait_conditions=load},{station=route.destination,wait_conditions=unload}}
end

function dispatch.cargo_capacity(train, route, apply)
  if route.loading.type ~= "full" then return end
  local capacity = 0
  if route.wagon == "fluid-wagon" then
    for _, wagon in ipairs(train.fluid_wagons) do capacity = capacity + wagon.get_fluid_capacity(1) end
  else
    local carriages = train.carriages
    local engine_first = carriages[1].type == "locomotive"
    local stack_size = prototypes.item[route.material].stack_size
    for index, slots in ipairs(route.cargoSlots) do
      local wagon = carriages[engine_first and index + 1 or #carriages - index]
      local inventory = wagon.get_inventory(defines.inventory.cargo_wagon)
      assert(inventory and inventory.supports_bar() and slots <= #inventory, "Incorrect cargo wagon for " .. route.group)
      if apply and inventory.get_bar() ~= slots + 1 then inventory.set_bar(slots + 1) end
      assert(inventory.get_bar() == slots + 1, "Incorrect usable wagon slots for " .. route.group)
      capacity = capacity + slots * stack_size
    end
  end
  assert(capacity == route.batch, "Incorrect native full load for " .. route.group)
  return capacity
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
      "Incorrect native condition type or logic for " .. label .. ": got " .. got.type .. " " .. tostring(got.compare_type))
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
