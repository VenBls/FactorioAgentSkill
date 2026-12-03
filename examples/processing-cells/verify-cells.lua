local fixture = require("fixture")
local config = helpers.json_to_table(fixture.config)
local minute = 3600
local steps = {[0]={0,-1},[4]={1,0},[8]={0,1},[12]={-1,0}}

local function finish(passed, message)
  local report = storage.report or {}
  report.pass = passed
  report.error = message
  report.engineVersion = script.active_mods.base
  report.activeMods = script.active_mods
  helpers.write_file("cell-throughput.json",helpers.table_to_json(report),false)
  script.finish_test(passed)
end

local function key(name,x,y)
  return name .. "@" .. x .. "," .. y
end

local function place_cells(surface, force)
  local inventory = game.create_inventory(1)
  local blueprint = inventory[1]
  assert(blueprint.import_stack(fixture.blueprint)==0,"Blueprint import failed")
  local source = assert(blueprint.get_blueprint_entities(),"Blueprint has no entities")
  local min_x, min_y = math.huge, math.huge
  local radius = 2
  local recipes = {}
  for _, entry in ipairs(source) do
    local p = entry.position
    min_x, min_y = math.min(min_x,p.x),math.min(min_y,p.y)
    radius = math.max(radius,math.ceil(math.max(math.abs(p.x),math.abs(p.y))/32)+2)
    if entry.recipe then recipes[entry.recipe]=true end
  end
  assert(radius<=16,"Blueprint exceeds processing-cell verification bounds")
  surface.request_to_generate_chunks({0,0},radius)
  surface.force_generate_chunk_requests()
  local ghosts = blueprint.build_blueprint{
    surface=surface,force=force,position={0,0},build_mode=defines.build_mode.normal,skip_fog_of_war=false
  }
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name=="tile-ghost" then ghost.silent_revive{raise_revive=false} end
  end
  local matched = {}
  local count = 0
  local world_x, world_y = math.huge, math.huge
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name=="entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        local p = entity.position
        world_x, world_y = math.min(world_x,p.x),math.min(world_y,p.y)
        matched[key(entity.name,p.x,p.y)] = true
        count = count+1
      end
    end
  end
  inventory.destroy()
  storage.report.placedEntities = count
  storage.report.blueprintEntities = #source
  assert(count==#source,("Only %d of %d blueprint entities were built"):format(count,#source))
  local offset = {x=world_x-min_x,y=world_y-min_y}
  for _, entry in ipairs(source) do
    local p = entry.position
    assert(matched[key(entry.name,p.x+offset.x,p.y+offset.y)],"Native blueprint geometry changed at " .. key(entry.name,p.x,p.y))
  end
  return offset,recipes
end

local function find_port(surface, port, offset, entity_type)
  local x, y = port.position.x+offset.x,port.position.y+offset.y
  for _, entity in ipairs(surface.find_entities_filtered{position={x,y},radius=0.1,type=entity_type}) do
    local p = entity.position
    if p.x==x and p.y==y and (port.direction==nil or entity.direction==port.direction) then return entity end
  end
  error(("Missing expected %s port for %s at %s,%s"):format(entity_type,port.item or port.role,x,y))
end

local function extend_belt(surface, force, port, offset)
  local x, y = port.position.x+offset.x,port.position.y+offset.y
  local step = steps[port.direction]
  local prototype
  for _, entity in ipairs(surface.find_entities_filtered{position={x,y},radius=0.51,type={"transport-belt","splitter"}}) do
    local dx, dy = entity.position.x-x,entity.position.y-y
    if entity.direction==port.direction then
      if entity.type=="transport-belt" and dx==0 and dy==0 then
        prototype = entity.name
      elseif entity.type=="splitter" and dx*step[1]+dy*step[2]==0 and math.abs(dx)+math.abs(dy)==0.5 then
        prototype = entity.name:gsub("splitter$","transport-belt")
      end
    end
  end
  assert(prototype,("Missing expected belt port for %s at %s,%s"):format(port.item,x,y))
  local sign = port.role=="input" and -1 or 1
  x, y = x+step[1]*sign,y+step[2]*sign
  local args = {name=prototype,position={x,y},direction=port.direction,force=force}
  assert(surface.can_place_entity(args),("No clear fixture belt tile past %s at %s,%s"):format(port.item,x,y))
  return assert(surface.create_entity(args),"Could not add fixture belt for " .. port.item)
end

local function supply_power(surface, force, pole)
  local network = assert(pole.electric_network_id,"Declared power port has no electric network")
  for y = -4, 4 do
    for x = -4, 4 do
      local args = {name="electric-energy-interface",position={pole.position.x+x,pole.position.y+y},
        force=force,snap_to_tile=true}
      if surface.can_place_entity(args) then
        local source = surface.create_entity(args)
        if source.electric_network_id==network then
          source.power_production = 50000000
          source.output_flow_limit = 50000000
          source.power_usage = 0
          return
        end
        source.destroy()
      end
    end
  end
  error("Could not energize the declared power port")
end

local function flow_snapshot()
  local stats = game.forces.player.get_item_production_statistics(storage.surface)
  local snapshot = {}
  for item in pairs(storage.flowItems) do
    local signal = {name=item,quality="normal"}
    snapshot[item] = {produced=stats.get_input_count(signal),consumed=stats.get_output_count(signal)}
  end
  return snapshot
end

local function stock_snapshot()
  local amount, in_craft = {}, {}
  for _, item in ipairs(config.stockItems) do
    amount[item], in_craft[item] = 0, 0
  end
  local function add(counts)
    for _, stack in ipairs(counts) do
      if amount[stack.name] then amount[stack.name] = amount[stack.name]+stack.count end
    end
  end
  local surface = storage.surface
  local force = game.forces.player
  for _, belt in ipairs(surface.find_entities_filtered{type={"transport-belt","underground-belt","splitter"},force=force}) do
    for index=1,belt.get_max_transport_line_index() do
      add(belt.get_transport_line(index).get_contents())
    end
  end
  for _, inserter in ipairs(surface.find_entities_filtered{type="inserter",force=force}) do
    local held = inserter.held_stack
    if held.valid_for_read and amount[held.name] then amount[held.name] = amount[held.name]+held.count end
  end
  for _, machine in ipairs(surface.find_entities_filtered{type={"furnace","assembling-machine"},force=force}) do
    for _, slot in ipairs({defines.inventory.crafter_input,defines.inventory.crafter_output,defines.inventory.fuel}) do
      local inventory = machine.get_inventory(slot)
      if inventory then add(inventory.get_contents()) end
    end
    if machine.result_quality then
      for _, ingredient in ipairs(machine.get_recipe().ingredients) do
        if ingredient.type=="item" and in_craft[ingredient.name] then
          in_craft[ingredient.name] = in_craft[ingredient.name]+ingredient.amount
        end
      end
    end
  end
  return {stored=amount,inCraft=in_craft}
end

local function setup()
  local report = {
    stage="setup",
    scope="Isolated engine, identical one-tile belt extensions for each declared port, output counted per cell",
    warmupGameMinutes=config.warmupTicks/minute,
    measuredGameMinutes=config.measureTicks/minute
  }
  storage.report = report
  local surface = game.create_surface("Processing cell test")
  surface.generate_with_lab_tiles = true
  storage.surface = surface
  local force = game.forces.player
  local offset, recipes = place_cells(surface,force)
  report.blueprintWorldOffset = offset
  report.inserterCapacityTechnologies = {}
  for level=1,config.inserterCapacityLevel do
    local name = "inserter-capacity-bonus-" .. level
    local technology = assert(force.technologies[name],"Unavailable inserter technology " .. name)
    technology.researched = true
    report.inserterCapacityTechnologies[#report.inserterCapacityTechnologies+1] = name
  end
  report.inserterCapacityBonus = force.inserter_stack_size_bonus
  if config.inserterCapacityLevel==0 then
    assert(report.inserterCapacityBonus==0,"Fixture unexpected inserter capacity bonus")
  end
  for _, kind in ipairs({"container","logistic-container","logistic-robot","roboport","train-stop"}) do
    assert(surface.count_entities_filtered{type=kind,force=force}==0,"Blueprint contains " .. kind)
  end
  storage.cells = {}
  storage.flowItems = {}
  for _, item in ipairs(config.flowItems) do
    assert(prototypes.item[item],"Unknown flow statistics item " .. item)
    storage.flowItems[item] = true
  end
  local powered = {}
  report.poweredNetworks = 0
  for index, spec in ipairs(config.cells) do
    local cell = {id=spec.id,inputs={},perLane={0,0},minuteCounts={},total=0,lastMinuteCount=0}
    if config.exclusiveOutput then cell.unexpectedOutputItems = {} end
    for _, port in ipairs(spec.ports) do
      if port.role=="power" then
        cell.pole = find_port(surface,port,offset,"electric-pole")
      else
        local connector = extend_belt(surface,force,port,offset)
        local endpoint = {belt=connector,item=port.item,rating=port.itemsPerMinute}
        storage.flowItems[port.item] = true
        if port.role=="input" then
          endpoint.rate = port.supplyPerMinute
          endpoint.accepted = 0
          endpoint.measured = 0
          endpoint.measuredLanes = {0,0}
          endpoint.nextLane = 1
          cell.inputs[#cell.inputs+1] = endpoint
        else
          cell.output = endpoint
          if force.recipes[port.item] then recipes[port.item]=true end
        end
      end
    end
    storage.cells[index] = cell
  end

  report.enabledRecipes = {}
  for recipe in pairs(recipes) do
    assert(force.recipes[recipe],"Blueprint uses unknown recipe " .. recipe)
    force.recipes[recipe].enabled = true
    report.enabledRecipes[#report.enabledRecipes+1] = recipe
  end
  table.sort(report.enabledRecipes)
  for _, cell in ipairs(storage.cells) do
    local network = cell.pole.electric_network_id
    assert(network,"Declared power port has no electrical network")
    if not powered[network] then
      supply_power(surface,force,cell.pole)
      report.poweredNetworks = report.poweredNetworks+1
      powered[network] = true
    end
  end
  report.stage = "measure"
  storage.start = game.tick
  storage.flowBefore = flow_snapshot()
  if #config.stockItems>0 and config.warmupTicks==0 then storage.stockBefore = stock_snapshot() end
end

local function feed(endpoint, elapsed, measured)
  local quota = math.floor(elapsed*endpoint.rate/minute+1e-9)
  if endpoint.accepted>=quota then return end
  local start = endpoint.nextLane
  for slot = 0, 1 do
    local lane = (start+slot-1)%2+1
    if endpoint.belt.get_transport_line(lane).insert_at_back{name=endpoint.item,count=1} then
      endpoint.accepted = endpoint.accepted+1
      endpoint.nextLane = lane%2+1
      if measured then
        endpoint.measured = endpoint.measured+1
        endpoint.measuredLanes[lane] = endpoint.measuredLanes[lane]+1
      end
      if endpoint.accepted==quota then return end
    end
  end
end

local function sample(cell, elapsed)
  local time = elapsed-config.warmupTicks
  for _, input in ipairs(cell.inputs) do feed(input,elapsed,time>0) end
  for lane = 1, 2 do
    local line = cell.output.belt.get_transport_line(lane)
    if cell.unexpectedOutputItems then
      for _, stack in ipairs(line.get_contents()) do
        if stack.name~=cell.output.item then
          local removed = line.remove_item{name=stack.name,quality=stack.quality,count=stack.count}
          cell.unexpectedOutputItems[stack.name] = (cell.unexpectedOutputItems[stack.name] or 0)+removed
        end
      end
    end
    local collected = line.remove_item{name=cell.output.item,count=32}
    if time>0 then
      cell.total = cell.total+collected
      cell.perLane[lane] = cell.perLane[lane]+collected
    end
  end
  if time>0 and time%minute==0 then
    cell.minuteCounts[#cell.minuteCounts+1] = cell.total-cell.lastMinuteCount
    cell.lastMinuteCount = cell.total
  end
end

local function summarize()
  local report = storage.report
  local duration = report.measuredGameMinutes
  local passed = true
  report.stage = "complete"
  report.cells = {}
  report.totalsByItem = {}
  for index, cell in ipairs(storage.cells) do
    local rate = cell.total/duration
    local inputs = {}
    for _, endpoint in ipairs(cell.inputs) do
      inputs[#inputs+1] = {item=endpoint.item,ratedPerGameMinute=endpoint.rating,
        offeredPerGameMinute=endpoint.rate,accepted=endpoint.measured,acceptedPerGameMinute=endpoint.measured/duration,
        acceptedPerLane=endpoint.measuredLanes,
        acceptedPerLanePerGameMinute={endpoint.measuredLanes[1]/duration,endpoint.measuredLanes[2]/duration},
        belt=endpoint.belt.name}
    end
    report.cells[index] = {id=cell.id,item=cell.output.item,targetPerGameMinute=cell.output.rating,
      measuredItems=cell.total,perGameMinute=rate,perLane=cell.perLane,
      perLanePerGameMinute={cell.perLane[1]/duration,cell.perLane[2]/duration},minuteCounts=cell.minuteCounts,
      belt=cell.output.belt.name,inputs=inputs,unexpectedOutputItems=cell.unexpectedOutputItems}
    local aggregate = report.totalsByItem[cell.output.item] or {measuredItems=0,perGameMinute=0}
    aggregate.measuredItems = aggregate.measuredItems+cell.total
    aggregate.perGameMinute = aggregate.perGameMinute+rate
    report.totalsByItem[cell.output.item] = aggregate
    if rate<cell.output.rating then passed=false end
    if cell.unexpectedOutputItems and next(cell.unexpectedOutputItems) then passed=false end
  end
  report.nativeItemStatistics = {}
  for item, latest in pairs(flow_snapshot()) do
    local before = storage.flowBefore[item]
    local produced,consumed = latest.produced-before.produced,latest.consumed-before.consumed
    report.nativeItemStatistics[item] = {produced=produced,consumed=consumed,
      producedPerGameMinute=produced/duration,consumedPerGameMinute=consumed/duration}
  end
  if storage.stockBefore then report.nativeStock = {before=storage.stockBefore,after=stock_snapshot()} end
  finish(passed)
end

script.on_init(function()
  local ok, message = pcall(setup)
  if not ok then finish(false,tostring(message)) end
end)

script.on_event(defines.events.on_tick,function(event)
  if not storage.start then return end
  local elapsed = event.tick-storage.start
  if elapsed<1 then return end
  if elapsed==config.warmupTicks then storage.flowBefore=flow_snapshot() end
  for _, cell in ipairs(storage.cells) do sample(cell,elapsed) end
  if #config.stockItems>0 and elapsed==config.warmupTicks then storage.stockBefore = stock_snapshot() end
  if elapsed>=config.warmupTicks+config.measureTicks then summarize() end
end)
