local spec = helpers.json_to_table(require("rail_start_fixture"))
local finished
local function preserve(items, recovered)
  for _, item in pairs(items) do
    local key = item.name .. "/" .. (item.quality or "normal")
    local row = recovered[key] or {name=item.name,quality=item.quality or "normal",count=0}
    row.count = row.count + item.count
    recovered[key] = row
  end
end

local inventory_types = {
  ["container"]={defines.inventory.chest}, ["logistic-container"]={defines.inventory.chest},
  ["assembling-machine"]={defines.inventory.crafter_input,defines.inventory.crafter_output,defines.inventory.crafter_modules},
  ["roboport"]={defines.inventory.roboport_robot,defines.inventory.roboport_material},
}
local belts = {["transport-belt"]=true,["underground-belt"]=true,splitter=true}

local function empty_belt(entity, recovered)
  for index=1,entity.get_max_transport_line_index() do
    local line = entity.get_transport_line(index)
    preserve(line.get_contents(),recovered)
    line.clear()
  end
end

local function stock(entity, recovered)
  if belts[entity.type] then empty_belt(entity,recovered) end
  if entity.type == "inserter" and entity.held_stack.valid_for_read then
    local held = entity.held_stack
    preserve({{name=held.name,quality=held.quality.name,count=held.count}},recovered)
  end
  for _, index in ipairs(inventory_types[entity.type] or {}) do
    local inv = entity.get_inventory(index)
    if inv then preserve(inv.get_contents(),recovered) end
  end
end

local function refresh_trains(surface, force)
  local routes = {}
  for _, route in ipairs(spec.demand.trains) do routes[route.destination] = route end
  local trains, renamed, batches = fleet.find(surface,force), 0, 0
  assert(#trains == #spec.demand.trains, "Freight roster differs")
  if spec.layoutOnly then return {trains=#trains,layoutOnly=true,renamed=0,batchConditionsChanged=0} end
  for _, train in ipairs(trains) do
    local schedule, originals = train.get_schedule(), fleet.records(train)
    local route = assert(routes[originals[2].station])
    assert(#originals==2 and originals[1].station==route.source and #train.carriages==route.wagonCount+1)
    local cargo, coal = fleet.cargo(train), fleet.coal(train)
    if schedule.group ~= route.group then
      schedule.group = route.group
      renamed = renamed + 1
    end
    local expected = dispatch.records(route)[1].wait_conditions
    for index, record in ipairs(schedule.get_records()) do
      if not record.temporary and not record.created_by_interrupt and record.station == route.source then
        assert(#record.wait_conditions == #expected)
        for i, condition in ipairs(expected) do
          local old = record.wait_conditions[i]
          if condition.condition and old.condition.constant ~= condition.condition.constant then
            schedule.change_wait_condition({schedule_index=index},i,condition)
            batches = batches + 1
          end
        end
      end
    end
    assert(fleet.cargo(train)==cargo and fleet.coal(train)==coal and not train.manual_mode)
  end
  return {trains=#trains,renamed=renamed,batchConditionsChanged=batches}
end

local function upgrade(event)
  local surface, force = game.surfaces.nauvis,game.forces.player
  local removals, recovered, placed = {}, {}, {}
  for _, row in ipairs(spec.remove) do removals[#removals+1] = construction.find_exact(surface,row) end
  local pad = spec.bulkPad
  for _, entity in ipairs(surface.find_entities_filtered{area={{pad.left,pad.top},{pad.right,pad.bottom}},
      type={"transport-belt","underground-belt","splitter"},force=force}) do
    empty_belt(entity,recovered)
  end
  for _, wire in ipairs(spec.cutWires) do
    local a = construction.find_exact(surface,wire.from).get_wire_connector(wire.fromConnector,true)
    local b = construction.find_exact(surface,wire.to).get_wire_connector(wire.toConnector,true)
    if a.is_connected_to(b) then a.disconnect_from(b) end
  end
  for _, entity in ipairs(removals) do
    stock(entity,recovered)
    assert(entity.destroy())
  end
  local built = construction.place_blueprint(surface,force,spec.asset)
  for _, row in ipairs(spec.add) do
    local entity = construction.find_exact(surface,row)
    if entity.type == "electric-pole" then
      local connector = entity.get_wire_connector(defines.wire_connector_id.pole_copper,false)
      if connector then connector.disconnect_all() end
    end
  end
  for _, wire in ipairs(spec.connectWires) do
    construction.connect_one(construction.find_exact(surface,wire.from),construction.find_exact(surface,wire.to),wire)
  end
  local lab = game.surfaces[construction.calibration_name]
  if lab then assert(game.delete_surface(lab)) end
  local chests, names = {}, {}
  for key in pairs(recovered) do names[#names+1] = key end
  table.sort(names)
  for _, key in ipairs(names) do
    local row = recovered[key]
    local inv = placed[#placed]
    local remaining = row.count
    while remaining > 0 do
      if not inv then
        local position = assert(surface.find_non_colliding_position("steel-chest",spec.recovery,24,1))
        local chest = assert(surface.create_entity{name="steel-chest",position=position,force=force})
        chests[#chests+1] = chest.position
        inv = chest.get_inventory(defines.inventory.chest)
        placed[#placed+1] = inv
      end
      remaining = remaining - inv.insert{name=row.name,quality=row.quality,count=remaining}
      if remaining > 0 then inv = nil end
    end
  end
  if #chests > 0 then force.add_chart_tag(surface,{position=chests[1],text="超市改造 · 回收箱"}) end
  local traffic = refresh_trains(surface,force)
  return {pass=true,tick=event.tick,removed=#removals,placed=built.placed,recovered=recovered,recoveryChests=chests,traffic=traffic}
end

require("event_handler").add_lib{events={[defines.events.on_tick]=function(event)
  if finished then return end
  finished = true
  if script.test_arg == "inspect" then
    local ok, problem = pcall(function()
      for _, row in ipairs(spec.remove) do construction.find_exact(game.surfaces.nauvis,row) end
    end)
    helpers.write_file("mall-upgrade-inspect.json",helpers.table_to_json{pass=ok,tick=event.tick,error=not ok and tostring(problem) or nil},false)
    script.finish_test(ok)
    return
  end
  local ok, result = pcall(upgrade,event)
  helpers.write_file("mall-upgrade.json",helpers.table_to_json(ok and result or {pass=false,error=tostring(result)}),false)
end}}
