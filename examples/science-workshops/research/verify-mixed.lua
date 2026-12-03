local fixture = helpers.json_to_table(require("fixture"))
local minute = 3600
local report_name = "research-mixed-native.json"

local function finish(pass, message)
  local report = storage.report or {}
  report.pass = pass
  report.error = message
  report.engineVersion = script.active_mods.base
  report.activeMods = script.active_mods
  helpers.write_file(report_name, helpers.table_to_json(report), false)
  script.finish_test(pass)
end

local function position_key(name, x, y)
  return name .. "@" .. x .. "," .. y
end

local function place(surface, force, anchor)
  local inventory = game.create_inventory(1)
  local blueprint = inventory[1]
  assert(blueprint.import_stack(fixture.exchange) == 0, "Blueprint import failed")
  local source = assert(blueprint.get_blueprint_entities())
  local min_x, min_y = math.huge, math.huge
  for _, entity in ipairs(source) do
    min_x = math.min(min_x, entity.position.x)
    min_y = math.min(min_y, entity.position.y)
  end
  surface.request_to_generate_chunks(anchor, math.ceil(math.max(fixture.width, fixture.height) / 32) + 2)
  surface.force_generate_chunk_requests()
  local ghosts = blueprint.build_blueprint{surface = surface, force = force, position = anchor,
    build_mode = defines.build_mode.normal, skip_fog_of_war = false}
  local count, world_x, world_y = 0, math.huge, math.huge
  local built = {}
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive = false}
      if entity then
        local position = entity.position
        count = count + 1
        world_x = math.min(world_x, position.x)
        world_y = math.min(world_y, position.y)
        built[position_key(entity.name, position.x, position.y)] = entity
      end
    end
  end
  inventory.destroy()
  assert(count == #source and count == fixture.entityCount,
    ("Placed %d/%d entities for %s"):format(count, #source, force.name))
  local offset = {x = world_x - min_x, y = world_y - min_y}
  for _, entity in ipairs(source) do
    local key = position_key(entity.name, entity.position.x + offset.x, entity.position.y + offset.y)
    assert(built[key], "Blueprint geometry changed at " .. key)
  end
  return offset, count
end

local function connect_power(surface, force, offset)
  local x, y = fixture.power.x + offset.x, fixture.power.y + offset.y
  local pole = assert(surface.find_entity("medium-electric-pole", {x, y}), "Missing power port")
  local source = assert(surface.create_entity{name = "electric-energy-interface", force = force,
    position = {x + 1, y - 1}, snap_to_tile = true}, "Could not place test power supply")
  assert(source.electric_network_id == pole.electric_network_id, "Test supply missed the power port")
  source.power_production = 50000000
  source.output_flow_limit = 50000000
  source.power_usage = 0
  return pole.electric_network_id
end

local function connect_inputs(surface, force, offset)
  local lanes = {}
  for _, port in ipairs(fixture.inputs) do
    local x, y = port.position.x + offset.x, port.position.y + offset.y
    local inlet = assert(surface.find_entity("fast-transport-belt", {x, y}), "Missing mixed-belt inlet")
    assert(inlet.direction == defines.direction.south, "Mixed-belt inlet must face south")
    local feeder = assert(surface.create_entity{name = inlet.name, force = force, direction = inlet.direction,
      position = {x, y - 1}}, "No room for input belt extension")
    for index, lane in ipairs(port.lanes) do
      lanes[#lanes + 1] = {line = feeder.get_transport_line(index), item = lane.item, admitted = 0}
    end
  end
  assert(#lanes == 8, "Four mixed-belt inputs are required")
  return lanes
end

local function unlock_prerequisites(technology)
  for _, prerequisite in pairs(technology.prerequisites) do
    if not prerequisite.researched then
      unlock_prerequisites(prerequisite)
      prerequisite.researched = true
    end
  end
end

local function start_center(surface, name, anchor)
  local force = game.create_force(name)
  local offset, count = place(surface, force, anchor)
  local network = connect_power(surface, force, offset)
  local inputs = connect_inputs(surface, force, offset)
  local labs = surface.find_entities_filtered{name = "lab", force = force}
  assert(#labs == fixture.labs, "Unexpected lab count")
  for _, lab in ipairs(labs) do
    assert(lab.electric_network_id == network, "An experiment lab is outside the center's electrical network")
  end
  for level = 1, fixture.labSpeedLevel do
    local speed = assert(force.technologies["research-speed-" .. level])
    unlock_prerequisites(speed)
    speed.researched = true
  end
  local technology = assert(force.technologies[fixture.technology], "Technology is not available")
  unlock_prerequisites(technology)
  local ingredients = {}
  for _, ingredient in ipairs(technology.research_unit_ingredients) do ingredients[ingredient.name] = ingredient.amount end
  assert(#technology.research_unit_ingredients == #inputs, "Technology must use exactly eight science packs")
  for _, lane in ipairs(inputs) do
    assert(ingredients[lane.item] == 1, "Technology needs one " .. lane.item .. " per unit")
  end
  assert(force.add_research(technology), "Unable to start research for " .. name)
  local seconds = technology.research_unit_energy / 60
  local capacity = #labs * (1 + force.laboratory_speed_modifier) * 60 / seconds
  assert(capacity > fixture.laneRate, "Lab capacity does not cover a full red belt lane")
  return {force = force, name = name, worldOffset = offset, placed = count, inputs = inputs,
    completed = 0, cost = technology.research_unit_count, seconds = seconds, capacity = capacity,
    samples = {}, technology = technology}
end

local function progress(center)
  return (center.completed + center.force.research_progress) * center.cost
end

local function consumption(center)
  local values = {}
  local production = center.force.get_item_production_statistics(storage.surface)
  for _, lane in ipairs(center.inputs) do
    values[lane.item] = production.get_output_count{name = lane.item, quality = "normal"}
  end
  return values
end

local function summarize()
  local report = storage.report
  local duration = fixture.duration / minute
  local passed = true
  for _, center in ipairs(storage.centers) do
    local units = (progress(center) - center.startUnits) / duration
    local row = {name = center.name, placedEntities = center.placed, labSpeedModifier = center.force.laboratory_speed_modifier,
      technologySecondsPerUnit = center.seconds, nominalLabCapacityPerMinute = center.capacity, targetPerMinute = fixture.laneRate,
      researchUnitsPerMinute = units, scienceConsumption = {}, inputAdmission = {}, minuteUnits = center.samples, pass = true,
      offset = center.worldOffset}
    local used = consumption(center)
    -- The belt rate is a physical limit; the raw science value of agricultural packs falls in transit.
    -- Check that the fresh-pack feed runs full and research stays close to the belt limit.
    row.pass = units >= fixture.laneRate * 0.95
    for _, lane in ipairs(center.inputs) do
      local rate = (used[lane.item] - center.startConsumption[lane.item]) / duration
      row.scienceConsumption[lane.item] = rate
      row.inputAdmission[lane.item] = lane.admitted / duration
      if lane.item == "agricultural-science-pack" then
        row.agriculturalScienceUnitsPerConsumedPack = rate > 0 and units / rate or 0
        if row.inputAdmission[lane.item] < fixture.laneRate - 1 or rate < units - 1 then row.pass = false end
      elseif math.abs(rate - units) > 2 or row.inputAdmission[lane.item] < units - 2 then
        row.pass = false
      end
    end
    if not row.pass then
      row.diagnostics = {research = center.force.current_research and center.force.current_research.name,
        researchEnabled = center.force.research_enabled, completed = center.completed, statuses = {}, missing = {}}
      local statuses = {}
      for name, id in pairs(defines.entity_status) do statuses[id] = name end
      for _, lab in ipairs(storage.surface.find_entities_filtered{name = "lab", force = center.force}) do
        local status = statuses[lab.status] or tostring(lab.status)
        row.diagnostics.statuses[status] = (row.diagnostics.statuses[status] or 0) + 1
        local inventory = lab.get_inventory(defines.inventory.lab_input)
        for _, lane in ipairs(center.inputs) do
          if inventory.get_item_count(lane.item) == 0 then
            row.diagnostics.missing[lane.item] = (row.diagnostics.missing[lane.item] or 0) + 1
          end
        end
      end
    end
    report.centers[#report.centers + 1] = row
    passed = passed and row.pass
  end
  finish(passed)
end

script.on_init(function()
  local ok, message = pcall(function()
    local surface = game.create_surface("Science center verification")
    surface.generate_with_lab_tiles = true
    storage.surface = surface
    storage.report = {technology = fixture.technology, labs = fixture.labs, blueprintSha256 = fixture.hash,
      warmupGameMinutes = fixture.warmup / minute, measuredGameMinutes = fixture.duration / minute, centers = {},
      scope = "Separate supply and power at declared ports, native Space Age biolab technology requeued on completion, fresh packs"}
    local first = start_center(surface, "center-a", {x = 0, y = 0})
    local east = start_center(surface, "center-east", {x = fixture.pitch.x, y = 0})
    assert(east.worldOffset.x - first.worldOffset.x == fixture.pitch.x and east.worldOffset.y == first.worldOffset.y,
      "Actual east copy does not match the declared pitch")
    local south = start_center(surface, "center-south", {x = 0, y = fixture.pitch.y})
    assert(south.worldOffset.y - first.worldOffset.y == fixture.pitch.y and south.worldOffset.x == first.worldOffset.x,
      "Actual south copy does not match the declared pitch")
    storage.centers = {first, east, south}
    storage.startTick = game.tick
  end)
  if not ok then finish(false, tostring(message)) end
end)

script.on_event(defines.events.on_research_finished, function(event)
  for _, center in ipairs(storage.centers or {}) do
    if event.research == center.technology then
      center.completed = center.completed + 1
      center.technology.researched = false
      assert(center.force.add_research(center.technology), "Unable to requeue the original technology")
      return
    end
  end
end)

script.on_event(defines.events.on_tick, function(event)
  if not storage.startTick then return end
  local elapsed = event.tick - storage.startTick
  local measured = elapsed - fixture.warmup
  for _, center in ipairs(storage.centers) do
    for _, lane in ipairs(center.inputs) do
      -- Using a real red belt limits one unpacked lane to 900 items per minute.
      if lane.line.insert_at_back{name = lane.item, count = 1} and measured > 0 then
        lane.admitted = lane.admitted + 1
      end
    end
    if measured == 0 then
      center.startUnits = progress(center)
      center.lastUnits = center.startUnits
      center.startConsumption = consumption(center)
    elseif measured > 0 and measured % minute == 0 then
      local units = progress(center)
      center.samples[#center.samples + 1] = units - center.lastUnits
      center.lastUnits = units
    end
  end
  if measured == fixture.duration then summarize() end
end)
