local campus = {}
local acid_dispatch = 10000
local acid_group, ore_group = "硫酸 · 铀矿", "铀矿 · 核电"
local acid_condition = {type="fluid_count", condition={
  first_signal={type="fluid", name="sulfuric-acid"}, comparator="≥", constant=acid_dispatch}}
local sulfur_condition = {type="item_count", condition={
  first_signal={type="item", name="sulfur", quality="normal"}, comparator="≥", constant=800}}

local function at(surface, name, position)
  return construction.find_exact(surface, {name=name, position=position})
end

local function research(force, names)
  local unlocked = {}
  local function unlock(technology)
    if technology.researched then return end
    for _, requirement in pairs(technology.prerequisites) do unlock(requirement) end
    technology.researched = true
    unlocked[#unlocked+1] = technology.name
  end
  for _, name in ipairs(names) do unlock(assert(force.technologies[name], "Unknown technology " .. name)) end
  return unlocked
end

local function dispatch(surface, force, berth, group, from, to, wagon, loading)
  local stock = {}
  local train = construction.spawn_consist(surface, force, berth.railCenter, wagon, 4, stock)
  assert(stock[1].get_fuel_inventory().insert{name="coal", count=100} == 100, "Starter locomotive coal did not fit")
  local schedule = train.get_schedule()
  schedule.group = group
  schedule.set_records({{station=from, wait_conditions={loading}}, {station=to, wait_conditions={{type="empty"}}}})
  schedule.set_interrupts(construction.schedule_interrupts({fuelLabel="煤炭|加油", waitingLabel="候车|等待"}))
  fleet.start(train)
  return train.id
end

function campus.build(surface, force, plan, site)
  local unlocked = research(force, {"uranium-mining", "nuclear-power", "kovarex-enrichment-process", "nuclear-fuel-reprocessing"})
  local placed = construction.place_blueprint(surface, force, {
    id=site.id, blueprint=site.blueprint, origin={x=0,y=0}, position=site.blueprintOrigin, clearCollisions={natural=true},
  })
  assert(placed.placed == site.entityCount, "Nuclear area is incomplete")
  for _, pair in ipairs(site.powerConnections) do
    construction.connect_one(construction.find_exact(surface, pair.from), construction.find_exact(surface, pair.to), {})
  end
  local pump = at(surface, "offshore-pump", site.pump)
  local reactor = at(surface, "nuclear-reactor", site.reactor)
  local map_tag = force.add_chart_tag(surface, {position=reactor.position, icon={type="item",name="nuclear-reactor"}, text="核电园区 · 40 MW"})
  assert(map_tag and pump.valid, "Missing nuclear campus markers or water intake")
  for _, name in ipairs({"uranium-processing", "kovarex-enrichment-process", "uranium-fuel-cell", "nuclear-fuel-reprocessing"}) do
    assert(force.recipes[name].enabled, "Missing required nuclear recipe " .. name)
  end
  local function starter(inventory, item, count)
    assert(inventory.insert{name=item, count=count} == count, "Starter stock did not fit: " .. item)
  end
  starter(at(surface, "steel-chest", site.seed).get_inventory(defines.inventory.chest), "uranium-235", 40)
  starter(at(surface, "steel-chest", site.isotopeReserve).get_inventory(defines.inventory.chest), "uranium-238", 30)
  starter(at(surface, "steel-chest", site.stations[2].buffers[1]).get_inventory(defines.inventory.chest), "iron-plate", 100)
  starter(reactor.get_fuel_inventory(), "uranium-fuel-cell", 2)
  for _, x in ipairs({1171.5, 1164.5, 1157.5, 1150.5}) do
    local tank = at(surface, "storage-tank", {x=x,y=79.5})
    assert(tank.insert_fluid{name="sulfuric-acid", amount=6000} == 6000, "Starter acid did not fit at its supply dock")
  end
  local loading_rules = {
    ["硫酸 · 工厂"]={loading=acid_condition, source=plan.acid.sourceStation},
    ["硫磺 · 工厂"]={loading=sulfur_condition, source="硫磺|输出"},
  }
  for _, train in ipairs(fleet.find(surface, force.name)) do
    local schedule = train.get_schedule()
    local rule = loading_rules[schedule.group]
    if rule then
      local records = fleet.records(train)
      assert(#records == 2 and records[1].station == rule.source, "Unexpected chemistry source for " .. schedule.group)
      records[1].wait_conditions = {rule.loading}
      schedule.set_records(records)
      loading_rules[schedule.group] = nil
    end
  end
  assert(not next(loading_rules), "Could not identify an existing chemical supply train")
  local acid = dispatch(surface, force, plan.acidStation, acid_group, plan.acid.sourceStation, plan.acidStation.label,
    "fluid-wagon", acid_condition)
  local ore = dispatch(surface, force, site.stations[1], ore_group, plan.station.label, site.stations[1].label,
    "cargo-wagon", {type="full"})
  return {built=placed.placed, water=pump.position, researched=unlocked, trains={acid=acid, ore=ore},
    acidBatch=acid_dispatch, sulfurBatch=800,
    startupStock={uranium235=40, uranium238=30, fuelCells=2, ironPlates=100, sulfuricAcidAtSource=24000}}
end

function campus.observe(surface, force, plan, site)
  local state = {watts=0, acidCargoHigh=0, acidDestVisits=0, oreCargoHigh=0, oreDestVisits=0, spentInputHigh=0,
    recoveredBatches=0, fuelCrafts=0, acidUnloadedHigh=0}
  local turbines = {}
  for _, position in ipairs(site.turbinePositions) do turbines[#turbines+1] = at(surface, "steam-turbine", position) end
  local recovery = at(surface, "centrifuge", site.recovery)
  local assembler = at(surface, "assembling-machine-2", site.assembler)
  local nuclear_stop = construction.at_train_stop(surface, site.stations[1])
  local acid_stop = construction.at_train_stop(surface, plan.acidStation)
  local by_group = {}
  for _, train in ipairs(fleet.find(surface, force.name)) do
    local group = train.get_schedule().group
    if group == ore_group or group == acid_group then by_group[group] = train end
  end
  local acid = assert(by_group[acid_group], "Missing saved acid train")
  local ore = assert(by_group[ore_group], "Missing saved ore train")
  local function one_second()
    local watts = 0
    for _, turbine in ipairs(turbines) do watts = watts + turbine.energy_generated_last_tick * 60 end
    state.watts = math.max(state.watts, watts)
    state.spentInputHigh = math.max(state.spentInputHigh,
      recovery.get_inventory(defines.inventory.crafter_input).get_item_count("depleted-uranium-fuel-cell"))
    state.recoveredBatches = recovery.products_finished
    state.fuelCrafts = assembler.products_finished
    local acid_amount = fleet.cargo(acid)
    local ore_amount = ore.get_item_count(plan.item)
    state.acidCargoHigh = math.max(state.acidCargoHigh, acid_amount)
    state.oreCargoHigh = math.max(state.oreCargoHigh, ore_amount)
    if acid.station == acid_stop then
      if not state.atAcid then
        state.acidDestVisits = state.acidDestVisits + 1
        state.acidCargoOnArrival = acid_amount
      end
      state.acidUnloadedHigh = math.max(state.acidUnloadedHigh, (state.acidCargoOnArrival or 0) - acid_amount)
    end
    if ore.station == nuclear_stop and not state.atOre then
      state.oreDestVisits = state.oreDestVisits + 1
      state.oreCargoOnArrival = ore_amount
    end
    state.atAcid, state.atOre = acid.station == acid_stop, ore.station == nuclear_stop
  end
  return state, one_second
end

return campus
