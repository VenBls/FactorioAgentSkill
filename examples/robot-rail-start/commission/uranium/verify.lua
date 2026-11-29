local config=helpers.json_to_table(require("fixture"))
local spec=config.spec
local cells={}
local surface,force,offsetX,offsetY
local names={u235="uranium-235",u238="uranium-238",ore="uranium-ore",iron="iron-plate",
  fuel="uranium-fuel-cell",spent="depleted-uranium-fuel-cell"}
local inventory_types=defines.inventory
local status_names={}
for name,index in pairs(defines.entity_status) do status_names[index]=name end

local function exact(name,p)
  local where={x=p.x+offsetX,y=p.y+offsetY}
  return assert(surface.find_entity(name,where),name .. " missing at " .. helpers.table_to_json(where))
end

local function materialize()
  local inventory=game.create_inventory(1)
  local blueprint=inventory[1]
  assert(blueprint.import_stack(config.exchange)==0,"Native blueprint import failed")
  local expected=blueprint.get_blueprint_entities()
  local ghosts=blueprint.build_blueprint{surface=surface,force=force,position={0,0},skip_fog_of_war=false}
  local built,rawX,rawY,placedX,placedY=0,math.huge,math.huge,math.huge,math.huge
  for _,row in ipairs(expected) do rawX=math.min(rawX,row.position.x); rawY=math.min(rawY,row.position.y) end
  for _,ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name=="entity-ghost" then
      local _,entity=ghost.silent_revive{raise_revive=false}
      if entity then
        built=built+1
        placedX=math.min(placedX,entity.position.x)
        placedY=math.min(placedY,entity.position.y)
      end
    end
  end
  inventory.destroy()
  assert(built==spec.entities and built==#expected,("Placed %d / %d entities"):format(built,spec.entities))
  offsetX,offsetY=placedX-rawX,placedY-rawY
  return built
end

local function power_port(pole)
  for dx=-3,3 do
    for dy=-3,3 do
      local args={name="electric-energy-interface",position={pole.position.x+dx,pole.position.y+dy},force=force,snap_to_tile=true}
      if surface.can_place_entity(args) then
        local interface=surface.create_entity(args)
        if interface.electric_network_id and interface.electric_network_id==pole.electric_network_id then
          interface.power_production=10000000
          interface.output_flow_limit=10000000
          interface.energy=10000000
          return
        end
        interface.destroy()
      end
    end
  end
  error("Native power interface could not connect to blueprint power port")
end

local function port_lines(port)
  local belt=exact("fast-transport-belt",port.position)
  return {belt.get_transport_line(1),belt.get_transport_line(2)}
end

local function shifted(cell,x,y) return {x=cell.position.x+x+0.5,y=cell.position.y+y+0.5} end

local function prepare_cell(row)
  local cell={inputs={},outputs={},raw={},returnBelt={},returnArms={},oreAccepted=0,ironAccepted=0,spentAccepted=0,rods=0}
  for _,port in ipairs(row.ports) do
    if port.role=="power" then cell.power=exact("medium-electric-pole",port.position)
    elseif port.role=="input" then cell.inputs[port.item]=port_lines(port)
    else cell.outputs[port.item]=port_lines(port) end
  end
  cell.seed=exact("steel-chest",row.anchors.seed)
  assert(cell.seed.get_inventory(inventory_types.chest).is_empty(),"Seed chest must start empty")
  cell.cycle=exact("centrifuge",row.anchors.cycle)
  cell.recovery=exact("centrifuge",row.anchors.recovery)
  cell.assembler=exact("assembling-machine-2",row.anchors.assembler)
  cell.reserve=exact("steel-chest",row.anchors.reserve)
  for _,p in ipairs(row.anchors.processors) do cell.raw[#cell.raw+1]=exact("centrifuge",p) end
  for _,p in ipairs{{17,19},{17,20},{17,21},{16,19}} do
    local belt=exact("fast-transport-belt",shifted(row,p[1],p[2]))
    for lane=1,2 do cell.returnBelt[#cell.returnBelt+1]=belt.get_transport_line(lane) end
  end
  for _,p in ipairs{{14,20},{16,21},{15,19}} do cell.returnArms[#cell.returnArms+1]=exact("fast-inserter",shifted(row,p[1],p[2])) end
  return cell
end

local function offer(lines,name,event_tick,period)
  local index=math.floor(event_tick/period)%2+1
  if lines[index].insert_at_back{name=name,count=1} then return 1 end
  if lines[3-index].insert_at_back{name=name,count=1} then return 1 end
  return 0
end

local function read_catalyst(cell)
  local total=cell.seed.get_inventory(inventory_types.chest).get_item_count(names.u235)
  total=total+cell.cycle.get_inventory(inventory_types.crafter_input).get_item_count(names.u235)
    +cell.cycle.get_inventory(inventory_types.crafter_output).get_item_count(names.u235)
  if cell.cycle.crafting_progress>0 then total=total+40 end
  for _,line in ipairs(cell.returnBelt) do total=total+line.get_item_count(names.u235) end
  for _,arm in ipairs(cell.returnArms) do
    if arm.held_stack.valid_for_read and arm.held_stack.name==names.u235 then total=total+arm.held_stack.count end
  end
  return total
end

local function raw_crafts(cell)
  local crafts,active=0,0
  for _,machine in ipairs(cell.raw) do
    crafts=crafts+machine.products_finished
    if machine.products_finished>0 then active=active+1 end
  end
  return crafts,active
end

local function advance(cell,elapsed)
  if cell.done then return end
  if not cell.coldEnd and elapsed%6==0 then cell.oreAccepted=cell.oreAccepted+offer(cell.inputs[names.ore],names.ore,elapsed,6) end
  if elapsed%60==0 then cell.ironAccepted=cell.ironAccepted+offer(cell.inputs[names.iron],names.iron,elapsed,60) end
  if cell.coldEnd and cell.spentAccepted<5 and elapsed%60==0 then
    cell.spentAccepted=cell.spentAccepted+offer(cell.inputs[names.spent],names.spent,elapsed,60)
  end
  if elapsed%15==0 and (not cell.blockStart or cell.blockEnd) then
    local found=0
    for _,line in ipairs(cell.outputs[names.fuel]) do
      found=found+line.remove_item{name=names.fuel,count=32}
    end
    if found>0 and not cell.firstRod then cell.firstRod=elapsed end
    cell.rods=cell.rods+found
  end
  if elapsed%60~=0 then return end
  if cell.cycle.crafting_progress>0 and not cell.firstKovarex then
    cell.firstKovarex=elapsed
    cell.coldOre=cell.oreAccepted
  end
  local catalyst=read_catalyst(cell)
  if cell.firstKovarex then
    cell.minimumCatalyst=math.min(cell.minimumCatalyst or catalyst,catalyst)
  end
  if not cell.coldEnd and cell.cycle.products_finished>=3 and cell.rods>=20 then
    cell.coldEnd=elapsed
  elseif cell.coldEnd and not cell.stableStart and elapsed-cell.coldEnd>=2*3600 then
    cell.stableStart=elapsed
    cell.stableRaw=raw_crafts(cell)
    cell.stableRodStart=cell.rods
  elseif cell.stableStart and not cell.blockStart and elapsed-cell.stableStart>=10*3600 then
    cell.stableRawCrafts=raw_crafts(cell)-cell.stableRaw
    cell.stableRods=cell.rods-cell.stableRodStart
    cell.blockStart=elapsed
  elseif cell.blockStart and not cell.blockEnd and elapsed-cell.blockStart>=12*3600 then
    cell.blockEnd=elapsed
    cell.beforeResume=cell.rods
    cell.catalystAtResume=catalyst
    cell.finishedAtResume=cell.assembler.products_finished
  elseif cell.blockEnd and elapsed-cell.blockEnd>=5*3600 then
    cell.resumedRods=cell.rods-cell.beforeResume
    cell.resumedCrafts=cell.assembler.products_finished-cell.finishedAtResume
    cell.done=true
  end
end

local function cell_result(cell)
  local crafts,active=raw_crafts(cell)
  local finished=cell.cycle.products_finished
  local recovered=cell.recovery.products_finished
  local pass=cell.done and cell.firstRod>=cell.firstKovarex and active==12 and (cell.minimumCatalyst or 0)>=40 and
    cell.stableRawCrafts==0 and cell.stableRods>=60 and recovered>=1 and cell.resumedRods>=30 and cell.resumedCrafts>0
  return {pass=not not pass,oreFed=cell.oreAccepted,oreConsumed=crafts*10,rawActiveCentrifuges=active,
    firstKovarexMinute=cell.firstKovarex and cell.firstKovarex/3600,coldStartOreFed=cell.coldOre,
    firstRodMinute=cell.firstRod and cell.firstRod/3600,kovarexCrafts=finished,minCatalystAfterStart=cell.minimumCatalyst,
    productRods=cell.rods,totalProductCrafts=cell.assembler.products_finished,steadyMinutes=10,stableRods=cell.stableRods,
    stableRodsPerMinute=cell.stableRods and cell.stableRods/10,rawCraftsDuringSteady=cell.stableRawCrafts,
    reclaimedU238=recovered*3,spentRodsFed=cell.spentAccepted,outputBlockedMinutes=12,
    catalystAtResume=cell.catalystAtResume,resumedRods=cell.resumedRods,resumedCrafts=cell.resumedCrafts,
    status={cycle=status_names[cell.cycle.status],assembler=status_names[cell.assembler.status],
      seed=cell.seed.get_inventory(inventory_types.chest).get_contents(),reserve=cell.reserve.get_inventory(inventory_types.chest).get_contents(),
      cycleInput=cell.cycle.get_inventory(inventory_types.crafter_input).get_contents(),
      assemblerInput=cell.assembler.get_inventory(inventory_types.crafter_input).get_contents()}}
end

local placed,powered_networks
local function finish(error_text)
  local reports,pass={},not error_text
  if not error_text then
    for i,cell in ipairs(cells) do
      reports[i]=cell_result(cell)
      if not reports[i].pass then pass=false end
    end
  end
  helpers.write_file("uranium-native.json",helpers.table_to_json{pass=pass,error=error_text,engineVersion=script.active_mods.base,
    blueprintSha256=spec.blueprintSha256,placedEntities=placed,powerNetworks=powered_networks,cells=reports,
    isotopeStockInjected=0,excessU238OutletDrained=false},false)
  script.finish_test(pass)
end

script.on_init(function()
  local ok,err=pcall(function()
    force=game.forces.player
    for _,recipe in ipairs{"uranium-processing","kovarex-enrichment-process","uranium-fuel-cell","nuclear-fuel-reprocessing"} do
      force.recipes[recipe].enabled=true
    end
    surface=game.create_surface("U01-native-lab")
    surface.generate_with_lab_tiles=true
    surface.request_to_generate_chunks({0,0},3)
    surface.force_generate_chunk_requests()
    placed=materialize()
    for _,row in ipairs(spec.cells) do cells[#cells+1]=prepare_cell(row) end
    power_port(exact("medium-electric-pole",spec.cells[1].connectors.west.position))
    local used={}
    for _,pole in ipairs(surface.find_entities_filtered{name="medium-electric-pole",force=force}) do used[pole.electric_network_id]=true end
    powered_networks=0
    for _ in pairs(used) do powered_networks=powered_networks+1 end
    assert(powered_networks==1,"The full blueprint must share one native electrical network")
  end)
  if not ok then finish(tostring(err)) end
end)

script.on_event(defines.events.on_tick,function(event)
  if not placed then return end
  local ok,error_text=pcall(function()
    local done=true
    for _,cell in ipairs(cells) do advance(cell,event.tick); if not cell.done then done=false end end
    if done or event.tick>=config.ticks then finish() end
  end)
  if not ok then finish(tostring(error_text)) end
end)
