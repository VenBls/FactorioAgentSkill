local fixture = require("fixture")
local config = helpers.json_to_table(fixture.config)
local minute = 3600
local steps = {[0]={0,-1},[4]={1,0},[8]={0,1},[12]={-1,0}}
local status_names = {}
for name, value in pairs(defines.entity_status) do status_names[value] = name end

local function finish(passed, message)
  local report = storage.report or {}
  report.pass, report.error = passed,message
  report.engineVersion, report.activeMods = script.active_mods.base,script.active_mods
  helpers.write_file("mall-native.json",helpers.table_to_json(report),false)
  script.finish_test(passed)
end

local function place(surface, force)
  local temp = game.create_inventory(1)
  local blueprint = temp[1]
  assert(blueprint.import_stack(fixture.blueprint)==0,"Could not import mall blueprint")
  local entries = assert(blueprint.get_blueprint_entities(),"Blueprint has no entities")
  local min_x,min_y,radius = math.huge,math.huge,2
  local recipes = {}
  for _, entry in ipairs(entries) do
    local p = entry.position
    min_x,min_y = math.min(min_x,p.x),math.min(min_y,p.y)
    radius = math.max(radius,math.ceil(math.max(math.abs(p.x),math.abs(p.y))/32)+2)
    if entry.recipe then recipes[entry.recipe]=true end
  end
  assert(radius<=20,"Blueprint exceeds mall test bounds")
  surface.request_to_generate_chunks({0,0},radius)
  surface.force_generate_chunk_requests()
  local ghosts = blueprint.build_blueprint{
    surface=surface,force=force,position={0,0},build_mode=defines.build_mode.normal,skip_fog_of_war=false
  }
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name=="tile-ghost" then ghost.silent_revive{raise_revive=false} end
  end
  local count,actual_x,actual_y = 0,math.huge,math.huge
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name=="entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        count = count+1
        actual_x,actual_y = math.min(actual_x,entity.position.x),math.min(actual_y,entity.position.y)
      end
    end
  end
  temp.destroy()
  assert(count==#entries,("Only %d of %d blueprint entities were built"):format(count,#entries))
  return {x=actual_x-min_x,y=actual_y-min_y},count,recipes
end

local function lookup(surface, spec, offset, filters)
  local x,y = spec.position.x+offset.x,spec.position.y+offset.y
  filters.position,filters.radius = {x,y},0.1
  for _, entity in ipairs(surface.find_entities_filtered(filters)) do
    if entity.position.x==x and entity.position.y==y then return entity end
  end
  error(("Expected %s at %s,%s"):format(filters.name or filters.type,x,y))
end

local function attach_input(surface, force, spec, offset)
  local belt = lookup(surface,spec,offset,{type="transport-belt"})
  assert(belt.direction==spec.direction,"Input direction mismatch for " .. spec.item)
  local step = steps[belt.direction]
  local args = {name=belt.name,position={belt.position.x-step[1],belt.position.y-step[2]},
    direction=belt.direction,force=force}
  assert(surface.can_place_entity(args),"Cannot place the external belt for " .. spec.item)
  local fixture_belt = assert(surface.create_entity(args),"Could not attach the input for " .. spec.item)
  return {item=spec.item,rate=spec.itemsPerMinute,belt=fixture_belt,accepted=0,nextLane=1}
end

local function connect_power(surface, force, pole)
  local network = assert(pole.electric_network_id,"Power port is disconnected")
  for y=-4,4 do
    for x=-4,4 do
      local args = {name="electric-energy-interface",position={pole.position.x+x,pole.position.y+y},
        force=force,snap_to_tile=true}
      if surface.can_place_entity(args) then
        local source = surface.create_entity(args)
        if source.electric_network_id==network then
          source.power_production,source.output_flow_limit,source.power_usage = 50000000,50000000,0
          return
        end
        source.destroy()
      end
    end
  end
  error("Unable to power the declared port")
end

local function read_controls(surface, offset)
  local controls = {}
  for _, spec in ipairs(config.controls) do
    local entity = lookup(surface,spec,offset,{name="constant-combinator"})
    local section = assert(entity.get_control_behavior().get_section(1),"Missing constant settings section")
    for index, filter in pairs(section.filters) do
      if filter.value and filter.value.name then
        controls[filter.value.name] = {section=section,index=index,stacks=filter.min,stackSize=spec.stackSize}
      end
    end
    for _, item in ipairs(spec.items) do
      local control = controls[item]
      assert(control and control.section==section and control.stacks>0,"Missing positive stack count for " .. item)
      assert(prototypes.item[item].stack_size==control.stackSize,"Stack size mismatch for " .. item)
    end
  end
  return controls
end

local function setup_case(name, force, blocked)
  local surface = game.create_surface(name)
  surface.generate_with_lab_tiles = true
  local offset,placed,recipes = place(surface,force)
  local controls = read_controls(surface,offset)
  local case = {surface=surface,placedEntities=placed,blueprintWorldOffset=offset,
    inputs={},outputs={},manualInputs={},blocked=blocked,controls=controls}
  local delivery_chests = {}
  for _, spec in ipairs(config.ports) do
    if spec.role=="power" then
      connect_power(surface,force,lookup(surface,spec,offset,{type="electric-pole"}))
    else
      case.inputs[#case.inputs+1] = attach_input(surface,force,spec,offset)
    end
  end
  for _, spec in ipairs(config.outputs) do
    local chest = lookup(surface,spec,offset,{name="steel-chest"})
    delivery_chests[chest.unit_number] = spec.item
    local inventory = chest.get_inventory(defines.inventory.chest)
    if spec.item==blocked then
      assert(inventory.supports_bar(),"Blocked test chest has no inventory slot bar")
      inventory.set_bar(1)
      assert(inventory.get_bar()==1,"Could not prevent insertions into the blocked chest")
    end
    local control = controls[spec.item]
    case.outputs[spec.item] = {inventory=inventory,manual=spec.manual,cap=control.stacks*control.stackSize,
      max=0,unexpected={}}
    if force.recipes[spec.item] then recipes[spec.item]=true end
  end
  for _, spec in ipairs(config.manualInputs) do
    local chest = lookup(surface,spec,offset,{type="container"})
    case.manualInputs[#case.manualInputs+1] = {item=spec.item,feeds=spec.feeds,perCraft=spec.perCraft,
      inventory=chest.get_inventory(defines.inventory.chest)}
  end
  for _, arm in ipairs(surface.find_entities_filtered{type="inserter",force=force}) do
    local pickup = arm.pickup_target
    local item = pickup and delivery_chests[pickup.unit_number]
    assert(not item,"Blueprint draws intermediate materials from the delivery chest for " .. (item or ""))
  end
  return case,recipes
end

local function setup()
  storage.report = {stage="setup",durationGameMinutes=config.durationTicks/minute,
    inputPolicy="Five declared material belts supplied. Optional wood is hand-fed only after the automatic outputs arrive. No intermediate or synthetic product inserted.",
    blockedPolicy="One steel chest is barred from startup. After another delivery reaches its quota and every unblocked automatic output has arrived, the test removes a partial stack from that delivery once and checks its refill."}
  local force = game.forces.player
  storage.baseline,storage.recipes = setup_case("Mall baseline",force)
  storage.blocked = setup_case("Mall blocked output",force,config.blockedItem)
  local unlocked = {}
  for recipe in pairs(storage.recipes) do
    assert(force.recipes[recipe],"No recipe named " .. recipe)
    force.recipes[recipe].enabled = true
    unlocked[#unlocked+1] = recipe
  end
  table.sort(unlocked)
  storage.report.enabledRecipes = unlocked
  storage.report.inserterCapacityBonus = force.inserter_stack_size_bonus
  storage.report.quota = {item=config.quotaItem,phase="initial fill"}
  storage.report.blockedRestock = {item=config.restockItem,phase="initial fill"}
  if #config.manualInputs>0 then storage.report.manual = {} end
  storage.start = game.tick
  storage.report.stage = "running"
end

local function supply(input, elapsed)
  local limit = input.rate and math.floor(elapsed*input.rate/minute) or math.huge
  if input.accepted>=limit then return end
  local start = input.nextLane
  for slot=0,1 do
    local lane = (start+slot-1)%2+1
    if input.belt.get_transport_line(lane).insert_at_back{name=input.item,count=1} then
      input.accepted = input.accepted+1
      input.nextLane = lane%2+1
      if input.accepted>=limit then return end
    end
  end
end

local function record_case(case, elapsed)
  local all_ready = true
  for _, input in ipairs(case.inputs) do supply(input,elapsed) end
  for item, output in pairs(case.outputs) do
    local history_tick = elapsed%60==0
    local count
    if not output.firstTick or history_tick or item==config.quotaItem or item==config.restockItem then
      count = output.inventory.get_item_count(item)
      if count>0 and not output.firstTick then output.firstTick=elapsed end
      output.max = math.max(count,output.max)
      if count>output.cap then output.overshoot=math.max(output.overshoot or 0,count-output.cap) end
    end
    if not output.firstTick and item~=case.blocked and not output.manual then all_ready=false end
    if history_tick then
      for _, stack in pairs(output.inventory.get_contents()) do
        if stack.name~=item then output.unexpected[stack.name]=math.max(output.unexpected[stack.name] or 0,stack.count) end
      end
    end
  end
  return all_ready
end

local function check_blocked_restock(all_ready, elapsed)
  local check = storage.report.blockedRestock
  local output = storage.blocked.outputs[check.item]
  local count = output.inventory.get_item_count(check.item)
  if check.phase=="initial fill" and all_ready and count==output.cap then
    check.initialCap,check.initialCapTick = count,elapsed
    check.phase = "hold original cap"
  elseif check.phase=="hold original cap" and elapsed-check.initialCapTick>=600 then
    local withdrawal = math.max(1,math.floor(output.cap/4))
    check.withdrawn = output.inventory.remove{name=check.item,count=withdrawal}
    assert(check.withdrawn==withdrawal,"Could not remove the settled demand sample")
    check.withdrawnAtTick = elapsed
    check.phase = "refill"
  elseif check.phase=="refill" and count==output.cap then
    check.refilled,check.refilledAtTick = count,elapsed
    check.secondsToRefill = (elapsed-check.withdrawnAtTick)/60
    check.phase = "complete"
  end
end

local function set_stacks(control, item, count)
  local filters = control.section.filters
  filters[control.index].min = count
  control.section.filters = filters
  local updated = control.section.get_slot(control.index)
  assert(updated.value.name==item and updated.min==count,"Native constant combinator did not accept the changed quota")
end

local function check_quota(all_ready, elapsed)
  local check = storage.report.quota
  local output = storage.baseline.outputs[check.item]
  local control = storage.baseline.controls[check.item]
  local amount = output.inventory.get_item_count(check.item)
  if check.phase=="initial fill" and all_ready and amount==output.cap then
    check.firstCap,check.defaultStacks,check.firstCapTick = amount,control.stacks,elapsed
    check.phase = "hold original cap"
  elseif check.phase=="hold original cap" and elapsed-check.firstCapTick>=600 then
    check.removedAtOriginalCap = output.inventory.remove{name=check.item,count=math.max(1,math.floor(control.stackSize/4))}
    check.removedAtTick = elapsed
    check.phase = "refill original cap"
  elseif check.phase=="refill original cap" and amount==output.cap then
    check.refilledOriginalCapTick = elapsed
    check.raisedStacks = control.stacks+1
    set_stacks(control,check.item,check.raisedStacks)
    output.cap = check.raisedStacks*control.stackSize
    check.raisedAtTick = elapsed
    check.phase = "fill raised cap"
  elseif check.phase=="fill raised cap" and amount==output.cap then
    check.raisedCap,check.raisedCapTick = amount,elapsed
    check.phase = "hold raised cap"
  elseif check.phase=="hold raised cap" and elapsed-check.raisedCapTick>=600 then
    set_stacks(control,check.item,control.stacks)
    check.loweredAtTick = elapsed
    check.phase = "hold after lowering quota"
  elseif check.phase=="hold after lowering quota" and elapsed-check.loweredAtTick>=600 then
    check.retainedAfterLowering = amount
    assert(amount==check.raisedCap,"Inventory changed after lowering the quota below stored stock")
    check.removedAfterLowering = output.inventory.remove{name=check.item,count=amount-check.firstCap+1}
    output.cap = check.firstCap
    check.phase = "refill lowered cap"
  elseif check.phase=="refill lowered cap" and amount==output.cap then
    check.finalCap,check.finalCapTick = amount,elapsed
    check.phase = "hold final cap"
  elseif check.phase=="hold final cap" and elapsed-check.finalCapTick>=600 then
    check.phase = "complete"
  end
end

local function exercise_manual(all_ready, elapsed)
  local report = storage.report.manual
  if not report then return end
  for _, input in ipairs(storage.baseline.manualInputs) do
    local output = storage.baseline.outputs[input.feeds]
    local item = report[input.feeds]
    if not item and all_ready then
      assert(not output.firstTick,"Manual product appeared before its wood was supplied: " .. input.feeds)
      assert(input.inventory.is_empty(),"Manual input did not begin empty: " .. input.feeds)
      local supplied = input.inventory.insert{name=input.item,count=input.perCraft}
      assert(supplied==input.perCraft,"Could not deliver one craft of wood")
      report[input.feeds] = {ingredient=input.item,supplied=supplied,suppliedTick=elapsed,
        outputWasEmpty=true}
    elseif item and output.firstTick and not item.receivedTick then
      item.receivedTick = output.firstTick
      item.secondsAfterManualSupply = (output.firstTick-item.suppliedTick)/60
    end
  end
end

local function machines(case)
  local rows = {}
  local incoming = {}
  for _, arm in ipairs(case.surface.find_entities_filtered{type="inserter",force="player"}) do
    local target,source = arm.drop_target,arm.pickup_target
    if target and (target.type=="assembling-machine" or target.type=="furnace") then
      local id = target.unit_number
      local records = incoming[id] or {}
      local held = arm.held_stack
      records[#records+1] = {status=status_names[arm.status],source=source and source.name,pickup=arm.pickup_position,
        held=held.valid_for_read and {item=held.name,count=held.count} or nil}
      incoming[id] = records
    end
  end
  for _, machine in ipairs(case.surface.find_entities_filtered{type={"assembling-machine","furnace"},force="player"}) do
    local recipe = machine.get_recipe()
    local input = machine.get_inventory(defines.inventory.crafter_input)
    local output = machine.get_output_inventory()
    rows[#rows+1] = {recipe=recipe and recipe.name,position=machine.position,status=status_names[machine.status],
      crafts=machine.products_finished,input=input and input.get_contents(),output=output and output.get_contents(),
      inputArms=incoming[machine.unit_number]}
  end
  return rows
end

local function loop_stock(case)
  if not config.reader then return end
  local reader = lookup(case.surface,{position=config.reader},case.blueprintWorldOffset,{type="transport-belt"})
  local network = reader.get_circuit_network(defines.wire_connector_id.circuit_red)
  local stock = {}
  if network then
    for _, row in ipairs(network.signals or {}) do stock[row.signal.name]=row.count end
  end
  local pending,visited,rows = {reader},{},{}
  for position=1,case.placedEntities do
    local belt = pending[position]
    if not belt then break end
    local p = belt.position
    local key = p.x .. "," .. p.y
    if not visited[key] then
      visited[key] = true
      if belt.type=="transport-belt" and (belt.direction==4 or belt.direction==12) then
        local y = p.y-case.blueprintWorldOffset.y
        local row = rows[y] or {y=y,lanes={{},{}}}
        rows[y] = row
        for lane=1,2 do
          for _, item in ipairs(belt.get_transport_line(lane).get_contents()) do
            local items = row.lanes[lane]
            items[item.name] = (items[item.name] or 0)+item.count
          end
        end
      end
      for _, outgoing in ipairs(belt.belt_neighbours.outputs) do pending[#pending+1] = outgoing end
      if belt.type=="underground-belt" and belt.belt_to_ground_type=="input" then
        local under = belt.underground_belt_neighbour
        if under then pending[#pending+1] = under end
      end
    end
  end
  local by_row = {}
  for _, row in pairs(rows) do by_row[#by_row+1] = row end
  table.sort(by_row,function(a,b) return a.y<b.y end)
  return stock,by_row
end

local function summarize_case(case)
  local result = {placedEntities=case.placedEntities,blueprintWorldOffset=case.blueprintWorldOffset,
    outputs={},inputs={},missing={},foreignItems={},quotaOvershoots={},blockedItem=case.blocked}
  local sum, earliest, latest = 0,math.huge,0
  for _, spec in ipairs(config.outputs) do
    local item, output = spec.item,case.outputs[spec.item]
    local current = output.inventory.get_item_count(item)
    local blocked = item==case.blocked
    if not blocked and not (case.blocked and output.manual) and not output.firstTick then result.missing[#result.missing+1]=item end
    if next(output.unexpected) then result.foreignItems[item]=output.unexpected end
    if output.overshoot then result.quotaOvershoots[item]=output.overshoot end
    if output.firstTick and not output.manual then
      sum = sum+1
      earliest,latest = math.min(earliest,output.firstTick),math.max(latest,output.firstTick)
    end
    result.outputs[#result.outputs+1] = {item=item,firstTick=output.firstTick,
      firstGameSeconds=output.firstTick and output.firstTick/60,stored=current,maxStored=output.max,
      blocked=blocked,manual=output.manual or false}
  end
  for _, input in ipairs(case.inputs) do
    result.inputs[#result.inputs+1] = {item=input.item,offeredPerGameMinute=input.rate,accepted=input.accepted}
  end
  result.firstOutputSummary = {itemsReceived=sum,earliestGameSeconds=sum>0 and earliest/60 or nil,
    latestGameSeconds=sum>0 and latest/60 or nil}
  local blocked_empty = not case.blocked or case.outputs[case.blocked].max==0
  if case.blocked then
    for _, spec in ipairs(config.manualInputs) do
      if case.outputs[spec.feeds].max~=0 then blocked_empty=false end
    end
  end
  result.pass = #result.missing==0 and not next(result.foreignItems) and not next(result.quotaOvershoots) and blocked_empty
  if not result.pass then
    local found_machines,machine_data = pcall(machines,case)
    local found_stock,stock_data,row_data = pcall(loop_stock,case)
    if found_machines then result.machines=machine_data
    else result.machineDiagnosticError=tostring(machine_data) end
    if found_stock then result.circulatingStock,result.loopRows=stock_data,row_data
    else result.loopDiagnosticError=tostring(stock_data) end
  end
  return result
end

local function tick(event)
  local elapsed = event.tick-storage.start
  if elapsed<1 then return end
  local all_ready = record_case(storage.baseline,elapsed)
  local unblocked_ready = record_case(storage.blocked,elapsed)
  check_quota(all_ready,elapsed)
  check_blocked_restock(unblocked_ready,elapsed)
  exercise_manual(all_ready,elapsed)
  if elapsed>=config.durationTicks then
    local report = storage.report
    report.baseline = summarize_case(storage.baseline)
    report.blocked = summarize_case(storage.blocked)
    report.quota.pass = report.quota.phase=="complete"
    report.blockedRestock.pass = report.blockedRestock.phase=="complete"
    local manual_passed = true
    for _, spec in ipairs(config.manualInputs) do
      local input = report.manual[spec.feeds]
      local output = storage.baseline.outputs[spec.feeds]
      if not input or not input.receivedTick or output.max~=1 then manual_passed=false end
    end
    if report.manual then report.manualPassed=manual_passed end
    report.stage = "complete"
    finish(report.baseline.pass and report.blocked.pass and report.quota.pass and report.blockedRestock.pass and manual_passed)
  end
end

script.on_init(function()
  local ok, message = pcall(setup)
  if not ok then finish(false,tostring(message)) end
end)

script.on_event(defines.events.on_tick,function(event)
  if not storage.start then return end
  local ok, message = pcall(tick,event)
  if not ok then finish(false,tostring(message)) end
end)
