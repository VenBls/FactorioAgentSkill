local spec = helpers.json_to_table(require("fixture"))
construction = require("construction")
local dispatch = require("dispatch")
local states = {}
for name, value in pairs(defines.train_state) do states[value] = name end
local report = {name=spec.name, engineVersion=script.active_mods.base, events={}, retryChecks={}}
local surface, force, source, target, waiting, fuel, train, schedule, stock, fuelInventory, fuelCapacity
local lastState, waitingSince, blockedSince, finished
local gaps = {}
local oil = spec.name == "fuel-oil"
local refueling = spec.name:sub(1,5) == "fuel-"
local fullFuelBay = spec.name == "fuel-bay-full"
local noPath, fullBay = spec.name == "no-path", spec.name == "waiting-full"
local material = oil and "crude-oil" or spec.name == "fuel-coal" and "coal" or "stone"
local amount = oil and 500 or 7

local function finish(pass, problem)
  if finished then return end
  finished = true
  report.pass, report.error = pass, problem
  helpers.write_file(spec.name .. ".json", helpers.table_to_json(report), false)
  script.finish_test(pass)
end

local function place(name, x, y, direction)
  return assert(surface.create_entity{name=name, position={x=x,y=y}, direction=direction, force=force},
    ("Could not place %s at (%s,%s)"):format(name,x,y))
end

local function stop(name, x, y, direction)
  local entity = place("train-stop", x, y, direction)
  assert(entity.connected_rail, "Unattached stop " .. name)
  entity.backer_name, entity.trains_limit = name, 1
  return entity
end

local function setup()
  force = game.forces.player
  surface = game.create_surface("dispatch-interrupt-proof")
  surface.generate_with_lab_tiles = true
  for _, row in ipairs(spec.rails) do surface.request_to_generate_chunks(row.position,1) end
  surface.force_generate_chunk_requests()
  for _, row in ipairs(spec.rails) do
    local p = row.position
    -- Remove two straight pieces so the target stop remains attached to its own isolated segment.
    if noPath and row.name == "straight-rail" and p.y == 65 and (p.x == 5 or p.x == -45) then
      gaps[#gaps+1] = row
    else
      place(row.name, p.x, p.y, row.direction)
    end
  end
  source = stop("Source", 32, -61, 4)
  target = stop("Target", -32, 63, 12)
  waiting = stop(spec.plan.waitingLabel, 63, 32, 8)
  fuel = stop(spec.plan.fuelLabel, -61, -32, 0)
  if spec.name == "destination-full" or fullBay then target.trains_limit = 0 end
  if fullBay then waiting.trains_limit = 0 end
  if fullFuelBay then
    local secondFuel = stop(spec.plan.fuelLabel, -61, 12, 0)
    fuel.trains_limit, secondFuel.trains_limit = 0, 0
    report.fuelBayLimits = {fuel.trains_limit, secondFuel.trains_limit}
  end
  if refueling then
    for _, y in ipairs({-27.5,-29.5}) do
      local chest = place("steel-chest", -60.5, y)
      assert(chest.insert{name="coal", count=200} == 200)
      place("fast-inserter", -61.5, y, 4)
    end
    place("medium-electric-pole", -58.5, -29.5)
    local power = place("electric-energy-interface", -56, -29)
    power.electric_buffer_size, power.power_production, power.energy = 1000000, 1000000, 1000000
  end
  stock = {}
  local start = {position={x=29,y=-63}, direction=4}
  train = construction.spawn_consist(surface, force, start, oil and "fluid-wagon" or "cargo-wagon", 4, stock)
  fuelInventory = stock[1].get_fuel_inventory()
  fuelCapacity = #fuelInventory * prototypes.item.coal.stack_size
  assert(fuelInventory.insert{name="coal", count=fuelCapacity} == fuelCapacity)
  if oil then
    assert(stock[2].insert_fluid{name=material, amount=amount} == amount)
  else
    assert(stock[2].get_inventory(defines.inventory.cargo_wagon).insert{name=material, count=amount} == amount)
  end
  local loading = {type=oil and "fluid_count" or "item_count", condition={
    first_signal={type=oil and "fluid" or "item", name=material}, comparator="≥", constant=amount,
  }}
  schedule = train.get_schedule()
  schedule.set_records(dispatch.records({source="Source", destination="Target", loading=loading}))
  schedule.set_interrupts(dispatch.interrupts(spec.plan))
  report.interrupts, report.cargoMaterial = schedule.get_interrupts(), material
  train.manual_mode = false
end

local function sample_fuel(row, station)
  if station == source and not report.fuelBeforeTrigger then
    local depleted = math.floor(spec.plan.fuelMinimumCoal / 2)
    local removed = fuelInventory.remove{name="coal", count=row.coal-depleted}
    report.fuelBeforeTrigger = row.coal-removed
  end
  if fullFuelBay and not report.fuelBayOpened then
    if row.record == spec.plan.fuelLabel and row.state == "destination_full" then
      report.fuelBlockedAt = report.fuelBlockedAt or row.tick
      assert(train.speed == 0, "Train moved while the fuel bays were full")
      if row.tick == report.fuelBlockedAt + 300 then
        fuel.trains_limit = 1
        report.fuelBayOpened = row.tick
      end
    end
    assert(row.goal ~= "Target", "Low-fuel train left to deliver while both fuel bays were full")
  end
  if station == fuel and not report.fuelArrival then
    report.fuelArrival, report.fuelOnArrival = row.tick, row.coal
  elseif station ~= fuel and report.fuelArrival and not report.fuelOnDeparture then
    report.fuelOnDeparture = row.coal
    assert(row.coal == fuelCapacity, "Refuel stop failed to fill locomotive fuel slots")
    assert(row.goal == "Target" and row.record == "Target", "Refuel did not resume pending delivery")
  end
end

local function sample_waiting(row, station, changed)
  if fullBay then
    assert(row.record ~= spec.plan.waitingLabel, "Train committed to a full waiting bay")
    if row.state == "destination_full" then blockedSince = blockedSince or row.tick end
  elseif station == waiting then
    if not report.waitingArrival then
      report.waitingArrival, report.waitingPosition = row.tick, stock[1].position
    end
    if changed and row.record == spec.plan.waitingLabel then waitingSince = row.tick end
  end
  if waitingSince and row.record == "Target" then
    local waited = row.tick-waitingSince
    assert(waited == 300, "Next destination was not checked after the five-second station timer")
    report.retryChecks[#report.retryChecks+1] = {tick=row.tick, waitedTicks=waited, state=row.state}
    waitingSince = nil
  end
  if noPath and report.waitingPosition and not report.availabilityRestored and row.state == "no_path" then
    local anchor, position = report.waitingPosition, stock[1].position
    assert(train.speed == 0 and position.x == anchor.x and position.y == anchor.y,
      "Train needed to stay in the waiting bay until the track was repaired")
    if not station then report.unregisteredAtTick = report.unregisteredAtTick or row.tick end
  end
  local unavailableSince = blockedSince or report.waitingArrival
  if unavailableSince and row.tick == unavailableSince + 850 then
    if noPath then
      assert(#gaps == 2, "Both rail gaps must isolate the same target stop")
      for _, rail in ipairs(gaps) do place(rail.name, rail.position.x, rail.position.y, rail.direction) end
    else
      target.trains_limit = 1
    end
    report.availabilityRestored = row.tick
  end
  if noPath and report.availabilityRestored and row.goal == "Target" and row.state == "on_the_path"
      and not report.resumeDelayTicks then
    report.resumeDelayTicks = row.tick-report.availabilityRestored
  end
end

local function sample(event)
  local station, goal = train.station, train.path_end_stop
  local current = schedule.current
  local record = schedule.get_records()[current]
  local cargo = oil and stock[2].get_fluid_count(material) or train.get_item_count(material)
  assert(cargo == amount, "Cargo changed during a service interruption")
  local row = {tick=event.tick, state=states[train.state], current=current, record=record and record.station,
    interrupted=record and record.created_by_interrupt, station=station and station.backer_name,
    goal=goal and goal.backer_name, coal=fuelInventory.get_item_count("coal"), cargo=cargo}
  local key = table.concat({row.state, current, tostring(row.record), tostring(row.station), tostring(row.goal)}, "/")
  local changed = key ~= lastState
  if changed then
    report.events[#report.events+1] = row
    lastState = key
  end
  if refueling then sample_fuel(row, station) else sample_waiting(row, station, changed) end
  if station == target then
    if refueling then
      assert(report.fuelOnDeparture, "Train skipped the fuel stop")
      if fullFuelBay then
        assert(report.fuelBayOpened and report.fuelArrival > report.fuelBayOpened, "Train did not wait for a fuel berth to reopen")
      end
    elseif fullBay then
      assert(report.availabilityRestored and not report.waitingArrival, "Expected direct delivery when the target reopened")
    elseif noPath then
      assert(report.retryChecks[1] and report.retryChecks[1].state == "no_path"
        and report.unregisteredAtTick and report.resumeDelayTicks and report.resumeDelayTicks <= 300,
        "Expected a timed check followed by native path recovery after the track was repaired")
    else
      local checks = report.retryChecks
      assert(#checks >= 3 and checks[1].state == "destination_full" and checks[2].state == "destination_full"
        and checks[#checks].state == "on_the_path", "Expected two failed path checks and one successful release")
    end
    report.deliveryTick, report.delivered = row.tick, cargo
    finish(true)
  elseif row.tick >= 11000 then
    finish(false, "Train never reached its scheduled destination")
  end
end

script.on_init(function()
  local ok, problem = pcall(setup)
  if not ok then finish(false, tostring(problem)) end
end)
script.on_event(defines.events.on_tick, function(event)
  if finished then return end
  local ok, problem = pcall(sample, event)
  if not ok then finish(false, tostring(problem)) end
end)
