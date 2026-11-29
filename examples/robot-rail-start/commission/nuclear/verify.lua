local fixture = require("fixture")
local design = helpers.json_to_table(fixture.design)
local warm_ticks, measure_ticks = 9 * 3600, 10 * 3600

local function finish(pass, report)
  report.pass = pass
  report.engineVersion = script.active_mods.base
  report.blueprintSha256 = design.sha256
  helpers.write_file("nuclear-throughput.json", helpers.table_to_json(report), false)
  script.finish_test(pass)
end

local function fixture_power(surface, force, position, expected_network)
  for dx = -3, 3 do
    for dy = -3, 3 do
      local args = { name = "electric-energy-interface", position = { position.x + dx, position.y + dy },
        force = force, snap_to_tile = true }
      if surface.can_place_entity(args) then
        local interface = surface.create_entity(args)
        if interface.electric_network_id == expected_network then
          interface.power_production = 1000000
          interface.output_flow_limit = 1000000
          interface.power_usage = 0
          return interface
        end
        interface.destroy()
      end
    end
  end
  error("No test power socket reached the reactor block")
end

local function materialize(surface, force, inv, anchor)
  local blueprint = inv[1]
  assert(blueprint.import_stack(fixture.exchange) == 0, "Reactor string did not import")
  local originals = blueprint.get_blueprint_entities()
  local ghosts = blueprint.build_blueprint{surface=surface, force=force, position=anchor, skip_fog_of_war=false}
  local actual_min_x, actual_min_y = math.huge, math.huge
  local original_min_x, original_min_y = math.huge, math.huge
  for _, entity in ipairs(originals) do
    original_min_x = math.min(original_min_x, entity.position.x)
    original_min_y = math.min(original_min_y, entity.position.y)
  end
  local built = 0
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name == "entity-ghost" then
      local _, entity = ghost.silent_revive{raise_revive=false}
      if entity then
        built = built + 1
        actual_min_x = math.min(actual_min_x, entity.position.x)
        actual_min_y = math.min(actual_min_y, entity.position.y)
      end
    end
  end
  assert(built == design.entityCount, "Only " .. built .. " replica entities placed")
  return function(position, dx, dy)
    return {x=position.x+actual_min_x-original_min_x+(dx or 0), y=position.y+actual_min_y-original_min_y+(dy or 0)}
  end
end

local function inspect_cell(surface, force, mapped, ports, offset)
  local cell = { energy=0, spent=0, supplied=0 }
  for _, port in ipairs(ports) do
    if port.role == "power" then
      local pole = assert(surface.find_entity("medium-electric-pole", mapped(port.position)))
      cell.powerPosition = pole.position
      cell.network = pole.electric_network_id
    elseif port.fluid == "water" then
      local source = assert(surface.create_entity{name="infinity-pipe",position=mapped(port.position,-1),force=force})
      source.set_infinity_pipe_filter{name="water",mode="at-least",percentage=1,temperature=15}
    elseif port.role == "input" then
      local belt = assert(surface.find_entity("fast-transport-belt",mapped(port.position)))
      cell.input = belt.get_transport_line(1)
    else
      local belt = assert(surface.find_entity("fast-transport-belt",mapped(port.position)))
      cell.output = {belt.get_transport_line(1),belt.get_transport_line(2)}
    end
  end
  cell.reactor = assert(surface.find_entity("nuclear-reactor", mapped({x=9.5+offset.x,y=18.5+offset.y})))
  local area = {mapped(offset),mapped({x=22+offset.x,y=21+offset.y})}
  cell.turbines = surface.find_entities_filtered{name="steam-turbine",area=area}
  assert(#cell.turbines==7,"Turbines were not isolated by the module bounds")
  for _, turbine in ipairs(cell.turbines) do
    assert(turbine.electric_network_id == cell.network, "A steam turbine cannot reach the module power port")
  end
  return cell
end

script.on_init(function()
  local ok, failure = pcall(function()
    local force = game.forces.player
    local surface = game.create_surface("nuclear-replication-test")
    surface.generate_with_lab_tiles = true
    surface.request_to_generate_chunks({0,0},4)
    surface.force_generate_chunk_requests()
    local temp=game.create_inventory(1)
    storage.cells = {}
    storage.circuits = {}
    local seen = {}
    local function register(cell)
      storage.cells[#storage.cells+1]=cell
      local circuit = seen[cell.network]
      if circuit then
        assert(design.sharedPower, "Independent replicas unexpectedly share their fixture electrical circuits")
        circuit.modules=circuit.modules+1
      else
        circuit={ interface=fixture_power(surface,force,cell.powerPosition,cell.network), modules=1 }
        storage.circuits[#storage.circuits+1]=circuit
        seen[cell.network]=circuit
      end
    end
    if design.sharedPower then
      local mapped = materialize(surface,force,temp,{x=0,y=0})
      for _, copy in ipairs(design.cells) do register(inspect_cell(surface,force,mapped,copy.ports,copy.offset)) end
      assert(#storage.circuits == 1, "The dual plant needs one shared electric network")
    else
      for row=0,1 do
        for column=0,1 do
          local mapped = materialize(surface,force,temp,{x=column*design.pitch.x,y=row*design.pitch.y})
          register(inspect_cell(surface,force,mapped,design.ports,{x=0,y=0}))
        end
      end
    end
    temp.destroy()
    storage.start=game.tick
  end)
  if not ok then finish(false,{error=tostring(failure)}) end
end)

script.on_event(defines.events.on_tick,function(event)
  if not storage.start then return end
  local elapsed=event.tick-storage.start
  local measure=elapsed>warm_ticks
  if elapsed==600 then
    for _, circuit in ipairs(storage.circuits) do
      local interface = circuit.interface
      interface.power_production=0
      interface.output_flow_limit=0
      interface.power_usage=circuit.modules*1000000
      interface.input_flow_limit=circuit.modules*1000000
    end
  end
  for _, cell in ipairs(storage.cells) do
    if cell.input.insert_at_back{name="uranium-fuel-cell",count=1} then cell.supplied=cell.supplied+1 end
    for _, line in ipairs(cell.output) do
      local spent=line.remove_item{name="depleted-uranium-fuel-cell",count=5}
      if measure then cell.spent=cell.spent+spent end
    end
    if measure then
      for _, turbine in ipairs(cell.turbines) do cell.energy=cell.energy+turbine.energy_generated_last_tick end
    end
  end
  if elapsed<warm_ticks+measure_ticks then return end
  local rows, passed={},true
  for index, cell in ipairs(storage.cells) do
    local output_mw=cell.energy/(measure_ticks/60)/1000000
    rows[index]={powerMW=output_mw,spentDelivered=cell.spent, fuelSuppliedToBelt=cell.supplied,
      reactorTemperature=cell.reactor.temperature}
    if output_mw<39.6 or cell.spent<3 then passed=false end
  end
  finish(passed,{ layout=fixture.layout, warmupGameMinutes=warm_ticks/3600,
    sampledGameMinutes=measure_ticks/3600, reactors=rows, electricalNetworks=#storage.circuits,
    context="Separate declared water inputs and output inventories for each copy. Belt-loaded fuel. The external test supply ends after 10 seconds and is replaced by a 60 MW demand per module." })
end)
