local fixture=helpers.json_to_table(require("rail_start_fixture"))
local headings={[0]={0,-1},[4]={1,0},[8]={0,1},[12]={-1,0}}
local cases, started, finished

local function finish(pass, error_message, results)
  finished=true
  helpers.write_file("source-load.json",helpers.table_to_json{
    pass=pass,error=error_message,engineVersion=script.active_mods.base,
    elapsedTicks=fixture.ticks,sources=results,
  },false)
  script.finish_test(pass)
end

local function locate(surface,name,position)
  return assert(surface.find_entity(name,position),name.." missing at "..helpers.table_to_json(position))
end

local function on_expected_resource(entity,material)
  if entity.name=="offshore-pump" then return true end
  local position=entity.position
  local size=entity.name=="pumpjack" and 0.6 or 2.49
  return entity.surface.count_entities_filtered{
    name=material,type="resource",area={{position.x-size,position.y-size},{position.x+size,position.y+size}},
  }>0
end

local function give_power(surface,force,pole)
  for y=-5,5 do
    for x=-5,5 do
      local p={x=pole.position.x+x,y=pole.position.y+y}
      local args={name="electric-energy-interface",position=p,force=force,snap_to_tile=true}
      if surface.can_place_entity(args) then
        local supply=assert(surface.create_entity(args))
        if supply.electric_network_id==pole.electric_network_id then
          supply.power_production,supply.output_flow_limit=15000000,15000000
          return
        end
        supply.destroy()
      end
    end
  end
  error("No test power supply connected to "..helpers.table_to_json(pole.position))
end

local function park_test_train(surface,force,dock)
  local station=locate(surface,"train-stop",dock.station.position)
  assert(station.connected_rail,"Station lacks a physical platform rail")
  local stock={}
  local center=dock.railCenter
  local heading=headings[center.direction]
  for index=0,4 do
    local name=index==0 and "locomotive" or (dock.fluid and "fluid-wagon" or "cargo-wagon")
    local distance=16+index*7
    local p={x=center.position.x-heading[1]*distance,y=center.position.y-heading[2]*distance}
    stock[index+1]=assert(surface.create_entity{name=name,position=p,direction=center.direction,force=force},
      "Could not place "..name.." at "..helpers.table_to_json(p))
  end
  local train=stock[1].train
  assert(#train.carriages==5,"Expected a single one-plus-four test consist")
  assert(stock[1].get_fuel_inventory().insert{name="coal",count=50}==50)
  train.schedule={current=1,records={{station=station.backer_name,wait_conditions={{type="time",ticks=720000}}}}}
  train.manual_mode=false
  return train,stock,station
end

local function setup()
  local surface=assert(game.surfaces.nauvis)
  local force=game.forces.player
  local result,powered={},{}
  for _,source in ipairs(fixture.sources) do
    local record={source=source,producers={}}
    for _,p in ipairs(source.poles) do
      local pole=locate(surface,p.name,p.position)
      local id=assert(pole.electric_network_id)
      if not powered[id] then give_power(surface,force,pole); powered[id]=true end
    end
    for _,d in ipairs(source.drills or {}) do
      record.producers[#record.producers+1]=locate(surface,"electric-mining-drill",d.position)
    end
    for _,p in ipairs(source.wells or {}) do
      record.producers[#record.producers+1]=locate(surface,"pumpjack",p)
    end
    if source.shore then
      record.producers[#record.producers+1]=locate(surface,"offshore-pump",source.shore)
    end
    for _,entity in ipairs(record.producers) do
      assert(on_expected_resource(entity,source.material),"No natural mining target at "..helpers.table_to_json(entity.position))
    end
    if not source.station.fluid then
      for index,position in ipairs(source.station.buffers) do
        local wagon=math.floor((index-1)/6)+1
        if wagon%2==0 then locate(surface,"steel-chest",position).get_inventory(defines.inventory.chest).set_bar(3) end
      end
    end
    record.train,record.stock,record.station=park_test_train(surface,force,source.station)
    if source.acidStation then
      record.acid,record.acidStock,record.acidStation=park_test_train(surface,force,source.acidStation)
      for index=2,#record.acidStock do
        assert(record.acidStock[index].insert_fluid{name="sulfuric-acid",amount=10000}==10000)
      end
    end
    result[#result+1]=record
  end
  return result
end

local function collect()
  local all={}
  for _,record in ipairs(cases) do
    local source=record.source
    assert(record.train.station==record.station,"Test train did not reach "..record.station.backer_name)
    local total,by_wagon=0,{}
    for index=2,#record.stock do
      local wagon=record.stock[index]
      local quantity=source.station.fluid and wagon.get_fluid_count(source.material)
        or wagon.get_inventory(defines.inventory.cargo_wagon).get_item_count(source.material)
      total=total+quantity
      by_wagon[#by_wagon+1]=quantity
    end
    local powered,remaining=0,0
    for _,entity in ipairs(record.producers) do
      if entity.name=="offshore-pump" or (entity.is_connected_to_electric_network() and entity.energy>0) then powered=powered+1 end
      if entity.name~="offshore-pump" then
        assert(not entity.mining_target or entity.mining_target.name==source.material,
          "Wrong mining target at "..helpers.table_to_json(entity.position))
      end
      if on_expected_resource(entity,source.material) then remaining=remaining+1 end
    end
    local acid_unloaded
    if record.acid then
      assert(record.acid.station==record.acidStation,"Acid test train did not reach the uranium inlet")
      acid_unloaded=40000
      for index=2,#record.acidStock do acid_unloaded=acid_unloaded-record.acidStock[index].get_fluid_count("sulfuric-acid") end
      assert(acid_unloaded>0,"No sulfuric acid reached the mining input buffers")
    end
    assert(powered==#record.producers and powered>0,"Source mining machines lack power")
    assert(total>0,"No natural "..source.material.." reached train cargo")
    all[#all+1]={id=source.id,material=source.material,sourceCount=powered,remainingTargets=remaining,
      loaded=total,perWagon=by_wagon,acidUnloaded=acid_unloaded}
  end
  return all
end

require("event_handler").add_lib{events={[defines.events.on_tick]=function(event)
  if finished then return end
  if not started then
    local ok,result=pcall(setup)
    if not ok then finish(false,tostring(result)); return end
    cases,started=result,event.tick
  elseif event.tick>=started+fixture.ticks then
    local ok,result=pcall(collect)
    if ok then finish(true,nil,result) else finish(false,tostring(result)) end
  end
end}}
