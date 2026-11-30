local fixture=helpers.json_to_table(require("fixture"))
local headings={[0]={0,-1},[4]={1,0},[8]={0,1},[12]={-1,0}}
local report={nativePaths=0, missingPaths={}, driven={}, signals=0, poles=0}
local surface, force, stops, active, nextRun, complete

local function finish(pass,error_message)
  if complete then return end
  complete=true
  report.pass, report.error=pass,error_message
  report.engineVersion=script.active_mods.base
  helpers.write_file("terrain-rail.json",helpers.table_to_json(report),false)
  script.finish_test(pass)
end

local function spawn(point)
  local created={}
  local heading=headings[point.direction]
  for i=0,4 do
    local p={x=point.position.x-heading[1]*7*i,y=point.position.y-heading[2]*7*i}
    created[#created+1]=assert(surface.create_entity{name=i==0 and "locomotive" or "cargo-wagon",
      position=p,direction=point.direction,force=force})
  end
  assert(#created[1].train.carriages==5,"Failed to make a 1+4 test train")
  return created[1].train,created
end

local function clear_rolling_stock(stock)
  for i=#stock,1,-1 do stock[i].destroy() end
end

local function setup()
  surface=game.create_surface("terrain-rail-proof")
  force=game.forces.player
  surface.generate_with_lab_tiles=true
  local world, chunks={},{}
  for _,row in ipairs(fixture.entities) do
    local key=math.floor(row.position.x/32)..","..math.floor(row.position.y/32)
    if not chunks[key] then
      surface.request_to_generate_chunks(row.position,1)
      chunks[key]=true
    end
  end
  surface.force_generate_chunk_requests()
  for _,row in ipairs(fixture.entities) do
    local name=row.name
    local args={name=name,position=row.position,direction=row.direction or 0,force=force}
    assert(surface.can_place_entity(args),name.." cannot be placed at "..helpers.table_to_json(row.position))
    local entity=assert(surface.create_entity(args),"Unable to place "..name.." at "..helpers.table_to_json(row.position))
    assert(entity.position.x==row.position.x and entity.position.y==row.position.y,
      "Native entity position differs from plan at "..helpers.table_to_json(row.position))
    if name=="train-stop" then
      entity.backer_name="test-stop-"..row.entity_number
      entity.trains_limit=row.manual_trains_limit or 1
    end
    world[row.entity_number]=entity
  end
  report.entities=#fixture.entities
  for _,wire in ipairs(fixture.wires) do
    local a=assert(world[wire[1]].get_wire_connector(wire[2],true))
    local b=assert(world[wire[3]].get_wire_connector(wire[4],true))
    assert(a.is_connected_to(b) or a.connect_to(b,true),"Native wire does not reach")
  end
  local network, median=nil,{}
  for _,point in ipairs(fixture.power or {}) do median[point.x..","..point.y]=true end
  for _,entry in ipairs(fixture.entities) do
    local entity=world[entry.entity_number]
    if entry.name=="rail-signal" or entry.name=="rail-chain-signal" then
      assert(#entity.get_connected_rails()>0,"Unattached signal at "..helpers.table_to_json(entity.position))
      report.signals=report.signals+1
    end
    if entry.name=="big-electric-pole" and (not fixture.power or median[entry.position.x..","..entry.position.y]) then
      local current=assert(entity.electric_network_id,"Median pole has no network")
      network=network or current
      assert(network==current,"Median pole is not on the same continuous native electric network")
      report.poles=report.poles+1
    end
  end
  report.powerNetworks=1
  report.shortSignalApproaches={}
  for _,approach in ipairs(fixture.shortSignalApproaches or {}) do
    local signal=assert(surface.find_entity("rail-chain-signal",approach.signal),"Missing short-section entry chain")
    local next_signal=assert(surface.find_entity("rail-chain-signal",approach.next),"Missing short-section exit chain")
    local connected=false
    for _,child in ipairs(signal.get_child_signals()) do
      if child==next_signal then connected=true end
    end
    assert(connected,"Short-section chain does not reserve through "..helpers.table_to_json(approach.next))
    report.shortSignalApproaches[#report.shortSignalApproaches+1]=approach
  end
  stops={}
  local goals={}
  for _,spec in ipairs(fixture.stations) do
    local stop=assert(surface.find_entity("train-stop",spec.station.position),"Missing station "..spec.label)
    assert(stop.connected_rail,"Unattached station "..spec.label)
    stops[#stops+1]={stop=stop,spec=spec}
    goals[#goals+1]=stop
  end
  report.stations=#stops
  report.expectedPaths=#stops*(#stops-1)
  for _,row in ipairs(stops) do
    local train, stock=spawn(row.spec.railCenter)
    local paths=game.train_manager.request_train_path{type="all-goals-accessible",train=train,goals=goals}
    for index,ok in ipairs(paths.accessible) do
      if goals[index]~=row.stop then
        if ok then report.nativePaths=report.nativePaths+1
        else report.missingPaths[#report.missingPaths+1]={from=row.spec.label,to=stops[index].spec.label} end
      end
    end
    clear_rolling_stock(stock)
  end
  assert(report.nativePaths==report.expectedPaths,"Train manager could not reach every planned station pair")
  nextRun=1
end

local function drive(tick)
  if not active then
    if #stops<2 or nextRun>2 then return finish(true) end
    local from=stops[nextRun==1 and 1 or #stops]
    local goal=stops[nextRun==1 and #stops or 1]
    local train, stock=spawn(from.spec.railCenter)
    assert(stock[1].get_fuel_inventory().insert{name="coal",count=100}==100)
    local schedule=train.get_schedule()
    schedule.set_records({{station=goal.stop.backer_name,wait_conditions={{type="time",ticks=100000}}}})
    train.manual_mode=false
    active={train=train,stock=stock,from=from,goal=goal,tick=tick}
    return
  end
  if active.train.station==active.goal.stop then
    report.driven[#report.driven+1]={from=active.from.spec.label,to=active.goal.spec.label,ticks=tick-active.tick}
    clear_rolling_stock(active.stock)
    active=nil
    nextRun=nextRun+1
  else
    assert(tick-active.tick<60000,"An automatic 1+4 test train did not reach its station")
  end
end

script.on_init(function()
  local ok,message=pcall(setup)
  if not ok then finish(false,tostring(message)) end
end)
script.on_nth_tick(5,function(event)
  if complete then return end
  local ok,message=pcall(drive,event.tick)
  if not ok then finish(false,tostring(message)) end
end)
