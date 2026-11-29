local fixture = require("fixture")
local config = helpers.json_to_table(fixture.config)

local function finish(report, passed)
  report.pass = passed
  report.engineVersion = script.active_mods.base
  report.activeMods = script.active_mods
  helpers.write_file("smelting-throughput.json", helpers.table_to_json(report), false)
  script.finish_test(passed)
end

local function find_belt(surface, x, y, direction)
  for _, entity in ipairs(surface.find_entities_filtered{position={x,y}, radius=0.2, type="transport-belt"}) do
    if entity.position.x == x and entity.position.y == y and entity.direction == direction then
      return entity
    end
  end
  error(("Missing expected %s belt at (%s, %s)"):format(helpers.direction_to_string(direction), x, y))
end

local function connect_test_power(surface, force)
  local supplied = {}
  local interfaces = 0
  for _, pole in ipairs(surface.find_entities_filtered{type="electric-pole", force=force}) do
    local network = pole.electric_network_id
    if network and not supplied[network] then
      for y = -4, 4 do
        for x = -4, 4 do
          if not supplied[network] then
            local args = {
              name="electric-energy-interface",
              position={pole.position.x+x,pole.position.y+y},
              force=force,
              snap_to_tile=true
            }
            if surface.can_place_entity(args) then
              local source = surface.create_entity(args)
              if source.electric_network_id == network then
                source.power_production = 250000
                source.output_flow_limit = 250000
                source.power_usage = 0
                supplied[network] = true
                interfaces = interfaces + 1
              else
                source.destroy()
              end
            end
          end
        end
      end
    end
  end
  assert(interfaces > 0, "No production electric network could be powered")
  return interfaces
end

local function setup()
  local surface = game.create_surface("F21 smelter test")
  surface.generate_with_lab_tiles = true
  local force = game.forces.player
  local inventory = game.create_inventory(1)
  local blueprint = inventory[1]
  assert(blueprint.import_stack(fixture.blueprint) == 0, "Blueprint import failed")
  local entities = assert(blueprint.get_blueprint_entities(), "Blueprint has no entities")
  local minimum_x, minimum_y = math.huge, math.huge
  local radius = 2
  for _, entry in ipairs(entities) do
    local p = entry.position
    minimum_x = math.min(minimum_x,p.x)
    minimum_y = math.min(minimum_y,p.y)
    radius = math.max(radius, math.ceil(math.max(math.abs(p.x),math.abs(p.y))/32)+1)
  end
  assert(radius <= 32, "Blueprint bounds exceed the F21 test surface")
  surface.request_to_generate_chunks({0,0},radius)
  surface.force_generate_chunk_requests()
  local placed = blueprint.build_blueprint{
    surface=surface, force=force, position={0,0}, build_mode=defines.build_mode.normal, skip_fog_of_war=false
  }
  for _, ghost in ipairs(placed) do
    if ghost.valid and ghost.name=="tile-ghost" then ghost.silent_revive{raise_revive=false} end
  end
  local world_x, world_y = math.huge, math.huge
  local count = 0
  for _, ghost in ipairs(placed) do
    if ghost.valid and ghost.name=="entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        world_x = math.min(world_x,entity.position.x)
        world_y = math.min(world_y,entity.position.y)
        count = count+1
      end
    end
  end
  inventory.destroy()
  assert(count == #entities, ("Only %d of %d blueprint entities were built"):format(count,#entities))
  local native_offset_x = world_x-minimum_x
  local native_offset_y = world_y-minimum_y
  local port_x = config.offset.x+native_offset_x+0.5
  local port_y = config.offset.y+native_offset_y
  storage.cells = {}
  for index = 1, config.cells do
    local y = port_y + 24*(index-1)
    storage.cells[index] = {
      ore=find_belt(surface,port_x,y+0.5,defines.direction.east),
      coal=find_belt(surface,port_x,y+17.5,defines.direction.east),
      plate=find_belt(surface,port_x,y+8.5,defines.direction.west),
      delivered={0,0}, minute={},
      suppliedOre=0,suppliedCoal=0,previousOutput=0
    }
  end
  storage.surface = surface
  storage.poweredNetworks = connect_test_power(surface,force)
  storage.placedEntities = count
  storage.nativeOffset = {x=native_offset_x,y=native_offset_y}
  storage.start = game.tick
end

local function feed(line, name)
  return line.insert_at_back{name=name, count=1} and 1 or 0
end

local function sample(cell, elapsed)
  for lane = 1,2 do
    cell.suppliedOre=cell.suppliedOre+feed(cell.ore.get_transport_line(lane),"iron-ore")
    cell.suppliedCoal=cell.suppliedCoal+feed(cell.coal.get_transport_line(lane),"coal")
    local count=cell.plate.get_transport_line(lane).remove_item{name="iron-plate",count=16}
    if elapsed > config.warmupTicks then
      cell.delivered[lane]=cell.delivered[lane]+count
    end
  end
  if elapsed > config.warmupTicks and (elapsed-config.warmupTicks)%3600 == 0 then
    local output=cell.delivered[1]+cell.delivered[2]
    cell.minute[#cell.minute+1]=output-cell.previousOutput
    cell.previousOutput=output
  end
end

local function summarize()
  local outputs = {}
  local total = 0
  local passed = true
  local duration = config.measureTicks/3600
  for index, cell in ipairs(storage.cells) do
    local delivered = cell.delivered[1]+cell.delivered[2]
    local rate = delivered/duration
    outputs[index] = {
      cell = index==1 and "A" or "B",
      ironPlates = delivered, perGameMinute = rate, perLane = cell.delivered,
      minuteCounts = cell.minute, suppliedOreSinceStart = cell.suppliedOre, suppliedCoalSinceStart=cell.suppliedCoal
    }
    total = total+delivered
    if rate < config.targetPerCell then passed = false end
  end
  local furnaces = {}
  for _, furnace in ipairs(storage.surface.find_entities_filtered{type="furnace",force="player"}) do
    local recipe = furnace.get_recipe()
    local item = recipe and recipe.name or "no-recipe"
    local summary = furnaces[item] or {count=0,productsFinished=0}
    summary.count = summary.count + 1
    summary.productsFinished = summary.productsFinished + furnace.products_finished
    furnaces[item] = summary
  end
  finish({
    scope="Continuous feed to ore and coal input belts, native plates counted at the exit belts",
    warmupGameMinutes=config.warmupTicks/3600, measuredGameMinutes=duration,
    minimumPerCell=config.targetPerCell, ironPlates=total, perGameMinute=total/duration, cells=outputs,
    placedEntities=storage.placedEntities, poweredNetworks=storage.poweredNetworks,
    furnaces=furnaces, portOrigin=config.offset, blueprintWorldOffset=storage.nativeOffset
  },passed)
end

script.on_init(function()
  local ok, message = pcall(setup)
  if not ok then
    finish({stage="setup",error=tostring(message)},false)
  end
end)

script.on_event(defines.events.on_tick,function(event)
  if storage.start == nil then return end
  local elapsed=event.tick-storage.start
  if elapsed < 1 then return end
  for _, cell in ipairs(storage.cells) do sample(cell,elapsed) end
  if elapsed >= config.warmupTicks+config.measureTicks then summarize() end
end)
