local spec = helpers.json_to_table(require("rail_start_fixture"))
local ticks_per_minute = 3600
local machine_types = {"assembling-machine","furnace"}
local belt_types = {"transport-belt","underground-belt","splitter","loader","loader-1x1"}
local pipe_types = {"pipe","pipe-to-ground","pump","offshore-pump","storage-tank"}
local statuses = {}
for name, value in pairs(defines.entity_status) do statuses[value] = name end
local state

local function add(map, key, value)
  map[key] = (map[key] or 0) + value
end

local function merge_inventory(totals, inventory)
  if not inventory then return end
  for _, row in pairs(inventory.get_contents()) do add(totals, row.name, row.count) end
end

local function recipe_fluid_count(recipe)
  if not recipe then return 0 end
  local count = 0
  for _, entries in ipairs({recipe.ingredients,recipe.products}) do
    for _, entry in ipairs(entries) do if entry.type == "fluid" then count = count + 1 end end
  end
  return count
end

local function fluid_boxes(entity, count)
  local boxes = {}
  for index = 1, count or #entity.prototype.fluidbox_prototypes do
    local local_fluid = entity.get_fluid(index)
    local has_segment = entity.has_fluid_segment(index)
    local segment = has_segment and entity.get_fluid_segment_fluid(index) or nil
    local filter = entity.get_fluid_filter(index)
    local links = {}
    for _, link in ipairs(entity.get_fluid_box_pipe_connections(index)) do
      links[#links+1] = {position=link.position,targetPosition=link.target_position,
        target=link.target and link.target.name, direction=link.flow_direction}
    end
    boxes[index] = {
      index=index, fluid=local_fluid and local_fluid.name, amount=local_fluid and local_fluid.amount or 0,
      filter=filter and filter.name, capacity=entity.get_fluid_capacity(index),
      segmentFluid=segment and segment.name, segmentAmount=segment and segment.amount or 0,
      segmentCapacity=has_segment and entity.get_fluid_segment_capacity(index) or 0,
      connections=#entity.get_fluid_box_neighbours(index), pipeConnections=links,
    }
  end
  return boxes
end

local function stock_at(row)
  local count, capacity = 0, 0
  for _, entity in ipairs(row.buffers) do
    if row.config.fluid then
      count = count + entity.get_fluid_count(row.config.fluid)
      capacity = capacity + entity.get_fluid_capacity(1)
    else
      local inventory = entity.get_inventory(defines.inventory.chest)
      count = count + inventory.get_item_count(row.config.item)
      capacity = capacity + (inventory.get_bar()-1) * prototypes.item[row.config.item].stack_size
    end
  end
  return { district=row.config.district, mode=row.config.mode, material=row.config.item or row.config.fluid,
    stock=count, capacity=capacity, containers=#row.buffers }
end

local function setup(event)
  local surface = assert(game.surfaces.nauvis)
  local machines, ports, stops, pumps = {}, {}, {}, {}
  local pump_index = {}
  local function track_pump(entity, district, stop, fluid)
    local row = pump_index[entity.unit_number]
    if not row then
      row = {entity=entity,district=district,volume=0}
      pump_index[entity.unit_number] = row
      pumps[#pumps+1] = row
    end
    if stop then row.station,row.fluid = stop,fluid end
  end
  for _, district in ipairs(spec.districts) do
    local pad = district.pad
    local area = {{pad.left,pad.top},{pad.right,pad.bottom}}
    for _, e in ipairs(surface.find_entities_filtered{area=area,force="player",type=machine_types}) do
      machines[#machines+1] = {entity=e,district=district.id,last=e.products_finished}
    end
    for _, e in ipairs(surface.find_entities_filtered{area=area,force="player",type={"pump","offshore-pump"}}) do
      track_pump(e,district.id)
    end
  end
  for _, config in ipairs(spec.ports) do
    local types = config.medium == "belt" and belt_types or pipe_types
    local e = surface.find_entities_filtered{position=config.position,radius=0.45,force="player",type=types,limit=1}[1]
    ports[#ports+1] = {config=config,entity=e,transitions={},previous={}}
  end
  for _, config in ipairs(spec.stops) do
    local buffers = {}
    for _, p in ipairs(config.buffers) do
      local entity = assert(surface.find_entity(config.fluid and "storage-tank" or "steel-chest",p))
      buffers[#buffers+1] = entity
      if config.fluid then
        for _, link in ipairs(entity.get_fluid_box_pipe_connections(1)) do
          if link.target and link.target.type == "pump" then track_pump(link.target,config.district,config.label,config.fluid) end
        end
      end
    end
    stops[#stops+1] = {config=config,buffers=buffers}
  end
  return {initialTick=event.tick,samples={},machines=machines,ports=ports,stops=stops,pumps=pumps,surface=surface,point=1,
    status={},production={}}
end

local function track_machines()
  for _, row in ipairs(state.machines) do
    local e = row.entity
    local recipe = e.get_recipe()
    if recipe then row.recipe = recipe end
    local key = row.district .. "/" .. (row.recipe and row.recipe.name or ("idle-" .. e.name))
    row.key = key
    local status = state.status[key] or {}
    add(status,statuses[e.status] or tostring(e.status),1)
    state.status[key] = status
    local progress = e.products_finished
    add(state.production,key,progress-row.last)
    row.last = progress
  end
end

local function track_traffic(first)
  for _, row in ipairs(state.ports) do
    local e = row.entity
    if e and row.config.medium == "belt" then
      local now = {}
      for lane = 1, 2 do
        local line = e.get_transport_line(lane)
        for _, entry in pairs(line.get_detailed_contents()) do
          local p = line.get_line_item_position(entry.position)
          if not now[entry.unique_id] and math.floor(p.x) == math.floor(e.position.x)
              and math.floor(p.y) == math.floor(e.position.y) then
            now[entry.unique_id] = true
            if not first and not row.previous[entry.unique_id] then add(row.transitions,entry.stack.name,entry.stack.count) end
          end
        end
      end
      row.previous = now
    end
  end
  for _, row in ipairs(state.pumps) do row.volume = row.volume + row.entity.pumped_last_tick end
end

local function stock_scan(district)
  local scope = district.scope
  local bounds = {{scope.left,scope.top},{scope.right,scope.bottom}}
  local targets, report, seen = {}, {}, {}
  for _, item in ipairs(spec.inspectStock) do
    targets[item] = true
    report[item] = {totals={},locations={}}
  end
  local function log(item, count, kind, entity, point)
    if count <= 0 then return end
    local list = report[item]
    add(list.totals,kind,count)
    list.locations[#list.locations+1] = {position=point or entity.position, entity=entity.name,
      direction=entity.direction,kind=kind,count=count}
  end
  for _, belt in ipairs(state.surface.find_entities_filtered{area=bounds,force="player",type=belt_types}) do
    for i=1,belt.get_max_transport_line_index() do
      local line = belt.get_transport_line(i)
      for _, entry in pairs(line.get_detailed_contents()) do
        if targets[entry.stack.name] and not seen[entry.unique_id] then
          seen[entry.unique_id] = true
          log(entry.stack.name,entry.stack.count,"belt",belt,line.get_line_item_position(entry.position))
        end
      end
    end
  end
  for _, inserter in ipairs(state.surface.find_entities_filtered{area=bounds,force="player",type="inserter"}) do
    local stack = inserter.held_stack
    if stack.valid_for_read and targets[stack.name] then log(stack.name,stack.count,"inserter",inserter) end
  end
  for _, chest in ipairs(state.surface.find_entities_filtered{area=bounds,force="player",type={"container","logistic-container","linked-container"}}) do
    local inv = chest.get_inventory(defines.inventory.chest)
    for _, item in ipairs(spec.inspectStock) do log(item,inv.get_item_count(item),"chest",chest) end
  end
  for _, row in ipairs(state.machines) do
    if row.district == district.id then
      local inv = row.entity.get_inventory(defines.inventory.crafter_input)
      local out = row.entity.get_output_inventory()
      local fuel = row.entity.get_fuel_inventory()
      for _, item in ipairs(spec.inspectStock) do
        if inv then log(item,inv.get_item_count(item),"machineInput",row.entity) end
        if out then log(item,out.get_item_count(item),"machineOutput",row.entity) end
        if fuel then log(item,fuel.get_item_count(item),"fuel",row.entity) end
      end
    end
  end
  for _, entity in ipairs(state.surface.find_entities_filtered{area=bounds,type="item-entity"}) do
    local stack = entity.stack
    if stack.valid_for_read and targets[stack.name] then log(stack.name,stack.count,"ground",entity) end
  end
  return report
end

local function sample(elapsed)
  local groups, ports, stops, pumps = {}, {}, {}, {}
  local window = (elapsed-(state.lastSample or elapsed))/ticks_per_minute
  for _, row in ipairs(state.machines) do
    local e = row.entity
    local group = groups[row.key] or {district=row.district,recipe=row.recipe and row.recipe.name,
      machine=e.name,count=0,buffersIn={},buffersOut={},fuel={},examples={},missingItems={}}
    groups[row.key] = group
    group.count = group.count + 1
    local inputs = e.get_inventory(defines.inventory.crafter_input)
    merge_inventory(group.buffersIn,inputs)
    merge_inventory(group.buffersOut,e.get_output_inventory())
    merge_inventory(group.fuel,e.get_fuel_inventory())
    local status = statuses[e.status] or tostring(e.status)
    if status == "item_ingredient_shortage" and inputs and row.recipe then
      for _, ingredient in ipairs(row.recipe.ingredients) do
        if ingredient.type == "item" and inputs.get_item_count(ingredient.name) < ingredient.amount then
          add(group.missingItems,ingredient.name,1)
        end
      end
    end
    if not group.examples[status] then
      local fluid_count = recipe_fluid_count(row.recipe)
      local stock = {}
      merge_inventory(stock,inputs)
      group.examples[status] = {position=e.position, recipesFinished=e.products_finished, inputs=stock,
        fluids=fluid_count > 0 and fluid_boxes(e,fluid_count) or nil}
    end
    if row.recipe and not group.ingredients then
      group.ingredients= row.recipe.ingredients
      group.products= row.recipe.products
    end
  end
  for key, group in pairs(groups) do
    group.stateSamples = state.status[key]
    group.recipesFinished = state.production[key]
    if window > 0 then group.recipesPerMinute = (group.recipesFinished or 0)/window end
  end
  for _, row in ipairs(state.ports) do
    local config, e = row.config,row.entity
    local record = {district=config.district,module=config.module,role=config.role,material=config.item or config.fluid,
      position=config.position,medium=config.medium,entity=e and e.name}
    if e then
      if config.medium == "belt" then
        record.stock = {}
        for lane=1,2 do
          for _, entry in pairs(e.get_transport_line(lane).get_contents()) do add(record.stock,entry.name,entry.count) end
        end
        if spec.trackTraffic and window > 0 then
          record.beltUnitsEntered = row.transitions
          record.beltUnitsPerMinute = (row.transitions[config.item] or 0)/window
        end
      else
        record.fluids = fluid_boxes(e)
      end
    end
    ports[config.key] = record
    row.transitions = {}
  end
  for _, row in ipairs(state.stops) do stops[row.config.label] = stock_at(row) end
  for _, row in ipairs(state.pumps) do
    pumps[#pumps+1] = {district=row.district,station=row.station,fluid=row.fluid,position=row.entity.position,fluids=fluid_boxes(row.entity),
      volume=spec.trackTraffic and row.volume or nil, unitsPerMinute=spec.trackTraffic and window > 0 and row.volume/window or nil}
    if row.station and spec.trackTraffic then
      local station = stops[row.station]
      station.pumpUnits = (station.pumpUnits or 0) + row.volume
    end
    row.volume = 0
  end
  for _, station in pairs(stops) do
    if station.pumpUnits and window > 0 then station.pumpUnitsPerMinute = station.pumpUnits/window end
  end
  local stock
  if #spec.inspectStock > 0 then
    stock = {}
    for _, district in ipairs(spec.districts) do stock[district.id] = stock_scan(district) end
  end
  state.samples[#state.samples+1] = {elapsedTick=elapsed,minute=elapsed/ticks_per_minute,windowMinutes=window,
    factories=groups,ports=ports,stations=stops,pumps=pumps,itemStock=stock}
  state.lastSample,state.status,state.production = elapsed,{},{}
end

local function tick(event)
  if not state then state = setup(event) end
  local elapsed = event.tick-state.initialTick
  local target = spec.minutes[state.point]*ticks_per_minute
  if spec.trackTraffic then track_traffic(elapsed == 0) end
  if elapsed%120 == 0 or elapsed == target then track_machines() end
  if elapsed ~= target then return end
  sample(elapsed)
  state.point = state.point + 1
  if state.point <= #spec.minutes then return end
  helpers.write_file("factory-sample.json", helpers.table_to_json{
    engineVersion=script.active_mods.base,initialTick=state.initialTick,mapBlueprintSha256=spec.mapBlueprintSha256,
    trafficTracked=spec.trackTraffic,samples=state.samples
  },false)
  script.finish_test(true)
end

require("event_handler").add_lib{events={[defines.events.on_tick]=tick}}
