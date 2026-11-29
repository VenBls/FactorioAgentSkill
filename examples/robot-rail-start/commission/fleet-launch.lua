local fleet={}
local state_names={}
for name,index in pairs(defines.train_state) do state_names[index]=name end

local priority={
  ["煤炭"]=1,["水"]=1,["铁矿"]=1,["铜矿"]=1,["石矿"]=1,["原油"]=1,
  ["铁板"]=2,["铜板"]=2,["石砖"]=2,["石油气"]=2,["重油"]=2,["轻油"]=2,
  ["钢材"]=3,["绿板"]=3,["塑料"]=3,["硫磺"]=3,["润滑油"]=3,
  ["红板"]=4,["硫酸"]=4,["蓝板"]=5,
}

function fleet.find(surface,force)
  local trains,seen={},{}
  for _,loco in ipairs(surface.find_entities_filtered{name="locomotive",force=force or "player"}) do
    local train=loco.train
    if train and not seen[train.id] then
      seen[train.id]=true
      trains[#trains+1]=train
    end
  end
  return trains
end

function fleet.records(train)
  local records={}
  for _,record in ipairs(train.get_schedule().get_records() or {}) do
    if not record.temporary and not record.created_by_interrupt then records[#records+1]=record end
  end
  return records
end

local function launch_priority(train)
  local records=fleet.records(train)
  local source=records[1] and records[1].station or ""
  local destination=records[2] and records[2].station or ""
  if destination=="加油场|煤炭|输入" then return 0 end
  local material=source:match("^([^|]+)")
  return (priority[material] or 6)+(destination:match("^超市|") and 10 or 0)
end

function fleet.ordered(surface,force)
  local trains=fleet.find(surface,force)
  local rank={}
  for _,train in ipairs(trains) do rank[train.id]=launch_priority(train) end
  table.sort(trains,function(a,b) return rank[a.id]<rank[b.id] or rank[a.id]==rank[b.id] and a.id<b.id end)
  return trains
end

function fleet.locomotive(train)
  return train.locomotives.front_movers[1] or train.locomotives.back_movers[1]
end

function fleet.coal(train)
  return fleet.locomotive(train).get_fuel_inventory().get_item_count("coal")
end

function fleet.cargo(train)
  local count=train.get_item_count()
  for _,wagon in ipairs(train.fluid_wagons) do count=count+wagon.get_fluid_count() end
  return count
end

function fleet.wagon_cargo(train)
  local amounts={}
  for _,wagon in ipairs(train.cargo_wagons) do
    amounts[#amounts+1]=wagon.get_inventory(defines.inventory.cargo_wagon).get_item_count()
  end
  for _,wagon in ipairs(train.fluid_wagons) do amounts[#amounts+1]=wagon.get_fluid_count() end
  return amounts
end

function fleet.start(train)
  local records=fleet.records(train)
  local group=train.get_schedule().group
  assert(group and #records>=2,"Native route group or scheduled stops are missing for train " .. train.id)
  assert(#train.carriages==5 and #train.locomotives.front_movers+#train.locomotives.back_movers==1 and
    #train.cargo_wagons+#train.fluid_wagons==4,"Expected native 1+4 composition for train " .. train.id)
  if train.manual_mode then train.manual_mode=false end
  assert(not train.manual_mode,"Train did not engage automatic mode " .. train.id)
end

function fleet.snapshot(surface,force)
  local trains,states={},{}
  local automatic=0
  for _,train in ipairs(fleet.ordered(surface,force)) do
    local label=state_names[train.state] or tostring(train.state)
    states[label]=(states[label] or 0)+1
    if not train.manual_mode then automatic=automatic+1 end
    local station,goal=train.station,train.path_end_stop
    local records=fleet.records(train)
    trains[#trains+1]={id=train.id,group=train.get_schedule().group,position=fleet.locomotive(train).position,
      state=label,manual=train.manual_mode,speed=train.speed,carriages=#train.carriages,
      cargo=fleet.cargo(train),cargoByWagon=fleet.wagon_cargo(train),coal=fleet.coal(train),
      station=station and station.backer_name,target=goal and goal.backer_name,
      source=records[1] and records[1].station,destination=records[2] and records[2].station}
  end
  return {count=#trains,automatic=automatic,manual=#trains-automatic,states=states,trains=trains}
end

return fleet
