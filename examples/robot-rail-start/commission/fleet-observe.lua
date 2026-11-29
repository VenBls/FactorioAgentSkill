local spec=helpers.json_to_table(require("rail_start_fixture"))
local surface,ordered,started,released,next_release
local report,by_train={},{}
local states={}
for name,index in pairs(defines.train_state) do states[index]=name end

local function write_report(pass,error_message)
  report.pass=pass
  if error_message then report.error=tostring(error_message) end
  helpers.write_file("fleet-observation.json",helpers.table_to_json(report),false)
end

local function power_watts()
  local watts=0
  for _,engine in ipairs(surface.find_entities_filtered{name="steam-engine",force="player"}) do
    watts=watts+60*engine.energy_generated_last_tick
  end
  return watts
end

local function count_arrival(train,row,station,elapsed)
  local records=fleet.records(train)
  local name=station.backer_name
  local role=name==records[1].station and "source" or name==records[2].station and "destination" or
    name=="煤炭|加油" and "refuel" or name=="候车|等待" and "waiting" or "other"
  local data={station=name,id=station.unit_number,position=station.position,role=role,tick=elapsed,
    arrivalCargo=fleet.cargo(train),arrivalCoal=fleet.coal(train)}
  row.dock=data
  row.arrivals[role]=(row.arrivals[role] or 0)+1
  row.events[#row.events+1]=data
end

local function sample_train(train,elapsed)
  local row=by_train[train.id]
  local state=states[train.state] or tostring(train.state)
  local station=train.station
  if row.dock then
    if not station or row.dock.id~=station.unit_number then
      local data=row.dock
      local cargo,coal=fleet.cargo(train),fleet.coal(train)
      data.departureTick=elapsed
      data.departureCargo=cargo
      data.departureCoal=coal
      if data.role=="source" then row.loaded=row.loaded+math.max(0,cargo-data.arrivalCargo) end
      if data.role=="destination" then row.unloaded=row.unloaded+math.max(0,data.arrivalCargo-cargo) end
      if data.role=="refuel" then row.addedCoal=row.addedCoal+math.max(0,coal-data.arrivalCoal) end
      row.dock=nil
    end
  end
  if station and not row.dock and state=="wait_station" then count_arrival(train,row,station,elapsed) end
  if row.state~=state then
    row.state=state
    row.stateSince=elapsed
    row.stateChanges[state]=(row.stateChanges[state] or 0)+1
  end
  local p=fleet.locomotive(train).position
  if row.position.x~=p.x or row.position.y~=p.y then
    row.moving=true
    row.lastMotionTick=elapsed
    row.position=p
  end
  if state=="wait_signal" then row.maximumSignalWaitTicks=math.max(row.maximumSignalWaitTicks,elapsed-row.stateSince) end
end

local function summary(elapsed)
  local snapshot=fleet.snapshot(surface)
  local totals={moving=0,loadingTrains=0,deliveringTrains=0,arrivals={},signalBlocked={}}
  for _,train in ipairs(snapshot.trains) do
    local row=by_train[train.id]
    if row.moving then totals.moving=totals.moving+1 end
    if row.loaded>0 then totals.loadingTrains=totals.loadingTrains+1 end
    if row.unloaded>0 then totals.deliveringTrains=totals.deliveringTrains+1 end
    for role,n in pairs(row.arrivals) do totals.arrivals[role]=(totals.arrivals[role] or 0)+n end
    if train.state=="wait_signal" then
      totals.signalBlocked[#totals.signalBlocked+1]={id=train.id,group=train.group,position=train.position,
        sinceTick=row.stateSince,elapsedTicks=elapsed-row.stateSince,target=train.target}
    end
  end
  snapshot.elapsedTicks=elapsed
  snapshot.watts=power_watts()
  if spec.docks then snapshot.steamCoal=loading.steam_coal(surface,spec.docks) end
  snapshot.totals=totals
  return snapshot
end

local function run(event)
  if not started then
    started=event.tick
    surface=game.surfaces.nauvis
    ordered=fleet.ordered(surface)
    released,next_release=0,0
    report={version=script.active_mods.base,sourceSha256=spec.sha256,mode=spec.mode,initialTick=event.tick,
      initial=fleet.snapshot(surface),initialWatts=power_watts(),releases={},samples={}}
    assert(#ordered==spec.expectedTrains,"Unexpected installed native train count")
    if spec.mode=="inspect" then write_report(true); script.finish_test(true); return end
    if spec.asIs then
      assert(report.initial.automatic==#ordered,"The submitted save must already have all trains in automatic mode")
      released=#ordered
    end
    if spec.docks then report.loadingPreparation=loading.prepare(surface,spec.docks,{loadingStacks=2,steamReserve=spec.reserveCoal}) end
    if spec.checkRefuel then
      local train=assert(ordered[2],"No additional train for refueling exercise")
      local fuel=fleet.locomotive(train).get_fuel_inventory()
      local coal=fuel.get_item_count("coal")
      assert(coal>=50,"Refueling exercise needs a train with at least 50 coal")
      assert(fuel.remove{name="coal",count=coal-49}==coal-49,"Could not set refueling exercise to 49 coal")
      report.refuelExercise={trainId=train.id,startingCoal=49,originalCoal=coal}
    end
    for _,train in ipairs(ordered) do
      by_train[train.id]={id=train.id,group=train.get_schedule().group,position=fleet.locomotive(train).position,
        arrivals={},events={},stateChanges={},loaded=0,unloaded=0,addedCoal=0,lastMotionTick=0,maximumSignalWaitTicks=0}
    end
  end
  local elapsed=event.tick-started
  if elapsed>=next_release and released<#ordered then
    local cutoff=math.min(#ordered,released+spec.batch)
    for i=released+1,cutoff do
      local train=ordered[i]
      local manual=train.manual_mode
      fleet.start(train)
      report.releases[#report.releases+1]={id=train.id,tick=elapsed,wasManual=manual}
    end
    released=cutoff
    next_release=elapsed+spec.spacing
  end
  if elapsed%15==0 or elapsed==spec.ticks then
    for _,train in ipairs(ordered) do sample_train(train,elapsed) end
  end
  if elapsed%3600==0 then
    local sample=summary(elapsed)
    sample.trains=nil
    report.samples[#report.samples+1]=sample
    helpers.write_file("fleet-progress.json",helpers.table_to_json(report.samples),false)
  end
  if elapsed<spec.ticks then return end
  report.final=summary(elapsed)
  report.activity={}
  for _,train in ipairs(ordered) do report.activity[#report.activity+1]=by_train[train.id] end
  local pass=report.final.automatic==#ordered and report.final.totals.moving>0 and report.final.totals.deliveringTrains>0
  local failure=not pass and "Expected automatic fleet with real motion and completed cargo delivery" or nil
  if report.refuelExercise then
    local row=by_train[report.refuelExercise.trainId]
    report.refuelExercise.visits=row.arrivals.refuel or 0
    report.refuelExercise.addedCoal=row.addedCoal
    if row.addedCoal==0 then pass=false; failure="Expected the low-coal locomotive to refuel and depart its native service stop" end
  end
  write_report(pass,failure)
  script.finish_test(pass)
end

local function observe_state(event)
  if not started or not by_train[event.train.id] then return end
  sample_train(event.train,event.tick-started)
end

require("event_handler").add_lib{events={
  [defines.events.on_tick]=function(event)
    local ok,error_message=pcall(run,event)
    if not ok then write_report(false,error_message); script.finish_test(false) end
  end,
  [defines.events.on_train_changed_state]=observe_state,
}}
