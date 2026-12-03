local fixture = helpers.json_to_table(require("fixture"))
local minute = 3600
local technology_name = "follower-robot-count-5"
local report_name = "research-native.json"

local function finish(pass, error_message)
  local report = storage.report or {}
  report.pass = pass
  report.error = error_message
  report.engineVersion = script.active_mods.base
  report.activeMods = script.active_mods
  helpers.write_file(report_name, helpers.table_to_json(report), false)
  script.finish_test(pass)
end

local function build_blueprint(surface, force)
  local inventory = game.create_inventory(1)
  local blueprint = inventory[1]
  assert(blueprint.import_stack(fixture.exchange) == 0, "Blueprint import failed")
  local min_x, min_y = math.huge, math.huge
  local source = blueprint.get_blueprint_entities()
  for _, entry in ipairs(source) do
    min_x = math.min(min_x, entry.position.x)
    min_y = math.min(min_y, entry.position.y)
  end
  surface.request_to_generate_chunks({0, 0}, 6)
  surface.force_generate_chunk_requests()
  local count, world_x, world_y = 0, math.huge, math.huge
  local ghosts = blueprint.build_blueprint{surface = surface, force = force, position = {0, 0},
    build_mode = defines.build_mode.normal, skip_fog_of_war = false}
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive = false}
      if entity then
        count = count + 1
        world_x = math.min(world_x, entity.position.x)
        world_y = math.min(world_y, entity.position.y)
      end
    end
  end
  inventory.destroy()
  assert(count == #source and count == fixture.entityCount, "Some blueprint entities were not placed")
  storage.report.placedEntities = count
  return {x = world_x - min_x, y = world_y - min_y}
end

local function supply_power(surface, force, pole)
  local network = assert(pole.electric_network_id, "No declared power network")
  for y = -3, 3 do
    for x = -3, 3 do
      local args = {name = "electric-energy-interface", force = force, snap_to_tile = true,
        position = {x = pole.position.x + x, y = pole.position.y + y}}
      if surface.can_place_entity(args) then
        local source = surface.create_entity(args)
        if source.electric_network_id == network then
          source.power_production = 50000000
          source.output_flow_limit = 50000000
          source.power_usage = 0
          return
        end
        source.destroy()
      end
    end
  end
  error("Unable to energize the west pole")
end

local function join_port(surface, force, port, offset)
  local x, y = port.position.x + offset.x, port.position.y + offset.y
  if port.role == "power" then
    local pole = assert(surface.find_entity("medium-electric-pole", {x, y}), "Missing power port")
    supply_power(surface, force, pole)
    return
  end
  local belt = assert(surface.find_entity("fast-transport-belt", {x, y}), "Missing belt port for " .. port.item)
  assert(belt.direction == defines.direction.east, "Expected east-facing inlet")
  local feeder = assert(surface.create_entity{name = belt.name, force = force, direction = belt.direction,
    position = {x - 1, y}}, "No room for belt extension")
  storage.inputs[#storage.inputs + 1] = {belt = feeder, item = port.item, rate = port.supplyPerMinute,
    admitted = 0, measured = 0, next_lane = 1}
end

local function complete_prerequisites(technology)
  for _, prerequisite in pairs(technology.prerequisites) do
    if not prerequisite.researched then
      complete_prerequisites(prerequisite)
      prerequisite.researched = true
    end
  end
end

local function initialize()
  local force = game.forces.player
  local surface = game.create_surface("Seven science pack test")
  surface.generate_with_lab_tiles = true
  storage.surface = surface
  storage.inputs = {}
  storage.report = {blueprintSha256 = fixture.blueprintSha256, warmupGameMinutes = fixture.warmup / minute,
    measuredGameMinutes = fixture.duration / minute, minuteUnits = {}}
  local offset = build_blueprint(surface, force)
  for _, port in ipairs(fixture.ports) do join_port(surface, force, port, offset) end
  local labs = surface.find_entities_filtered{name = "lab", force = force}
  assert(#labs == fixture.labs, "Unexpected lab count")
  storage.report.labs = #labs
  storage.report.labSpeedModifier = force.laboratory_speed_modifier
  local technology = assert(force.technologies[technology_name], "Seven-pack technology unavailable")
  complete_prerequisites(technology)
  assert(force.add_research(technology), "Unable to queue seven-pack research")
  assert(force.current_research and force.current_research.name == technology_name, "Incorrect research running")
  local items = {}
  for _, ingredient in pairs(technology.research_unit_ingredients) do items[ingredient.name] = ingredient.amount end
  for _, input in ipairs(storage.inputs) do
    assert(items[input.item] == 1, "Fixture does not consume " .. input.item .. " at one per unit")
  end
  assert(#technology.research_unit_ingredients == 7 and #storage.inputs == 7, "Seven independent inputs required")
  storage.report.technology = technology_name
  storage.report.technologySecondsPerUnit = technology.research_unit_energy / 60
  storage.research_units = technology.research_unit_count
  storage.start_tick = game.tick
end

local function feed(input, elapsed, measured)
  local quota = math.floor(elapsed * input.rate / minute)
  for index = 0, 1 do
    if input.admitted >= quota then return end
    local lane = (input.next_lane + index - 1) % 2 + 1
    if input.belt.get_transport_line(lane).insert_at_back{name = input.item, count = 1} then
      input.admitted = input.admitted + 1
      input.next_lane = lane % 2 + 1
      if measured then input.measured = input.measured + 1 end
      return
    end
  end
end

local function snapshot(force)
  local measured = {}
  local statistics = force.get_item_production_statistics(storage.surface)
  for _, input in ipairs(storage.inputs) do
    measured[input.item] = statistics.get_output_count({name = input.item, quality = "normal"})
  end
  return measured
end

local function finalize(force)
  local report = storage.report
  local units = force.research_progress * storage.research_units - storage.unitsBefore
  report.completedResearchUnits = units
  report.researchUnitsPerMinute = units / report.measuredGameMinutes
  report.nominalUnitsPerMinute = fixture.unitsPerMinute
  report.scienceConsumption = {}
  report.inputAdmission = {}
  local latest = snapshot(force)
  local pass = math.abs(report.researchUnitsPerMinute - fixture.unitsPerMinute) < 0.01
  for _, input in ipairs(storage.inputs) do
    local used = latest[input.item] - storage.consumedBefore[input.item]
    report.scienceConsumption[input.item] = {items = used, itemsPerMinute = used / report.measuredGameMinutes}
    report.inputAdmission[input.item] = {items = input.measured, itemsPerMinute = input.measured / report.measuredGameMinutes}
    if math.abs(used - units) > fixture.labs then pass = false end
  end
  finish(pass)
end

script.on_init(function()
  local ok, message = pcall(initialize)
  if not ok then finish(false, tostring(message)) end
end)

script.on_event(defines.events.on_tick, function(event)
  if not storage.start_tick then return end
  local elapsed = event.tick - storage.start_tick
  local force = game.forces.player
  if force.current_research == nil or force.current_research.name ~= technology_name then
    finish(false, "The fixture research stopped before the measurement ended")
    return
  end
  for _, input in ipairs(storage.inputs) do feed(input, elapsed, elapsed > fixture.warmup) end
  local sampled_ticks = elapsed - fixture.warmup
  local units = force.research_progress * storage.research_units
  if sampled_ticks == 0 then
    storage.unitsBefore = units
    storage.lastUnits = units
    storage.consumedBefore = snapshot(force)
  elseif sampled_ticks > 0 and sampled_ticks % minute == 0 then
    local counts = storage.report.minuteUnits
    counts[#counts + 1] = units - storage.lastUnits
    storage.lastUnits = units
  end
  if sampled_ticks == fixture.duration then finalize(force) end
end)
