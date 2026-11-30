local spec = helpers.json_to_table(require("rail_start_fixture"))
local ticks_per_minute = 3600
local state_names = {}
for name, value in pairs(defines.train_state) do state_names[value] = name end
local state, finished

local function emit(value, name)
  helpers.write_file((name or "terrain-observation") .. ".json", helpers.table_to_json(value), false)
end

local function power_watts(producers)
  local steam, nuclear = 0, 0
  for _, generator in ipairs(producers) do
    if generator.valid then
      local watts = 60 * generator.energy_generated_last_tick
      if generator.name == "steam-turbine" then nuclear = nuclear + watts else steam = steam + watts end
    end
  end
  return steam + nuclear, steam, nuclear
end

local function logistic_zones(surface, mall)
  local anchor, same, count = nil, true, 0
  for _, zone in ipairs({mall.bulkRoboports, mall.catalogRoboports}) do
    for _, p in ipairs(zone) do
      local network = audit.find(surface, "roboport", p).logistic_network
      if not network then same = false else anchor = anchor or network end
      same = same and network == anchor
      count = count + 1
    end
  end
  return {roboports=count, sharedNetwork=same and anchor ~= nil,
    logisticRobots=anchor and anchor.all_logistic_robots or 0, constructionRobots=anchor and anchor.all_construction_robots or 0}
end

local function setup(event)
  local surface, force = assert(game.surfaces.nauvis), game.forces.player
  local network, generators, electric = audit.power(surface, force, spec)
  local terrain = audit.terrain(surface, force, spec)
  local starter = audit.starter(surface, force, spec)
  local roster = audit.roster(surface, force, spec)
  local handoff, buses, rows, tracked, machines, transfers = {}, {}, {}, {}, {}, {}
  local internal = {}
  for _, product in ipairs(spec.mall.internal or {}) do
    local chest = audit.find(surface, "steel-chest", product.position)
    internal[#internal+1] = {config=product, inv=chest.get_inventory(defines.inventory.chest)}
  end
  for _, product in ipairs(spec.mall.products) do
    local chest = audit.find(surface, "passive-provider-chest", product.position)
    handoff[#handoff+1] = {
      config=product, inv=chest.get_inventory(defines.inventory.chest), collected=0,
      peak=0, produced=0, firstTick=nil, floorReachedTick=nil, perMinute={}, minuteCollected=0,
    }
  end
  for _, bus in ipairs(spec.mall.buses) do
    buses[#buses+1] = {entity=audit.find(surface, "fast-transport-belt", bus.position), expected=bus.items, lanes={{},{}}}
  end
  for _, port in ipairs(spec.transferBelts or {}) do
    local entity = surface.find_entities_filtered{position=port.position,radius=0.3,
      type={"transport-belt","underground-belt"},force=force,limit=1}[1]
    assert(entity, "Missing single-material belt port at " .. helpers.table_to_json(port.position))
    transfers[#transfers+1] = {entity=entity, item=port.item, unexpected={}}
  end
  for _, row in ipairs(spec.mall.machines) do
    local entity = audit.find(surface, row.name, row.position)
    local recipe = entity.get_recipe()
    assert(recipe and recipe.name == row.recipe and entity.electric_network_id == network,
      "Missing native mall machine recipe or power for " .. row.key)
    machines[#machines+1] = {key=row.key, recipe=row.recipe, entity=entity}
  end
  for _, pair in ipairs(roster) do
    local train, plan = pair.train, pair.planned
    local row={train=train, plan=plan, station=nil, events={}, arrivals={}, loaded=0, delivered=0, refueled=0,
      moved=false, position=fleet.locomotive(train).position, stateSince=0, maxWaitSignal=0}
    rows[#rows+1] = row
    tracked[train.id] = row
  end
  return {surface=surface, force=force, network=network, generators=generators, power=electric, terrain=terrain,
    starter=starter, start=event.tick, handoff=handoff, buses=buses, rows=rows, tracked=tracked, samples={}, machines=machines,
    sharedInterrupts=rows[1].train.get_schedule().get_interrupts(), internal=internal,
    logistics=logistic_zones(surface, spec.mall), contamination={}, contaminatedTrain={}, emptyDeliveries={},
    transferBelts=transfers, transferContamination={}, strandedFuel={}, strandedTrains={}, prolongedRailWaits={}}
end

local function measured_cargo(row)
  local train, item = row.train, row.plan.material
  if row.plan.wagon == "cargo-wagon" then return train.get_item_count(item) end
  local total = 0
  for _, wagon in ipairs(train.fluid_wagons) do total = total + wagon.get_fluid_count(item) end
  return total
end

local function close_stop(row, elapsed, cargo, coal)
  local stop = row.station
  row.station = nil
  stop.departTick = elapsed
  stop.cargoGone = cargo
  if stop.role == "source" then row.loaded = row.loaded + math.max(0, cargo - stop.arriveCargo) end
  if stop.role == "destination" then row.delivered = row.delivered + math.max(0, stop.arriveCargo - cargo) end
  if stop.role == "fuel" then row.refueled = row.refueled + math.max(0, coal - stop.arriveCoal) end
end

local function sample_train(row, elapsed)
  local train = row.train
  assert(train.valid and not train.manual_mode, "Operating train was lost or left automatic mode")
  local native_state = state_names[train.state]
  local stop = native_state == "wait_station" and train.station
  local cargo, coal = measured_cargo(row), fleet.coal(train)
  if fleet.cargo(train) - cargo > 0.05 and not state.contaminatedTrain[train.id] then
    state.contaminatedTrain[train.id] = true
    state.contamination[#state.contamination+1] = {group=row.plan.group, intended=row.plan.material, tick=elapsed, cargo=fleet.cargo(train), intendedAmount=cargo}
  end
  if row.station and (not stop or row.station.id ~= stop.unit_number) then close_stop(row, elapsed, cargo, coal) end
  if stop and not row.station then
    local name = stop.backer_name
    local role = name == row.plan.source and "source" or name == row.plan.destination and "destination"
      or name == spec.demand.fuelLabel and "fuel" or name == spec.demand.waitingLabel and "waiting" or "other"
    row.arrivals[role] = (row.arrivals[role] or 0) + 1
    row.station = {id=stop.unit_number, name=name, position=stop.position, role=role, arriveTick=elapsed,
      arriveCargo=cargo, arriveCoal=coal}
    row.events[#row.events+1] = row.station
    if elapsed > 0 and role == "destination" and cargo < 0.05 then
      state.emptyDeliveries[#state.emptyDeliveries+1] = {group=row.plan.group, station=name, tick=elapsed}
    end
  end
  local p = fleet.locomotive(train).position
  if p.x ~= row.position.x or p.y ~= row.position.y then
    row.moved, row.position, row.lastMotion = true, p, elapsed
  end
  if native_state ~= row.state then
    if row.prolongedWait then
      row.prolongedWait.endedTick = elapsed
      row.prolongedWait = nil
    end
    row.state, row.stateSince = native_state, elapsed
  end
  local wait = elapsed - row.stateSince
  if native_state == "wait_signal" then row.maxWaitSignal = math.max(row.maxWaitSignal, wait) end
  if (native_state == "wait_signal" or native_state == "no_path") and wait > 2 * ticks_per_minute and not row.prolongedWait then
    row.prolongedWait = {group=row.plan.group,state=native_state,sinceTick=row.stateSince,position=p}
    state.prolongedRailWaits[#state.prolongedRailWaits+1] = row.prolongedWait
  end
  if (native_state == "on_the_path" or native_state == "no_fuel") and coal == 0 and train.speed == 0
    and fleet.locomotive(train).burner.remaining_burning_fuel == 0
    and elapsed - (row.lastMotion or 0) > ticks_per_minute and not state.strandedTrains[train.id] then
    state.strandedTrains[train.id] = true
    state.strandedFuel[#state.strandedFuel+1] = {group=row.plan.group,position=p,tick=elapsed}
  end
end

local function sample_mall(elapsed)
  for _, port in ipairs(state.transferBelts) do
    for lane = 1, 2 do
      for _, item in pairs(port.entity.get_transport_line(lane).get_contents()) do
        if item.name ~= port.item and not port.unexpected[item.name] then
          port.unexpected[item.name] = true
          state.transferContamination[#state.transferContamination+1] = {
            position=port.entity.position, expected=port.item, unexpected=item.name, tick=elapsed,
          }
        end
      end
    end
  end
  for _, bus in ipairs(state.buses) do
    for lane = 1, 2 do
      for _, item in pairs(bus.entity.get_transport_line(lane).get_contents()) do bus.lanes[lane][item.name] = true end
    end
  end
  local offset = elapsed - spec.warmupTicks
  if offset == 0 then
    for _, row in ipairs(state.machines) do row.craftStart = row.entity.products_finished end
  end
  for _, row in ipairs(state.handoff) do
    local product = row.config
    local count = row.inv.get_item_count(product.item)
    row.peak = math.max(row.peak, count)
    if not row.firstTick and count > 0 then row.firstTick = elapsed end
    if not row.floorReachedTick and product.floor > 0 and count >= product.floor then row.floorReachedTick = elapsed end
    if offset == 0 then
      row.startStock, row.lastMinuteStock = count, count
    elseif offset > 0 and offset % 300 == 0 then
      local phase = offset / 300
      local want = math.floor(phase * product.requested / 12) - math.floor((phase - 1) * product.requested / 12)
      local taken = want > 0 and row.inv.remove{name=product.item, count=want} or 0
      row.collected = row.collected + taken
      row.minuteCollected = row.minuteCollected + taken
      if offset % ticks_per_minute == 0 then
        local stock = count - taken
        row.perMinute[#row.perMinute+1] = row.minuteCollected + stock - row.lastMinuteStock
        row.minuteCollected, row.lastMinuteStock = 0, stock
      end
    end
  end
end

local function aggregate(elapsed, export_rows)
  local totals={moving=0, loading=0, deliveries=0, refueled=0, byMaterial={}, states={}, longBlocked={}}
  local rows = {}
  for _, row in ipairs(state.rows) do
    local train = row.train
    local loaded, delivered, fuel = row.loaded, row.delivered, row.refueled
    local dock, cargo = row.station, measured_cargo(row)
    if dock then
      if dock.role == "source" then loaded = loaded + math.max(0, cargo - dock.arriveCargo) end
      if dock.role == "destination" then delivered = delivered + math.max(0, dock.arriveCargo - cargo) end
      if dock.role == "fuel" then fuel = fuel + math.max(0, fleet.coal(train) - dock.arriveCoal) end
    end
    if row.moved then totals.moving = totals.moving + 1 end
    if loaded > 0 then totals.loading = totals.loading + 1 end
    if delivered > 0 then totals.deliveries = totals.deliveries + 1 end
    if fuel > 0 then totals.refueled = totals.refueled + 1 end
    local native_state = row.state or state_names[train.state]
    totals.states[native_state] = (totals.states[native_state] or 0) + 1
    if (native_state == "wait_signal" or native_state == "no_path") and elapsed - row.stateSince > 2 * ticks_per_minute then
      totals.longBlocked[#totals.longBlocked+1] = {group=row.plan.group,state=native_state,sinceTick=row.stateSince,position=row.position}
    end
    local material = row.plan.material
    local goods = totals.byMaterial[material] or {loaded=0, delivered=0, routesWithDelivery=0}
    totals.byMaterial[material] = goods
    goods.loaded, goods.delivered = goods.loaded + loaded, goods.delivered + delivered
    if delivered > 0 then goods.routesWithDelivery = goods.routesWithDelivery + 1 end
    if export_rows then
      local schedule = train.get_schedule()
      local record = schedule.get_records()[schedule.current]
      local station, target = train.station, train.path_end_stop
      local loco = fleet.locomotive(train)
      rows[#rows+1] = {id=train.id, group=row.plan.group, material=material, source=row.plan.source, destination=row.plan.destination,
        loaded=loaded, delivered=delivered, refueled=fuel, arrived=row.arrivals, events=row.events, state=native_state,
        automatic=not train.manual_mode, lastMotionTick=row.lastMotion, maxSignalWaitTicks=row.maxWaitSignal,
        position=loco.position, fuelCoal=fleet.coal(train), fuelBurningJoules=loco.burner.remaining_burning_fuel,
        currentCargo=cargo, currentScheduleIndex=schedule.current, scheduledStop=record and record.station,
        activeInterrupt=record and not not record.created_by_interrupt, stoppedAt=station and station.backer_name,
        pathEnd=target and target.backer_name}
    end
  end
  return totals, rows
end

local function warehouse()
  local report={bulk={}, catalog={}, buses={}, internal={}, productionGroups={}}
  local summary={positiveBulk=0, minimumBulk=math.huge, positiveCatalog=0, isolatedLanes=true, activePairedBuses=0}
  local rate_by_item={}
  for _, row in ipairs(state.handoff) do
    local product = row.config
    local current = row.inv.get_item_count(product.item)
    local produced = current + row.collected - row.startStock
    local amount = produced * ticks_per_minute / spec.sampleTicks
    local zone = report[product.zone]
    zone[#zone+1] = {item=product.item,startStock=row.startStock,endStock=current,firstTick=row.firstTick,
      floorReachedTick=row.floorReachedTick,collected=row.collected,addedToPickup=produced,
      perMinute=amount,perMinuteWindows=row.perMinute,peak=row.peak,requestedPerMinute=product.requested}
    if product.zone == "bulk" then
      rate_by_item[product.item] = zone[#zone]
      if amount > 0 then summary.positiveBulk = summary.positiveBulk + 1 end
      summary.minimumBulk = math.min(summary.minimumBulk, amount)
    elseif amount > 0 then summary.positiveCatalog = summary.positiveCatalog + 1 end
  end
  summary.bulkProducts, summary.catalogProducts = #report.bulk, #report.catalog
  local gear_lines = 0
  for _, row in ipairs(state.machines) do
    local group = report.productionGroups[row.key] or {recipe=row.recipe, machines=0, crafts=0, craftsPerMinute=0}
    report.productionGroups[row.key] = group
    group.machines = group.machines + 1
    group.crafts = group.crafts + row.entity.products_finished - row.craftStart
    group.craftsPerMinute = group.crafts * ticks_per_minute / spec.sampleTicks
  end
  for _, group in pairs(report.productionGroups) do
    if group.recipe == "iron-gear-wheel" and group.crafts > 0 then gear_lines = gear_lines + 1 end
  end
  summary.runningGearLines = gear_lines
  summary.internalProducts, summary.activeInternal, summary.singleAssemblerForPublic = #state.internal, 0, true
  for _, row in ipairs(state.internal) do
    local group = report.productionGroups[row.config.key]
    report.internal[#report.internal+1] = {item=row.config.item,stock=row.inv.get_item_count(row.config.item),
      craftsPerMinute=group.craftsPerMinute,machines=group.machines}
    if group.crafts > 0 then summary.activeInternal = summary.activeInternal + 1 end
  end
  for item in pairs(rate_by_item) do
    if report.productionGroups[item].machines ~= 1 then summary.singleAssemblerForPublic = false end
  end
  for _, row in ipairs(state.buses) do
    local a, b = next(row.lanes[1]), next(row.lanes[2])
    local wanted = row.expected
    local mixed = (a and b and a == b)
      or (a and (next(row.lanes[1],a) or (a ~= wanted[1] and a ~= wanted[2])))
      or (b and (next(row.lanes[2],b) or (b ~= wanted[1] and b ~= wanted[2])))
    if a and b then summary.activePairedBuses = summary.activePairedBuses + 1 end
    summary.isolatedLanes = summary.isolatedLanes and not mixed
    report.buses[#report.buses+1] = {expected=wanted, seen=row.lanes, mixed=not not mixed}
  end
  local low, high = rate_by_item["transport-belt"], rate_by_item["fast-transport-belt"]
  if low then
    summary.yellowPriority = low.floorReachedTick ~= nil and high.firstTick ~= nil and low.floorReachedTick <= high.firstTick
    summary.yellowBeltsPerMinute = low.perMinute
  end
  summary.redBeltsPerMinute = high.perMinute
  summary.railsPerMinute = rate_by_item.rail.perMinute
  return report, summary
end

local function complete(elapsed)
  local freight, trains = aggregate(elapsed, true)
  local shop, summary = warehouse()
  local logistics = {startup=state.logistics,measurementStart=state.measurementLogistics,
    finish=logistic_zones(state.surface, spec.mall)}
  local checks, diagnostics = {}, {}
  local function gate(key, passed)
    checks[key] = not not passed
    if not passed then diagnostics[#diagnostics+1] = key end
  end
  audit.roster(state.surface, state.force, spec)
  gate("continuousRailPower", #spec.median.connections > 0 and state.power.medianPoles == #spec.median.positions)
  gate("protectedTrackFootprints", #state.terrain.protectedFootprintOverlaps == 0)
  gate("cleanSingleCargo", #state.contamination == 0)
  gate("cleanSingleMaterialTransferBelts", #state.transferContamination == 0)
  gate("noEmptyDestinationArrival", #state.emptyDeliveries == 0)
  gate("noPersistentSignalOrPathBlock", #state.prolongedRailWaits == 0)
  gate("noFuelStrandedTrains", #state.strandedFuel == 0)
  gate("realMainlineDelivery", freight.deliveries > 0 and freight.moving > 0)
  for _, material in ipairs({"iron-ore","copper-ore","coal","stone","crude-oil","uranium-ore"}) do
    local trace = freight.byMaterial[material]
    gate("rawRailDelivery:" .. material, trace and trace.delivered > 0)
  end
  gate("commonMallLogisticsNetwork", logistics.finish.sharedNetwork)
  gate("dualLaneIsolation", summary.isolatedLanes and summary.activePairedBuses > 0)
  gate("multipleGearLinesActuallyProducing", summary.runningGearLines >= 2)
  if summary.internalProducts > 0 then
    gate("privateLogisticsProduction", summary.activeInternal == summary.internalProducts)
    gate("singleAssemblerForPublicProducts", summary.singleAssemblerForPublic)
  else
    gate("yellowBeltReservesBeforeUpgrade", summary.yellowPriority)
  end
  gate("allBulkPickupOutputAtLeastOnePerMinute", summary.minimumBulk >= 1)
  gate("highFrequencyRedBeltsAndRails", summary.redBeltsPerMinute >= 12 and summary.railsPerMinute >= 25)
  local generation_windows, watts, nuclear = 0, 0, 0
  for _, sample in ipairs(state.samples) do
    if sample.watts > 0 then generation_windows = generation_windows+1 end
    watts = math.max(watts, sample.watts)
    nuclear = math.max(nuclear, sample.nuclearWatts)
  end
  summary.peakNativeWatts, summary.peakNuclearWatts, summary.poweredMinuteSamples = watts, nuclear, generation_windows
  gate("realGridGeneration", generation_windows >= #state.samples / 2)
  local pass = #diagnostics == 0
  local report = {pass=pass,engineVersion=script.active_mods.base,initialTick=state.start,elapsedTicks=elapsed,
    mapBlueprintSha256=spec.mapBlueprintSha256,mallBlueprintSha256=spec.mallBlueprintSha256,
    warmupGameMinutes=spec.warmupTicks/ticks_per_minute,measuredGameMinutes=spec.sampleTicks/ticks_per_minute,
    method="Actual saved stock, automatic native freight, no new supply. Draw only from provider chests in the replay. Pickup output equals units drawn plus final stock minus initial stock.",
    power=state.power,terrain=state.terrain,starter=state.starter,logistics=logistics,shop=shop,sharedInterrupts=state.sharedInterrupts,
    summary=summary,freight=freight,trains=trains,samples=state.samples,contamination=state.contamination,emptyDeliveries=state.emptyDeliveries,
    transferContamination=state.transferContamination, strandedFuel=state.strandedFuel,
    prolongedRailWaits=state.prolongedRailWaits, gates=checks}
  if not pass then report.error = table.concat(diagnostics, ", ") end
  emit(report)
  finished = true
  script.finish_test(pass)
end

local function tick(event)
  if not state then
    state = setup(event)
    if script.test_arg == "inspect" then
      emit{pass=true,initialTick=state.start,engineVersion=script.active_mods.base,
        summary={automatic=#state.rows,stations=state.terrain.stations},power=state.power,terrain=state.terrain,
        starter=state.starter,logistics=state.logistics,sharedInterrupts=state.sharedInterrupts}
      finished = true
      script.finish_test(true)
      return
    end
  end
  local elapsed = event.tick - state.start
  if elapsed == spec.warmupTicks then state.measurementLogistics = logistic_zones(state.surface, spec.mall) end
  if elapsed % 30 == 0 then
    for _, row in ipairs(state.rows) do sample_train(row, elapsed) end
  end
  if elapsed % 60 == 0 then sample_mall(elapsed) end
  if elapsed % ticks_per_minute == 0 then
    local goods = aggregate(elapsed, false)
    local watts, steam, nuclear = power_watts(state.generators)
    state.samples[#state.samples+1] = {tick=elapsed, watts=watts, steamWatts=steam, nuclearWatts=nuclear, freight=goods}
    emit({elapsedTicks=elapsed, stats=state.samples[#state.samples]}, "terrain-observation-progress")
  end
  if elapsed >= spec.warmupTicks + spec.sampleTicks then complete(elapsed) end
end

local function fail(problem)
  finished = true
  emit{pass=false,engineVersion=script.active_mods.base,error=tostring(problem),initialTick=state and state.start or nil}
  script.finish_test(false)
end

require("event_handler").add_lib{events={
  [defines.events.on_tick]=function(event)
    if finished then return end
    local ok, problem = pcall(tick, event)
    if not ok then fail(problem) end
  end,
  [defines.events.on_train_changed_state]=function(event)
    if finished or not state then return end
    local row = state.tracked[event.train.id]
    if not row then return end
    local ok, problem = pcall(sample_train, row, event.tick - state.start)
    if not ok then fail(problem) end
  end,
}}
