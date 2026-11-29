local config = helpers.json_to_table(require("fixture"))
local directions = {
  [defines.direction.north]={0,-1}, [defines.direction.east]={1,0},
  [defines.direction.south]={0,1}, [defines.direction.west]={-1,0}
}

local function at_offset(position, dx, dy)
  return {x=position.x+dx, y=position.y+dy}
end

local function prepare_terrain(surface, terrain, anchor)
  if not terrain then return end
  if terrain.type == "shoreline" or terrain.type == "oil-well" then
    local tiles = {}
    for x=-8,8 do
      for y=-8,8 do tiles[#tiles+1] = {name="grass-1",position=at_offset(anchor,x,y)} end
    end
    surface.set_tiles(tiles,false,false,false,false)
  end
  -- The center-based placement can move the origin by a tile for mixed odd/even footprints.
  -- Solid resource stays inside this laboratory's surface and every drill can find it.
  if terrain.type == "solid-resource" then
    for y=-24,24 do
      for x=-52,52 do
        surface.create_entity{name=terrain.item, position=at_offset(anchor,x+0.5,y+0.5), amount=20000}
      end
    end
  end
end

local function place_on_resource(surface, force, contents, terrain, anchor)
  if terrain.type == "oil-well" then
    assert(surface.create_entity{name="crude-oil", position=at_offset(terrain.position,anchor.x,anchor.y), amount=100000}, "Laboratory oil well")
  else
    local water = directions[terrain.direction]
    local cross = {-water[2],water[1]}
    local tiles = {}
    local shore = at_offset(terrain.shore,anchor.x,anchor.y)
    for depth=1,4 do
      for width=-3,3 do
        tiles[#tiles+1] = {name="water",position=at_offset(shore,water[1]*depth+cross[1]*width,water[2]*depth+cross[2]*width)}
      end
    end
    surface.set_tiles(tiles,false,false,false,false)
  end
  for _, row in ipairs(contents) do
    local args = {name=row.name, position=at_offset(row.position,anchor.x,anchor.y), force=force, direction=row.direction or 0}
    assert(surface.can_place_entity(args), "Terrain cannot place " .. row.name .. " at " .. args.position.x .. "," .. args.position.y)
    assert(surface.create_entity(args), "Unable to materialize " .. row.name)
  end
  return anchor.x,anchor.y
end

local function place(surface, force, spec, anchor)
  local temporary = game.create_inventory(1)
  local blueprint = temporary[1]
  assert(blueprint.import_stack(spec.exchange) == 0, "Blueprint cannot be imported")
  local contents = blueprint.get_blueprint_entities()
  local min_x, min_y = math.huge, math.huge
  for _, entity in ipairs(contents) do
    min_x = math.min(min_x, entity.position.x)
    min_y = math.min(min_y, entity.position.y)
  end
  prepare_terrain(surface,spec.terrain,anchor)
  if spec.terrain and spec.terrain.type ~= "solid-resource" then
    temporary.destroy()
    return place_on_resource(surface,force,contents,spec.terrain,anchor)
  end
  local ghosts = blueprint.build_blueprint{surface=surface, force=force, position=anchor, skip_fog_of_war=false}
  local built, world_x, world_y, missed = 0, math.huge, math.huge, {}
  for _, ghost in pairs(ghosts) do
    if ghost.valid and ghost.name=="entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        built = built+1
        world_x = math.min(world_x,entity.position.x)
        world_y = math.min(world_y,entity.position.y)
      else
        missed[#missed+1]=ghost.ghost_name .. "@" .. ghost.position.x .. "," .. ghost.position.y
      end
    end
  end
  temporary.destroy()
  assert(built == #contents and built == spec.entities, ("Built %d/%d blueprint entities; %d ghosts; missed %s"):format(built, #contents,#ghosts,table.concat(missed," ")))
  return world_x-min_x, world_y-min_y
end

local function attach_power(surface, force, pole, output)
  for dx=-3,3 do
    for dy=-3,3 do
      local args = {name="electric-energy-interface", position=at_offset(pole.position,dx,dy), force=force, snap_to_tile=true}
      if surface.can_place_entity(args) then
        local interface = surface.create_entity(args)
        if interface.electric_network_id == pole.electric_network_id then
          interface.power_production = output and 0 or 1000000
          interface.output_flow_limit = output and 0 or 1000000
          interface.power_usage = output or 0
          interface.input_flow_limit = output or 0
          return
        end
        interface.destroy()
      end
    end
  end
  error("No position to attach the test electric interface")
end

local function setup_unit(surface, force, spec, anchor)
  local dx,dy = place(surface,force,spec,anchor)
  local area = {at_offset({x=spec.bounds.minX,y=spec.bounds.minY},dx,dy), at_offset({x=spec.bounds.maxX,y=spec.bounds.maxY},dx,dy)}
  local test = {spec=spec, inputs={}, outputs={}, generators={}, energy=0, built=spec.entities, area=area, surface=surface, offset={x=dx,y=dy}}
  local function entity_at(name, p)
    return assert(surface.find_entity(name,at_offset(p,dx,dy)), name .. " missing at " .. p.x .. ", " .. p.y)
  end
  local powering, fluids = nil, {}
  for _, port in ipairs(spec.ports) do
    if port.role == "power" then powering = entity_at("medium-electric-pole",port.position)
    elseif port.medium == "belt" then
      local belt = entity_at("fast-transport-belt",port.position)
      local entry = {name=port.item,entity=belt,expected=port.rate,count=0,lanes={0,0}}
      if port.role == "input" then test.inputs[#test.inputs+1] = entry else test.outputs[#test.outputs+1] = entry end
    else
      local pipe = entity_at("pipe",port.position)
      local dir = directions[port.direction]
      local sign = port.role == "input" and -1 or 1
      local position = at_offset(pipe.position,dir[1]*sign,dir[2]*sign)
      if port.role == "input" then
        local source = assert(surface.create_entity{name="infinity-pipe",position=position,force=force}, "Fluid input "..port.fluid)
        source.set_infinity_pipe_filter{name=port.fluid,percentage=1,mode="at-least",temperature=prototypes.fluid[port.fluid].default_temperature}
        fluids[#fluids+1] = {name=port.fluid,entity=pipe}
      else
        local outlet = assert(surface.create_entity{name="pipe",position=position,force=force}, "Fluid output "..port.fluid)
        test.outputs[#test.outputs+1] = {name=port.fluid,entity=outlet,expected=port.rate,count=0,fluid=true}
      end
    end
  end
  if powering then
    local actual_load = spec.name == "steam-power" and spec.ratings.powerMW * 1000000 / 60 * 1.5 or nil
    attach_power(surface,force,powering,actual_load)
    if actual_load then
      test.generators = surface.find_entities_filtered{area=area,name="steam-engine",force=force}
    end
  end
  for _, startup in ipairs(spec.startup or {}) do
    local entity = entity_at(startup.name,startup.position)
    assert(entity.get_fuel_inventory().insert{name=startup.item,count=startup.count}==startup.count,"Cannot seed boiler fuel")
  end
  test.fluids = fluids
  return test
end

local function summarize()
  local entries, passed = {}, true
  local minutes = config.duration / 3600
  for _, test in ipairs(storage.units) do
    local result = {name=test.spec.name,blueprintSha256=test.spec.sha256,pass=true,placedEntities=test.built}
    if test.error then result.error=test.error result.pass=false
    elseif #test.generators > 0 then
      result.powerMW = test.energy / (config.duration/60) / 1000000
      result.plannedPowerMW = test.spec.ratings.powerMW
      result.pass = result.powerMW > result.plannedPowerMW*0.975
    else
      result.outputs = {}
      for _, output in ipairs(test.outputs) do
        local rate = output.count/minutes
        local expected = output.expected
        result.outputs[#result.outputs+1] = {name=output.name,plannedPerMinute=expected,actualPerMinute=rate,delivered=output.count,lanes=output.lanes}
        if (expected and rate < expected*0.975) or rate <= 0 then result.pass = false end
      end
    end
    if not result.pass then
      passed=false
      if test.area then
        local definitions = {}
        for name, id in pairs(defines.entity_status) do definitions[id]=name end
        result.machines = {}
        for _, machine in ipairs(test.surface.find_entities_filtered{area=test.area,type="assembling-machine",force="player"}) do
          local recipe=machine.get_recipe()
          local inventory=machine.get_inventory(defines.inventory.crafter_input)
          result.machines[#result.machines+1] = {name=recipe and recipe.name, finished=machine.products_finished,
            x=machine.position.x-test.offset.x, y=machine.position.y-test.offset.y,
            status=definitions[machine.status], ingredients=inventory and inventory.get_contents()}
        end
      end
    end
    entries[#entries+1] = result
  end
  helpers.write_file("industry-throughput.json", helpers.table_to_json{
    pass=passed, engineVersion=script.active_mods.base, mods=script.active_mods, entries=entries,
    warmupGameMinutes=config.warmup/3600, measuredGameMinutes=minutes,
    context="Normal quality, no researched inserter or mining bonuses. For isolated throughput, input belts were continuously fed and pipe supplies available, products removed and counted at external outlet ports. Isolated steam used only seeded starter fuel, water, belt coal and a measured consuming electric load. The offshore pump and pumpjack entities came from importing the exchange string and were placed at its declared relative offsets against matching fixture terrain; other assets used native blueprint ghost placement."
  },false)
  script.finish_test(passed)
end

script.on_init(function()
  local force = game.forces.player
  local surface = game.create_surface("rail-industry-throughput")
  surface.generate_with_lab_tiles = true
  for _, name in ipairs{"steel-plate","stone-brick","engine-unit","copper-cable","electronic-circuit","advanced-circuit","processing-unit","sulfuric-acid","sulfur","battery","lubricant","plastic-bar",
    "advanced-oil-processing","basic-oil-processing","heavy-oil-cracking","light-oil-cracking"} do
    if force.recipes[name] then force.recipes[name].enabled=true end
  end
  storage.units = {}
  for index, spec in ipairs(config.fixtures) do
    local anchor = {x=((index-1)%4)*256,y=math.floor((index-1)/4)*96}
    surface.request_to_generate_chunks(anchor, 3)
    surface.force_generate_chunk_requests()
    local status, result = pcall(setup_unit,surface,force,spec,anchor)
    storage.units[#storage.units+1] = status and result or {spec=spec,error=tostring(result)}
  end
  storage.started=game.tick
end)

script.on_event(defines.events.on_tick, function(event)
  local elapsed=event.tick-storage.started
  if elapsed <= 0 then return end
  local measure=elapsed > config.warmup
  for _, test in ipairs(storage.units) do
    if not test.error then
      for _, input in ipairs(test.inputs) do
        for lane=1,2 do input.entity.get_transport_line(lane).insert_at_back{name=input.name,count=1} end
      end
      for _, output in ipairs(test.outputs) do
        if output.fluid then
          local drained = output.entity.remove_fluid(1,100000)
          if drained and drained.name==output.name and measure then output.count=output.count+drained.amount end
        else
          for lane=1,2 do
            local count=output.entity.get_transport_line(lane).remove_item{name=output.name,count=16}
            if measure then
              output.count=output.count+count
              output.lanes[lane]=output.lanes[lane]+count
            end
          end
        end
      end
      for _, generator in ipairs(test.generators) do if measure then test.energy=test.energy+generator.energy_generated_last_tick end end
    end
  end
  if elapsed >= config.warmup + config.duration then summarize() end
end)
