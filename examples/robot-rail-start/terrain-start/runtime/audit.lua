local audit = {}
local pole_connector = defines.wire_connector_id.pole_copper
local tracks = {"straight-rail", "curved-rail-a", "curved-rail-b", "half-diagonal-rail"}
local signals = {"rail-signal", "rail-chain-signal"}

local function point_key(p)
  return p.x .. "," .. p.y
end

local function locate(surface, name, position)
  return assert(surface.find_entity(name, position), "Missing " .. name .. " at " .. point_key(position))
end

function audit.power(surface, force, spec)
  local anchor = locate(surface, "big-electric-pole", spec.networkAnchor)
  local network = assert(anchor.electric_network_id, "No native network at the main rail tap")
  local poles, median_count = {}, 0
  for _, p in ipairs(spec.median.positions) do
    local pole = locate(surface, "big-electric-pole", p)
    assert(pole.electric_network_id == network, "Disconnected median pole at " .. point_key(p))
    poles[point_key(p)] = pole
    median_count = median_count + 1
  end
  local wire_count, max_wire = 0, 0
  for _, link in ipairs(spec.median.connections) do
    local a = assert(poles[point_key(link.from)], "Wire source not in median manifest")
    local b = assert(poles[point_key(link.to)], "Wire destination not in median manifest")
    local first = assert(a.get_wire_connector(pole_connector, false), "Missing pole connector")
    local second = assert(b.get_wire_connector(pole_connector, false), "Missing pole connector")
    assert(first.is_connected_to(second), "Median wire missing at " .. point_key(link.from) .. " to " .. point_key(link.to))
    wire_count = wire_count + 1
    max_wire = math.max(max_wire, math.sqrt((link.from.x-link.to.x)^2 + (link.from.y-link.to.y)^2))
  end
  local working_poles, linked_stops = 0, 0
  for _, dock in ipairs(spec.stationSpecs) do
    for _, p in ipairs(dock.powerPoints or {}) do
      assert(locate(surface, "medium-electric-pole", p).electric_network_id == network,
        "Dock disconnected from central electric network at " .. point_key(p))
      working_poles = working_poles + 1
    end
    if #(dock.powerPoints or {}) > 0 then linked_stops = linked_stops + 1 end
  end
  local bulk = spec.mall.bulkPower
  assert(locate(surface, bulk.name, bulk.position).electric_network_id == network, "Main mall disconnected from rail backbone")
  local producers = surface.find_entities_filtered{name={"steam-engine", "steam-turbine"}, force=force}
  for _, generator in ipairs(producers) do
    assert(generator.electric_network_id == network, "Generator disconnected at " .. point_key(generator.position))
  end
  return network, producers, {id=network, medianPoles=median_count, medianWires=wire_count,
    maxWireLength=max_wire, poweredStationPoles=working_poles, electricallyAttachedDocks=linked_stops, producers=#producers}
end

function audit.station_limits(surface, force, apply)
  local count, changed, reservations = 0, 0, 0
  for _, stop in ipairs(surface.find_entities_filtered{type="train-stop",force=force}) do
    if stop.trains_limit ~= 1 then
      assert(apply, "Native train stop limit differs from one at " .. stop.backer_name)
      stop.trains_limit = 1
      changed = changed + 1
    end
    count = count + 1
    reservations = math.max(reservations, stop.trains_count)
  end
  assert(apply or reservations <= 1, "A native train stop still has more than one active reservation")
  return {count=count, changed=changed, limit=1, maxActiveReservations=reservations}
end

function audit.terrain(surface, force, spec)
  assert(surface.map_gen_settings.seed == spec.seed, "Save uses the wrong terrain seed")
  local track_count, connected_signals = 0, 0
  local protected = {}
  for _, rail in ipairs(surface.find_entities_filtered{name=tracks, force=force}) do
    track_count = track_count + 1
    local area = rail.bounding_box
    local ore = surface.count_entities_filtered{type="resource", area=area}
    local cliff = surface.count_entities_filtered{type="cliff", area=area}
    local fill = surface.count_tiles_filtered{name="landfill", area=area}
    if ore > 0 or cliff > 0 or fill > 0 then
      protected[#protected+1] = {position=rail.position, ore=ore, cliffs=cliff, landfill=fill}
    end
  end
  for _, signal in ipairs(surface.find_entities_filtered{name=signals, force=force}) do
    assert(#signal.get_connected_rails() > 0, "Unattached signal at " .. point_key(signal.position))
    connected_signals = connected_signals + 1
  end
  local full_cargo = spec.demand.trains[1].loading.type == "full"
  local station_limits = full_cargo and audit.station_limits(surface, force) or nil
  for _, row in ipairs(spec.stationSpecs) do
    local stop = construction.at_train_stop(surface, row)
    assert(stop.connected_rail and stop.backer_name == row.label, "Detached or renamed native dock " .. row.label)
    if not full_cargo then assert(stop.trains_limit == row.trainLimit, "Wrong queue limit at " .. row.label) end
  end
  local sources = {}
  for _, row in ipairs(spec.oreSites) do
    local count = 0
    for _, mark in ipairs(row.drills or {}) do
      local drill = locate(surface, "electric-mining-drill", mark.position)
      assert(drill.force == force, "Wrong native miner owner at " .. point_key(mark.position))
      count = count + 1
    end
    for _, mark in ipairs(row.wells or {}) do
      assert(locate(surface, "pumpjack", mark).force == force, "Wrong native oil well owner")
      count = count + 1
    end
    if row.shore then
      assert(locate(surface, "offshore-pump", row.shore).force == force, "Wrong native pump owner")
      count = count + 1
    end
    assert(count > 0, "No natural producer at station " .. row.station.label)
    sources[row.material] = (sources[row.material] or 0) + count
  end
  return {
    railEntities=track_count, connectedSignals=connected_signals,
    stations=#spec.stationSpecs, stationLimits=station_limits, protectedFootprintOverlaps=protected, naturalSources=sources,
  }
end

function audit.starter(surface, force, spec)
  local applied, missing = 0, {}
  for _, name in ipairs(spec.research) do
    if force.technologies[name] and force.technologies[name].researched then
      applied = applied + 1
    else
      missing[#missing+1] = name
    end
  end
  assert(#missing == 0, "Missing requested starter research: " .. table.concat(missing, ", "))
  local spawn = force.get_spawn_position(surface)
  assert(spawn.x == spec.spawn.x and spawn.y == spec.spawn.y, "Unexpected player spawn")
  local chest = locate(surface, "steel-chest", spec.armor.position)
  local inventory = chest.get_inventory(defines.inventory.chest)
  local armor, robots = inventory[1], inventory.get_item_count{name="construction-robot",quality="legendary"}
  assert(armor.valid_for_read and armor.name == "mech-armor" and armor.quality.name == "legendary"
    and armor.grid and armor.grid.count() == 47 and robots == 248, "Missing native armor and builder robot kit")
  return {researchCount=applied, spawn=spawn,
    armor={count=armor.count,quality=armor.quality.name,equipment=armor.grid.count()}, legendaryConstructionRobots=robots,
    surfaces=#game.surfaces, peaceful=surface.peaceful_mode}
end

local function check_interrupts(schedule, wanted)
  local interruptions = schedule.get_interrupts()
  assert(#interruptions == #wanted, "Missing freight interrupt")
  for index, entry in ipairs(wanted) do
    local actual = interruptions[index]
    assert(actual.name == entry.name and #actual.targets == #entry.targets
      and (actual.inside_interrupt or false) == (entry.inside_interrupt or false), "Incorrect native train interrupt " .. entry.name)
    dispatch.assert_conditions(actual.conditions,entry.conditions,entry.name .. " trigger")
    for target_index, target in ipairs(entry.targets) do
      local native_target = actual.targets[target_index]
      assert(native_target.station == target.station, "Incorrect native interrupt target for " .. entry.name)
      dispatch.assert_conditions(native_target.wait_conditions,target.wait_conditions,entry.name .. " at " .. target.station)
    end
  end
end

function audit.roster(surface, force, spec, verify_interrupts)
  local train_by_route = {}
  local trains = fleet.find(surface, force)
  local wanted_interrupts = verify_interrupts ~= false and dispatch.interrupts(spec.demand)
  assert(#trains == #spec.demand.trains, "Save freight count differs from demand plan")
  for _, train in ipairs(trains) do
    assert(not train.manual_mode, "Expected automatic startup trains")
    local schedule = train.get_schedule()
    local records = fleet.records(train)
    assert(#records == 2, "Expected an output-input cycle for " .. schedule.group)
    local key = verify_interrupts == false and records[2].station or schedule.group
    assert(not train_by_route[key], "Duplicate native freight route " .. key)
    train_by_route[key] = {train=train, records=records}
  end
  local results = {}
  for _, row in ipairs(spec.demand.trains) do
    local key = verify_interrupts == false and row.destination or row.group
    local match = assert(train_by_route[key], "Missing freight route " .. key)
    local train, records = match.train, match.records
    local schedule = train.get_schedule()
    assert(records[1].station == row.source and records[2].station == row.destination,
      "Incorrect regular route for " .. row.group)
    if row.loading.type ~= "full" then
      assert(row.loading.condition.comparator == "≥" and row.loading.condition.constant == row.batch
        and row.loading.condition.first_signal.name == row.material, "Incorrect planned load quantity for " .. row.group)
    end
    local wanted = dispatch.records(row)
    dispatch.assert_conditions(records[1].wait_conditions,wanted[1].wait_conditions,row.group .. " loading")
    dispatch.assert_conditions(records[2].wait_conditions,wanted[2].wait_conditions,row.group .. " unloading")
    if row.departurePriority then
      assert(construction.at_train_stop(surface,row.berth).train_stop_priority == row.departurePriority,
        "Incorrect native departure priority for " .. row.group)
    end
    assert(#train.carriages == row.wagonCount + 1 and #train.locomotives.front_movers + #train.locomotives.back_movers == 1,
      "Incorrect native consist length for " .. row.group)
    assert((row.wagon == "fluid-wagon" and #train.fluid_wagons == row.wagonCount) or
      (row.wagon == "cargo-wagon" and #train.cargo_wagons == row.wagonCount), "Incorrect native wagon type")
    dispatch.cargo_capacity(train, row)
    if wanted_interrupts then check_interrupts(schedule, wanted_interrupts) end
    results[#results+1] = {train=train, planned=row}
  end
  return results
end

function audit.find(surface, name, position)
  return locate(surface, name, position)
end

return audit
