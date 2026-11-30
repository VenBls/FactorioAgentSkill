local spec = helpers.json_to_table(require("fixture"))
construction = require("construction")
local dispatch = require("dispatch")
local states = {}
for name, value in pairs(defines.train_state) do states[value] = name end
local mode = spec.name
local route = spec.plan.trains[1]
local fluid = route.wagon == "fluid-wagon"
local multiple_trains = mode == "reservation" or mode == "same-name-stops"
local item = route.material
local station_wait = defines.train_state.wait_station
local env, trains, done
local phase = "source"
local report = {name=mode, engineVersion=script.active_mods.base, events={}}

local function finish(pass, problem)
  if done then return end
  done = true
  report.pass, report.error = pass, problem
  helpers.write_file(mode .. ".json", helpers.table_to_json(report), false)
  script.finish_test(pass)
end

local function place(name, x, y, direction)
  local entity = env.surface.create_entity{
    name=name, position={x=x, y=y}, direction=direction, force=env.force,
  }
  return assert(entity, "Failed placement: " .. name .. " " .. x .. "," .. y)
end

local function stop(label, x, y, direction)
  local stop = place("train-stop", x, y, direction)
  assert(stop.connected_rail, "Unattached station " .. label)
  stop.backer_name, stop.trains_limit = label, 1
  return stop
end

local function signal(x, y, direction)
  local entity = place("rail-signal", x, y, direction)
  assert(entity.signal_state ~= defines.signal_state.not_connected, "Unattached railway signal")
end

local function make_train(x, y, direction)
  local stock = {}
  local train = construction.spawn_consist(env.surface, env.force, {position={x=x, y=y}, direction=direction},
    route.wagon, route.wagonCount, stock)
  local coal = spec.plan.startingCoal
  assert(stock[1].get_fuel_inventory().insert{name="coal", count=coal} == coal)
  assert(dispatch.cargo_capacity(train, route, true) == route.batch, "Could not apply configured cargo capacity")
  assert(dispatch.cargo_capacity(train, route) == route.batch, "Unexpected native cargo capacity")
  local schedule = train.get_schedule()
  schedule.set_records(dispatch.records(route))
  schedule.set_interrupts(dispatch.interrupts(spec.plan))
  local records = schedule.get_records()
  assert(#records == 2 and records[1].station == route.source and records[2].station == route.destination,
    "Incorrect regular sequence")
  dispatch.assert_conditions(records[1].wait_conditions, {{type="full"}}, route.source)
  dispatch.assert_conditions(records[2].wait_conditions, {{type="empty"}}, route.destination)
  report.regular = records
  return train
end

local function fill(train)
  local inserted, counts = 0, {}
  for _, wagon in ipairs(fluid and train.fluid_wagons or train.cargo_wagons) do
    local count
    if fluid then
      count = wagon.insert_fluid{name=item, amount=1000000}
    else
      count = wagon.get_inventory(defines.inventory.cargo_wagon).insert{name=item, count=1000000}
    end
    inserted = inserted + count
    counts[#counts + 1] = count
  end
  return inserted, counts
end

local function amount(train)
  return fluid and train.get_fluid_count(item) or train.get_item_count(item)
end

local function remove(train, count)
  if fluid then return train.remove_fluid{name=item, amount=count} end
  return train.remove_item{name=item, count=count}
end

local function setup()
  env = {surface=game.create_surface("full-cycle-probe"), force=game.forces.player}
  env.surface.generate_with_lab_tiles = true
  for _, row in ipairs(spec.rails) do env.surface.request_to_generate_chunks(row.position, 1) end
  env.surface.force_generate_chunk_requests()
  for _, row in ipairs(spec.rails) do place(row.name, row.position.x, row.position.y, row.direction) end
  env.source = stop(route.source, 32, -61, 4)
  env.target = stop(route.destination, -32, 63, 12)
  env.waiting = stop(spec.plan.waitingLabel, 63, 32, 8)
  env.fuel = stop(spec.plan.fuelLabel, -61, -32, 0)
  if multiple_trains then
    signal(36.5, -61.5, 12)
    signal(63.5, 37.5, 0)
    signal(-36.5, 63.5, 4)
    signal(-61.5, -37.5, 8)
    if mode == "same-name-stops" then
      env.second_source = stop(route.source, 24, 63, 12)
      report.sourcePositions = {env.source.position, env.second_source.position}
    end
    trains = {make_train(21, -63, 4), make_train(-63, 12, 0)}
    return
  end
  local train = make_train(29, -63, 4)
  trains = {train}
  report.capacity, report.perWagon = fill(train)
  assert(report.capacity == route.batch, "Loaded amount differs from the configured capacity")
  if mode == "cargo-restricted" then
    assert(report.capacity < route.capacity, "Cargo bars should reduce the accepted amount")
  end
  report.remainingBeforeFull = math.floor(report.capacity / 2)
  local excess = report.capacity - report.remainingBeforeFull
  assert(remove(train, excess) == excess, "Could not prepare a partial load")
  train.manual_mode = false
end

local function log(tick, train, kind)
  report.events[#report.events + 1] = {tick=tick, kind=kind, cargo=amount(train), state=states[train.state]}
end

local function test_cycle(event)
  local tick, train = event.tick, trains[1]
  if phase == "source" and train.station == env.source then
    report.sourceTick, phase = tick, "partial"
    log(tick, train, phase)
  elseif phase == "partial" then
    assert(train.station == env.source and train.state == station_wait, "Train left source before full")
    if tick == report.sourceTick + 180 then
      assert(amount(train) == report.remainingBeforeFull)
      fill(train)
      assert(amount(train) == report.capacity)
      report.filledTick, phase = tick, "loaded"
      log(tick, train, phase)
    end
  elseif phase == "loaded" and train.station == env.target then
    assert(amount(train) == report.capacity, "Destination did not receive full cargo")
    report.targetTick, phase = tick, "residual"
    log(tick, train, "delivery")
    local unload = report.capacity - 1
    assert(remove(train, unload) == unload, "Could not prepare a residual load")
  elseif phase == "residual" then
    assert(train.station == env.target and train.state == station_wait, "Train left destination with residual load")
    if tick == report.targetTick + 180 then
      assert(amount(train) == 1 and remove(train, 1) == 1)
      report.emptiedTick, phase = tick, "return"
      log(tick, train, phase)
    end
  elseif phase == "return" and train.station == env.source then
    assert(amount(train) == 0, "Source return must be empty")
    log(tick, train, "empty-source")
    finish(true)
  end
end

local function check_reservations(stop)
  assert(stop.trains_limit == 1)
  local claims = 0
  for _, train in ipairs(trains) do
    if train.valid and (train.station == stop or train.path_end_stop == stop) then claims = claims + 1 end
  end
  assert(claims <= 1, "Two trains were assigned to the same physical station")
  local reservations = stop.train_reservations_count
  assert(reservations <= 1, "Engine counts duplicate reservations for the source station")
  return reservations
end

local function start_competing_trains(tick, first, second)
  if first.valid and first.manual_mode then first.manual_mode = false end
  if not report.approachTick and first.path_end_stop == env.source and first.station ~= env.source then
    report.approachTick = tick
    report.approachReservations = env.source.train_reservations_count
    assert(report.approachReservations == 1, "An approaching train should reserve its berth")
    log(tick, first, "approaching-source")
    second.manual_mode = false
  end
end

local function test_reservation(event)
  local tick, first, second = event.tick, trains[1], trains[2]
  report.maxReservations = math.max(report.maxReservations or 0, check_reservations(env.source))
  start_competing_trains(tick, first, second)
  if not report.secondWaitingTick and second.path_end_stop == env.waiting then
    report.secondWaitingTick = tick
    log(tick, second, "rerouted-to-waiting")
  end
  if not report.parkedTick and first.station == env.source then
    report.parkedTick = tick
    report.parkedReservations = env.source.train_reservations_count
    assert(report.parkedReservations == 1, "A parked train should retain its berth")
    log(tick, first, "parked-source")
  end
  if report.parkedTick and tick == report.parkedTick + 360 then fill(first) end
  if not report.firstDeliveryTick and first.valid and first.station == env.target then
    report.firstDeliveryTick = tick
    log(tick, first, "first-delivery")
    -- Clear the single-track test loop once the first train completed its delivery.
    local delivered = first.carriages
    for _, carriage in ipairs(delivered) do carriage.destroy() end
  end
  if not report.secondArrivedWaitingTick and second.station == env.waiting then
    report.secondArrivedWaitingTick = tick
    log(tick, second, "waiting-station")
  end
  if report.secondArrivedWaitingTick and not report.secondRetryTick and second.path_end_stop == env.source then
    report.secondRetryTick = tick
    log(tick, second, "retry-source")
    assert(tick == report.secondArrivedWaitingTick + 300, "Unexpected retry interval")
  end
  if second.station == env.source then
    report.secondSourceTick = tick
    log(tick, second, "second-source")
    assert(report.secondWaitingTick and report.secondWaitingTick < report.parkedTick,
      "Second train did not see an in-transit reservation")
    assert(report.firstDeliveryTick and report.secondRetryTick and report.maxReservations == 1)
    finish(true)
  end
end

local function test_same_name(event)
  local tick, first, second = event.tick, trains[1], trains[2]
  start_competing_trains(tick, first, second)
  local reservations = {check_reservations(env.source), check_reservations(env.second_source)}
  if first.path_end_stop == env.source and second.path_end_stop == env.second_source then
    assert(reservations[1] == 1 and reservations[2] == 1,
      "Two same-name stations should be able to reserve one train each")
    assert(first.station ~= env.source, "Expected the first train to be approaching")
    report.simultaneousReservations = reservations
    log(tick, second, "approaching-second-source")
    finish(true)
  end
end

script.on_init(function()
  local ok, problem = pcall(setup)
  if not ok then finish(false, tostring(problem)) end
end)

local run_test = mode == "reservation" and test_reservation or mode == "same-name-stops" and test_same_name or test_cycle
script.on_event(defines.events.on_tick, function(event)
  if done then return end
  local ok, problem = pcall(run_test, event)
  if not ok then finish(false, tostring(problem)) end
  if not done and event.tick >= 11000 then
    local rows = {}
    for i, train in ipairs(trains) do
      if train.valid then
        rows[i] = {
          state=states[train.state], speed=train.speed, position=train.front_stock.position,
          station=train.station and train.station.backer_name,
          goal=train.path_end_stop and train.path_end_stop.backer_name,
        }
      end
    end
    report.last = rows
    finish(false, "No verified complete cycle")
  end
end)
