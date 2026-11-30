local handler = require("event_handler")
local fixture = require("rail_start_fixture")
if type(fixture)=="string" then fixture={mode="placement-library",data=fixture} end
local spec = helpers.json_to_table(fixture.data)
local calibration_name = "rail-start-geometry-calibration"
local armor_name, legendary, robot_name = "mech-armor", "legendary", "construction-robot"
local armor_tag = "传奇机甲与 248 个传奇建设机器人"
local inventory_kinds = {fuel=defines.inventory.fuel,cargo=defines.inventory.cargo_wagon,modules=defines.inventory.crafter_modules,
  robots=defines.inventory.roboport_robot,material=defines.inventory.roboport_material,
  roboport_robot=defines.inventory.roboport_robot,roboport_material=defines.inventory.roboport_material}

local function same_position(a,b)
  return a.x==b.x and a.y==b.y
end

local function armor_layout()
  local layout = {}
  local function add(name,x,y)
    layout[#layout+1]={name=name,position={x=x,y=y}}
  end
  for _, y in ipairs({0,4}) do
    for _, x in ipairs({0,4,8}) do add("fusion-reactor-equipment",x,y) end
    add("exoskeleton-equipment",12,y)
  end
  for _, x in ipairs({0,2,4,6}) do add("exoskeleton-equipment",x,8) end
  for _, y in ipairs({8,10}) do
    for _, x in ipairs({8,10}) do add("personal-roboport-mk2-equipment",x,y) end
    add("energy-shield-mk2-equipment",12,y)
  end
  for _, y in ipairs({12,14}) do
    for _, x in ipairs({0,2,4}) do add("energy-shield-mk2-equipment",x,y) end
    for _, x in ipairs({6,8,10,12}) do
      local name = x==12 and y==14 and "night-vision-equipment" or "personal-laser-defense-equipment"
      add(name,x,y)
    end
  end
  for y=0,14,2 do add("battery-mk3-equipment",14,y) end
  for _, x in ipairs({0,3,6,9}) do add("toolbelt-equipment",x,16) end
  add("belt-immunity-equipment",12,16)
  add("solar-panel-equipment",13,16)
  add("solar-panel-equipment",14,16)
  return layout
end

local function find_exact(surface, record)
  local entries = surface.find_entities_filtered{name=record.name,type=record.type,position=record.position,radius=0.1}
  for _, entity in ipairs(entries) do
    if same_position(entity.position,record.position) and (not record.direction or entity.direction==record.direction) then
      return entity
    end
  end
  local p = record.position
  error(("Missing %s at (%s, %s)"):format(record.name or record.type,p.x,p.y))
end

local function read_armor(surface)
  local chest = find_exact(surface,{name="steel-chest",position=spec.armor.position})
  local inventory = chest.get_inventory(defines.inventory.chest)
  local armor = inventory[1]
  assert(armor.valid_for_read and armor.name==armor_name and armor.quality.name==legendary,"Legendary mech armor missing")
  local grid = assert(armor.grid,"Mech armor has no grid")
  assert(grid.width==15 and grid.height==17,"Unexpected legendary armor grid dimensions")
  local layout = armor_layout()
  local ports = 0
  for _, expected in ipairs(layout) do
    local found = grid.get(expected.position)
    assert(found and found.name==expected.name and found.quality.name==legendary
      and same_position(found.position,expected.position),"Incorrect armor equipment at " .. helpers.table_to_json(expected))
    if found.name=="personal-roboport-mk2-equipment" then ports=ports+1 end
  end
  assert(grid.count()==#layout and #layout==47 and ports==4,"Incorrect armor equipment count")
  local covered = 0
  for y=0,grid.height-1 do
    for x=0,grid.width-1 do
      if grid.get{x=x,y=y} then covered=covered+1 end
    end
  end
  assert(covered==255,"Legendary armor grid was not entirely filled")
  local robots = inventory.get_item_count{name=robot_name,quality=legendary}
  local total_robots = 0
  for _, item in ipairs(inventory.get_contents()) do
    if item.name==robot_name then total_robots=total_robots+item.count end
  end
  assert(robots==248 and total_robots==248,"Chest does not contain exactly 248 legendary construction robots")
  return {
    position=chest.position,name=armor.name,quality=armor.quality.name,width=grid.width,height=grid.height,
    equipment=#layout,filledTiles=covered,legendaryPersonalRoboports=ports,legendaryConstructionRobots=robots
  }
end

local function place_armor(surface,force)
  local chest = assert(surface.create_entity{name="steel-chest",position=spec.armor.position,force=force},
    "Armor chest position is obstructed")
  assert(same_position(chest.position,spec.armor.position),"Armor chest did not align to the designated position")
  local inventory = chest.get_inventory(defines.inventory.chest)
  local armor = inventory[1]
  assert(armor.set_stack{name=armor_name,count=1,quality=legendary},"Could not store legendary mech armor")
  for _, equipment in ipairs(armor_layout()) do
    local placed = armor.grid.put{name=equipment.name,position=equipment.position,quality=legendary}
    assert(placed,"Could not equip " .. helpers.table_to_json(equipment))
  end
  assert(inventory.insert{name=robot_name,count=248,quality=legendary}==248,"Could not store 248 legendary construction robots")
end

local function generate(surface,position,radius)
  assert(radius<=48,"Configured bounds exceed the save builder's generation limit")
  surface.request_to_generate_chunks(position,radius)
  surface.force_generate_chunk_requests()
end

local function prepare_chunks(surface)
  local spawn = spec.spawn or spec.armor.position
  generate(surface,spawn,2)
  generate(surface,spec.armor.position,2)
  for _, asset in ipairs(spec.blueprints or {}) do generate(surface,asset.position,1) end
  for _, entity in ipairs(spec.entities or {}) do surface.request_to_generate_chunks(entity.position,1) end
  for _, tile in ipairs(spec.tiles or {}) do surface.request_to_generate_chunks(tile.position,0) end
  for _, area in ipairs(spec.clearNatural or {}) do
    local first,last = area.left_top,area.right_bottom
    local center = {x=(first.x+last.x)/2,y=(first.y+last.y)/2}
    local radius = math.ceil(math.max(last.x-first.x,last.y-first.y)/64)+1
    surface.request_to_generate_chunks(center,radius)
  end
  surface.force_generate_chunk_requests()
end

local function clear_natural(surface)
  local total = {}
  for _, area in ipairs(spec.clearNatural or {}) do
    for _, entity in ipairs(surface.find_entities_filtered{area=area,type={"tree","simple-entity"}}) do
      local name = entity.name
      if entity.type=="tree" or name=="big-rock" or name=="huge-rock" or name=="big-sand-rock"
          or name=="rock-big" or name=="rock-huge" or name=="sand-rock-big" then
        entity.destroy()
        total[name]=(total[name] or 0)+1
      end
    end
  end
  return total
end

local function removable_obstacle(entity,options)
  local name=entity.name
  if options.cliffs and entity.type=="cliff" then return true end
  if options.natural and (entity.type=="tree" or name=="big-rock" or name=="huge-rock" or name=="big-sand-rock"
      or name=="rock-big" or name=="rock-huge" or name=="sand-rock-big") then return true end
  return options.hostile and entity.force.name=="enemy"
    and (entity.type=="unit" or entity.type=="unit-spawner" or entity.type=="turret")
end

local function describe(entity)
  local row = {name=entity.name,position=entity.position,direction=entity.direction}
  if entity.type=="assembling-machine" then
    local recipe = entity.get_recipe()
    row.recipe = recipe and recipe.name
  elseif entity.type=="train-stop" then
    row.station,row.trainLimit = entity.backer_name,entity.trains_limit
  end
  return row
end

local function calibrate(stack,entries,force,radius)
  local surface = game.surfaces[calibration_name]
  if not surface then
    surface=game.create_surface(calibration_name)
    surface.generate_with_lab_tiles=true
  end
  generate(surface,{0,0},radius)
  local ghosts = stack.build_blueprint{surface=surface,force=force,position={0,0},
    build_mode=defines.build_mode.superforced,skip_fog_of_war=false}
  local x,y,source_x,source_y = math.huge,math.huge,math.huge,math.huge
  local footprints={}
  for _, row in ipairs(entries) do source_x,source_y=math.min(source_x,row.position.x),math.min(source_y,row.position.y) end
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name=="entity-ghost" then
      x,y=math.min(x,ghost.position.x),math.min(y,ghost.position.y)
      footprints[#footprints+1]={box=ghost.bounding_box,secondary=ghost.secondary_bounding_box,
        name=ghost.ghost_name,position=ghost.position,direction=ghost.direction}
    end
    if ghost.valid then ghost.destroy() end
  end
  assert(x~=math.huge,"Blueprint calibration placed no entities")
  return {x=x-source_x,y=y-source_y},footprints
end

local function oriented_box(box,shift)
  local a,b=box.left_top,box.right_bottom
  local angle=(box.orientation or 0)*math.pi*2
  local c,s=math.cos(angle),math.sin(angle)
  local w,h=(b.x-a.x)/2,(b.y-a.y)/2
  return {x=(a.x+b.x)/2+shift.x,y=(a.y+b.y)/2+shift.y,c=c,s=s,w=w,h=h,
    dx=math.abs(c)*w+math.abs(s)*h,dy=math.abs(s)*w+math.abs(c)*h}
end

local function boxes_overlap(a,b)
  local x,y=a.x-b.x,a.y-b.y
  if math.abs(x)>=a.dx+b.dx or math.abs(y)>=a.dy+b.dy then return false end
  local same=math.abs(a.c*b.c+a.s*b.s)
  local cross=math.abs(a.c*b.s-a.s*b.c)
  return math.abs(x*a.c+y*a.s)<a.w+b.w*same+b.h*cross
    and math.abs(-x*a.s+y*a.c)<a.h+b.w*cross+b.h*same
    and math.abs(x*b.c+y*b.s)<b.w+a.w*same+a.h*cross
    and math.abs(-x*b.s+y*b.c)<b.h+a.w*cross+a.h*same
end

local function clear_blueprint_collisions(surface,force,options,placement,footprints)
  local counts={}
  local zero={x=0,y=0}
  for _, row in ipairs(footprints) do
    local args={name=row.name,position={x=row.position.x+placement.x,y=row.position.y+placement.y},
      direction=row.direction,force=force}
    if not surface.can_place_entity(args) then
      for _, footprint in ipairs({row.box,row.secondary}) do
        local physical=oriented_box(footprint,placement)
        local padding=options.naturalPadding or 0
        local margin=options.cliffs and 2 or padding
        local area={{physical.x-physical.dx-margin,physical.y-physical.dy-margin},
          {physical.x+physical.dx+margin,physical.y+physical.dy+margin}}
        for _, obstacle in ipairs(surface.find_entities_filtered{area=area}) do
          if removable_obstacle(obstacle,options) then
            local collision=oriented_box(obstacle.bounding_box,zero)
            local hit=boxes_overlap(physical,collision)
            if not hit and padding>0 and obstacle.force.name=="neutral" and obstacle.type~="cliff" then
              hit=math.abs(physical.x-collision.x)<physical.dx+collision.dx+padding
                and math.abs(physical.y-collision.y)<physical.dy+collision.dy+padding
            end
            if not hit and obstacle.type=="cliff" then
              local precise_name=obstacle.name
              hit=precise_name=="cliff" and math.abs(physical.x-collision.x)<physical.dx+collision.dx+margin
                and math.abs(physical.y-collision.y)<physical.dy+collision.dy+margin
            end
            if hit then
              local name=obstacle.name
              obstacle.destroy()
              counts[name]=(counts[name] or 0)+1
              if surface.can_place_entity(args) then break end
            end
          end
        end
        if surface.can_place_entity(args) then break end
      end
    end
  end
  return counts
end

local water_tiles = {water=true,deepwater=true,["water-green"]=true,["deepwater-green"]=true,
  ["water-mud"]=true,["water-shallow"]=true}

local function foundation(surface,asset,placement,footprints,entries,calibration_shift)
  local exclusions={}
  for _, area in ipairs(spec.preserveWater or {}) do exclusions[#exclusions+1]=area end
  local function exclude_pump(p)
    exclusions[#exclusions+1]={left_top={x=p.x-2,y=p.y-2},right_bottom={x=p.x+2,y=p.y+2}}
  end
  for _, row in ipairs(spec.entities or {}) do if row.name=="offshore-pump" then exclude_pump(row.position) end end
  for _, row in ipairs(entries) do
    if row.name=="offshore-pump" then
      exclude_pump{x=row.position.x+calibration_shift.x+placement.x,y=row.position.y+calibration_shift.y+placement.y}
    end
  end
  local function protected(x,y)
    for _, b in ipairs(exclusions) do
      if x+1>b.left_top.x and x<b.right_bottom.x and y+1>b.left_top.y and y<b.right_bottom.y then return true end
    end
    return false
  end
  local visited,tiles={},{}
  local cell={c=1,s=0,w=0.5,h=0.5,dx=0.5,dy=0.5}
  for _, row in ipairs(footprints) do
    if row.name~="offshore-pump" then
      for _, footprint in ipairs({row.box,row.secondary}) do
        local box=oriented_box(footprint,placement)
        for y=math.floor(box.y-box.dy),math.ceil(box.y+box.dy)-1 do
          for x=math.floor(box.x-box.dx),math.ceil(box.x+box.dx)-1 do
            cell.x,cell.y=x+0.5,y+0.5
            if boxes_overlap(box,cell) then
              local key=x .. "," .. y
              if not visited[key] and water_tiles[surface.get_tile(x,y).name] and not protected(x,y) then
                local remaining=surface.find_entities_filtered{area={{x,y},{x+1,y+1}},type="resource",limit=1}
                assert(#remaining==0,"Foundation overlaps a natural resource at " .. key)
                tiles[#tiles+1]={name=asset.foundation,position={x=x,y=y}}
              end
              visited[key]=true
            end
          end
        end
      end
    end
  end
  if #tiles>0 then surface.set_tiles(tiles,false,false,true) end
  return #tiles
end

local function place_blueprint(surface,force,asset)
  local inventory = game.create_inventory(1)
  local stack = inventory[1]
  assert(stack.import_stack(asset.blueprint)==0,"Could not import " .. asset.id)
  if asset.origin then stack.blueprint_snap_to_grid=nil end
  local entries = assert(stack.get_blueprint_entities(),"Blueprint has no entities " .. asset.id)
  local radius = 2
  for _, entry in ipairs(entries) do
    radius=math.max(radius,math.ceil(math.max(math.abs(entry.position.x),math.abs(entry.position.y))/32)+2)
  end
  local position = asset.position
  local shift,footprints
  local clear_collisions=asset.clearCollisions or spec.clearCollisions
  if asset.origin or asset.foundation or clear_collisions then
    shift,footprints=calibrate(stack,entries,force,radius)
    if asset.origin then position={x=position.x-asset.origin.x-shift.x,y=position.y-asset.origin.y-shift.y} end
  end
  generate(surface,position,radius)
  local filled=asset.foundation and foundation(surface,asset,position,footprints,entries,shift) or 0
  local cleared=clear_collisions and clear_blueprint_collisions(surface,force,clear_collisions,position,footprints) or {}
  local ghosts = stack.build_blueprint{surface=surface,force=force,position=position,
    build_mode=defines.build_mode.normal,skip_fog_of_war=false}
  if #ghosts==0 and clear_collisions then
    ghosts=stack.build_blueprint{surface=surface,force=force,position=position,
      build_mode=defines.build_mode.forced,skip_fog_of_war=false}
  end
  local built = {}
  for _, ghost in ipairs(ghosts) do
    if ghost.valid and ghost.name=="tile-ghost" then ghost.silent_revive{raise_revive=false} end
  end
  for attempt=1,2 do
    for _, ghost in ipairs(ghosts) do
      if ghost.valid and ghost.name=="entity-ghost" then
        local _, entity=ghost.silent_revive{raise_revive=false}
        if entity then built[#built+1]=describe(entity) end
      end
    end
  end
  inventory.destroy()
  if #built~=#entries then
    local left,missed,seen={},{},{}
    for _, ghost in ipairs(ghosts) do
      if ghost.valid and ghost.name=="entity-ghost" then
        left[#left+1] = {name=ghost.ghost_name,position=ghost.position}
      end
    end
    if asset.origin then
      local dx,dy=asset.position.x-asset.origin.x,asset.position.y-asset.origin.y
      for _, row in ipairs(built) do seen[row.name.."@"..row.position.x..","..row.position.y]=true end
      for _, row in ipairs(entries) do
        local x,y=row.position.x+dx,row.position.y+dy
        if not seen[row.name.."@"..x..","..y] and #missed<25 then
          local blockers={}
          for _, entity in ipairs(surface.find_entities_filtered{position={x,y},radius=4}) do
            if entity.force~=force and #blockers<6 then
              blockers[#blockers+1]={name=entity.name,type=entity.type,force=entity.force.name,position=entity.position}
            end
          end
          local owners={}
          for _, entity in ipairs(surface.find_entities_filtered{area={{x-0.55,y-0.55},{x+0.55,y+0.55}},force=force,limit=6}) do
            owners[#owners+1]={name=entity.name,position=entity.position}
          end
          missed[#missed+1]={name=row.name,position={x=x,y=y},tile=surface.get_tile(x,y).name,nearby=blockers,playerNearby=owners}
        end
      end
    end
    error(("%s placed %d of %d after %d water tiles. Calibrated=%d, unrevived=%s, missing=%s"):format(
      asset.id,#built,#entries,filled,footprints and #footprints or 0,helpers.table_to_json(left),helpers.table_to_json(missed)))
  end
  if asset.origin then
    local sx,sy,bx,by=math.huge,math.huge,math.huge,math.huge
    for _, row in ipairs(entries) do sx,sy=math.min(sx,row.position.x),math.min(sy,row.position.y) end
    for _, row in ipairs(built) do bx,by=math.min(bx,row.position.x),math.min(by,row.position.y) end
    local dx,dy=asset.position.x-asset.origin.x,asset.position.y-asset.origin.y
    assert(bx-sx==dx and by-sy==dy,("%s placement offset was (%s,%s), requested (%s,%s)"):format(asset.id,bx-sx,by-sy,dx,dy))
  end
  return {id=asset.id,placed=#built,entities=built,foundationTiles=filled,clearedCollisions=cleared}
end

local function insert(inventory,items,location)
  if not items or #items==0 then return end
  assert(inventory,"Missing inventory for " .. location)
  for _, item in ipairs(items) do
    assert(inventory.insert(item)==item.count,"Insufficient inventory for " .. item.name .. " at " .. location)
  end
end

local direct_rail_control = {["train-stop"]=true,["rail-signal"]=true,["rail-chain-signal"]=true}
local function direct_footprint(row)
  local box=prototypes.entity[row.name].collision_box
  local heading=(row.direction or 0)*math.pi/8
  local c,s=math.cos(heading),math.sin(heading)
  local x1,y1,x2,y2=math.huge,math.huge,-math.huge,-math.huge
  for _, x in ipairs({box.left_top.x,box.right_bottom.x}) do
    for _, y in ipairs({box.left_top.y,box.right_bottom.y}) do
      local a,b=row.position.x+x*c-y*s,row.position.y+x*s+y*c
      x1,y1,x2,y2=math.min(x1,a),math.min(y1,b),math.max(x2,a),math.max(y2,b)
    end
  end
  return {name=row.name,position=row.position,direction=row.direction,
    box={left_top={x=x1,y=y1},right_bottom={x=x2,y=y2}}}
end

local function placed_entity(surface,force,row)
  local args = {name=row.name,position=row.position,direction=row.direction,force=row.force or force,quality=row.quality,
    type=row.type,snap_to_tile=row.snapToTile}
  local first=(spec.blueprints or {})[1] or {}
  local fill=row.foundation or (direct_rail_control[row.name] and (spec.directRailFoundation or first.foundation))
  local clear=row.clearCollisions
  if clear==nil then clear=spec.clearDirectCollisions or first.clearCollisions end
  local foundation_tiles,cleared=0,{}
  if (fill and row.name~="offshore-pump") or clear then
    local geometry={direct_footprint(row)}
    local zero={x=0,y=0}
    if fill and row.name~="offshore-pump" then
      foundation_tiles=foundation(surface,{foundation=fill},zero,geometry,{row},zero)
    end
    if clear then cleared=clear_blueprint_collisions(surface,force,clear,zero,geometry) end
  end
  if not surface.can_place_entity(args) and not row.allowRailOverlap then
    local nearby={}
    for _, candidate in ipairs(surface.find_entities_filtered{position=row.position,radius=2.5,limit=12}) do
      nearby[#nearby+1]={name=candidate.name,position=candidate.position,force=candidate.force.name}
    end
    error("Obstructed entity " .. row.name .. " at " .. helpers.table_to_json(row.position) ..
      " tile=" .. surface.get_tile(row.position).name .. " nearby=" .. helpers.table_to_json(nearby))
  end
  local entity=assert(surface.create_entity(args),"Cannot place " .. row.name)
  if row.recipe then
    entity.set_recipe(row.recipe)
    local assigned=entity.get_recipe()
    assert(assigned and assigned.name==row.recipe,"Cannot assign recipe " .. row.recipe)
  end
  if row.station then entity.backer_name=row.station end
  if row.trainLimit then entity.trains_limit=row.trainLimit end
  if row.destructible~=nil then entity.destructible=row.destructible end
  if row.items then insert(entity.get_inventory(defines.inventory.chest),row.items,row.name) end
  for kind,items in pairs(row.inventories or {}) do
    local id=assert(inventory_kinds[kind],"Unknown inventory at " .. row.name .. ": " .. kind)
    insert(entity.get_inventory(id),items,row.name .. " " .. kind)
  end
  for _, fluid in ipairs(row.fluids or {}) do
    assert(entity.insert_fluid(fluid)==fluid.amount,"Insufficient fluid space at " .. row.name)
  end
  return entity,foundation_tiles,cleared
end

local function wire_connectors(first,last,wire)
  return first.get_wire_connector(wire.fromConnector or defines.wire_connector_id.pole_copper,true),
    last.get_wire_connector(wire.toConnector or defines.wire_connector_id.pole_copper,true)
end

local function connect_one(first,last,wire)
  local start,stop=wire_connectors(first,last,wire)
  assert(start and stop and (start.is_connected_to(stop) or start.connect_to(stop,true)),
    "Unable to connect positions " .. helpers.table_to_json(first.position) .. " to " .. helpers.table_to_json(last.position))
end

local function connect(surface,force,placed)
  if spec.replaceWorldCopper then
    for _, pole in ipairs(surface.find_entities_filtered{type="electric-pole",force=force}) do
      local connector=pole.get_wire_connector(defines.wire_connector_id.pole_copper,false)
      if connector then connector.disconnect_all() end
    end
  end
  for _, wire in ipairs(spec.wires or {}) do
    local first,last = assert(placed[wire.from],"Missing wire origin"),assert(placed[wire.to],"Missing wire destination")
    connect_one(first,last,wire)
  end
  for _, wire in ipairs(spec.worldWires or {}) do
    connect_one(find_exact(surface,wire.from),find_exact(surface,wire.to),wire)
  end
  for _, schedule in ipairs(spec.trainSchedules or {}) do
    local entity=assert(placed[schedule.locomotive],"Missing scheduled locomotive")
    local train=assert(entity.train,"Locomotive has no train")
    train.schedule={current=schedule.current or 1,records=schedule.records}
    train.manual_mode=schedule.manualMode~=false
  end
end

local function stock_entities(surface,placed)
  local checked={}
  for _, row in ipairs(spec.stock or {}) do
    local entity=row.id and assert(placed[row.id],"Unknown stock entity " .. tostring(row.id))
      or find_exact(surface,{name=row.entity or row.name,position=row.position,direction=row.direction})
    if row.fluid then
      assert(entity.insert_fluid(row.fluid)==row.fluid.amount,"Insufficient fluid space at " .. entity.name)
    else
      local inventory
      if row.inventory then
        local id=inventory_kinds[row.inventory]
        if row.inventory=="chest" then id=defines.inventory.chest end
        assert(id,"Unknown stock inventory " .. row.inventory)
        inventory=entity.get_inventory(id)
      else
        inventory=entity.get_fuel_inventory() or entity.get_inventory(defines.inventory.chest)
      end
      insert(inventory,row.items or {{name=row.item,count=row.count,quality=row.quality}},entity.name)
    end
    checked[#checked+1]={name=entity.name,position=entity.position,item=row.item,count=row.count,fluid=row.fluid}
  end
  return checked
end

local function read_fluids(surface)
  local result={}
  for _, row in ipairs(spec.fluids or {}) do
    local entity=find_exact(surface,{name=row.name or "storage-tank",position=row.position,direction=row.direction})
    local current=entity.get_fluid(1)
    result[#result+1]={position=entity.position,name=entity.name,fluid=row.fluid,
      expected=row.amount,amount=entity.get_fluid_count(row.fluid),temperature=current and current.temperature}
  end
  return result
end

local function seed_fluids(surface)
  for _, row in ipairs(spec.fluids or {}) do
    local entity=find_exact(surface,{name=row.name or "storage-tank",position=row.position,direction=row.direction})
    local amount=entity.insert_fluid{name=row.fluid,amount=row.amount,temperature=row.temperature}
    assert(math.abs(amount-row.amount)<0.01,"Could not seed " .. row.fluid .. " at " .. helpers.table_to_json(row.position))
  end
  return read_fluids(surface)
end

local function read_world()
  local surface = assert(game.surfaces.nauvis,"Missing Nauvis")
  local force = game.forces.player
  assert(surface.map_gen_settings.seed==spec.seed,"Native map seed changed")
  assert(surface.peaceful_mode,"Native Nauvis is not peaceful")
  local expansion=game.map_settings.enemy_expansion
  local evolution=game.map_settings.enemy_evolution
  return surface,force,{
    engineVersion=script.active_mods.base,activeMods=script.active_mods,surface=surface.name,seed=surface.map_gen_settings.seed,
    peaceful=surface.peaceful_mode,mapGenSettings=surface.map_gen_settings,
    enemyExpansion={enabled=expansion.enabled,minDistance=expansion.min_expansion_distance,maxDistance=expansion.max_expansion_distance},
    enemyEvolution={enabled=evolution.enabled,timeFactor=evolution.time_factor,destroyFactor=evolution.destroy_factor,
      pollutionFactor=evolution.pollution_factor}
  }
end

local travel = {[0]={0,-1},[4]={1,0},[8]={0,1},[12]={-1,0}}
local rolling_stock_types={"locomotive","cargo-wagon","fluid-wagon","artillery-wagon"}

local function wagon_position(center,index)
  local heading=assert(travel[center.direction],"Non-cardinal working berth")
  return {x=center.position.x-heading[1]*7*index,y=center.position.y-heading[2]*7*index}
end

local function spawn_consist(surface,force,center,wagon,count,stock)
  for index=0,count do
    local kind=index==0 and "locomotive" or wagon
    local position=wagon_position(center,index)
    stock[index+1]=assert(surface.create_entity{name=kind,position=position,direction=center.direction,force=force},
      ("Could not place %s %d at %s"):format(kind,index,helpers.table_to_json(position)))
  end
  local train=assert(stock[1].train,"Locomotive did not form a train")
  assert(#train.carriages==count+1,"Train did not couple all declared wagons")
  return train
end

local function at_train_stop(surface,row)
  return find_exact(surface,{name="train-stop",position=row.station.position,direction=row.station.direction})
end

local function schedule_records(row)
  return {{station=row.source,wait_conditions={{type="full"}}},
    {station=row.destination,wait_conditions={{type="empty"}}}}
end

local function schedule_interrupts(plan)
  return {{name="煤炭不足｜补给",conditions={{type="fuel_item_count_any",condition={
      first_signal={type="item",name="coal",quality="normal"},comparator="<",constant=50}}},
      targets={{station=plan.fuelLabel,wait_conditions={{type="fuel_full"}}}}},
    {name="目的地满载或无法到达｜候车",conditions={{type="destination_full_or_no_path"}},
      targets={{station=plan.waitingLabel,wait_conditions={{type="time",ticks=300}}}}}}
end

local function parked_train(surface,row)
  local center=row.park.railCenter
  local locomotive=find_exact(surface,{name="locomotive",position=center.position})
  return locomotive.train,locomotive
end

local function audit_fleet(surface,force)
  local plan=spec.fleet
  if not plan then return end
  local expected_wagons=0
  local trains,groups={},{}
  local stations={}
  for _,stop in ipairs(surface.find_entities_filtered{type="train-stop",force=force}) do
    assert(stop.connected_rail,"Disconnected fleet network stop: " .. stop.backer_name)
    assert(stop.trains_limit==1,"Fleet network stop limit differs from one: " .. stop.backer_name)
    stations[stop.backer_name]=(stations[stop.backer_name] or 0)+1
  end
  assert(stations[plan.fuelLabel] and stations[plan.waitingLabel],"Missing native fleet refueling or waiting station")
  local interrupts=schedule_interrupts(plan)
  for _,row in ipairs(plan.trains) do
    assert(stations[row.source] and stations[row.destination],"Native fleet cannot resolve both route stations for " .. row.group)
    local park=at_train_stop(surface,row.park)
    assert(park.connected_rail and park.backer_name==plan.waitingLabel and park.trains_limit==1,"Invalid fleet parking berth " .. row.group)
    local train,loco=parked_train(surface,row)
    assert(train.manual_mode and train.speed==0,"Fleet train was not parked in manual mode: " .. row.group)
    local n=row.park.wagons or 4
    assert(n==4 and #train.carriages==5,"Fleet train must be one locomotive plus four wagons: " .. row.group)
    local wagon_positions={}
    for index=1,n do
      local pos=wagon_position(row.park.railCenter,index)
      local wagon=find_exact(surface,{name=row.wagon,position=pos})
      assert(wagon.train==train,"Wagon detached from parked train: " .. row.group)
      local empty=row.wagon=="cargo-wagon" and wagon.get_inventory(defines.inventory.cargo_wagon).is_empty()
        or row.wagon=="fluid-wagon" and next(wagon.get_fluid_contents())==nil
      assert(empty,"Parked wagon contains cargo or fluid: " .. row.group)
      wagon_positions[index]=wagon.position
    end
    local coal=loco.get_fuel_inventory().get_item_count("coal")
    assert(coal==(row.startingCoal or plan.startingCoal or 100),"Parked locomotive fuel changed: " .. row.group)
    local schedule=train.get_schedule()
    assert(schedule.group==row.group,"Missing native schedule group: " .. row.group)
    local records=schedule.get_records()
    local wanted=schedule_records(row)
    assert(#records==#wanted,"Fleet route station count changed: " .. row.group)
    for index,record in ipairs(records) do
      assert(record.station==wanted[index].station and #record.wait_conditions==1 and
        record.wait_conditions[1].type==wanted[index].wait_conditions[1].type,"Fleet route condition changed: " .. row.group)
    end
    local actual=schedule.get_interrupts()
    assert(#actual==#interrupts,"Fleet interrupt count changed: " .. row.group)
    for index,interrupt in ipairs(actual) do
      local expected=interrupts[index]
      assert(interrupt.name==expected.name and #interrupt.conditions==1 and interrupt.conditions[1].type==expected.conditions[1].type
        and #interrupt.targets==1 and interrupt.targets[1].station==expected.targets[1].station
        and #interrupt.targets[1].wait_conditions==1
        and interrupt.targets[1].wait_conditions[1].type==expected.targets[1].wait_conditions[1].type,
        "Fleet interrupt changed: " .. row.group)
    end
    local fuel=actual[1].conditions[1].condition
    assert(fuel.first_signal.name=="coal" and fuel.comparator=="<" and fuel.constant==50,"Native coal threshold changed: " .. row.group)
    assert(actual[2].targets[1].wait_conditions[1].ticks==300,"Native station waiting time changed: " .. row.group)
    groups[row.group]=(groups[row.group] or 0)+1
    trains[#trains+1]={group=schedule.group,trainId=train.id,station=park.position,locomotive=loco.position,wagonPositions=wagon_positions,
      wagon=row.wagon,startingCoal=coal,manual=train.manual_mode,speed=train.speed,records=records,interrupts=actual}
    expected_wagons=expected_wagons+n
  end
  local stock=surface.count_entities_filtered{type=rolling_stock_types,force=force}
  assert(stock==expected_wagons+#trains,"Unexpected rolling stock outside the parked fleet")
  local parking_count=stations[plan.waitingLabel]
  return {trains=trains,trainCount=#trains,wagonCount=expected_wagons,rollingStock=stock,groups=groups,
    parkingBays=parking_count,spareParkingBays=parking_count-#trains,refuelingStops=stations[plan.fuelLabel]}
end

local function place_fleet(surface,force)
  local plan=spec.fleet
  if not plan then return end
  local parks={}
  local interrupts=schedule_interrupts(plan)
  for _,row in ipairs(plan.trains) do
    assert(type(row.group)=="string" and row.group~="","Missing native train group")
    assert(row.wagon=="cargo-wagon" or row.wagon=="fluid-wagon","Unsupported fleet wagon type")
    local park=at_train_stop(surface,row.park)
    assert(not parks[park.unit_number],"Repeated fleet parking berth")
    parks[park.unit_number]=true
    local stock={}
    local train=spawn_consist(surface,force,row.park.railCenter,row.wagon,row.park.wagons or 4,stock)
    local coal=row.startingCoal or plan.startingCoal or 100
    if coal>0 then assert(stock[1].get_fuel_inventory().insert{name="coal",count=coal}==coal,"Could not provision parked locomotive coal") end
    train.manual_mode=true
    local schedule=train.get_schedule()
    schedule.group=row.group
    schedule.set_records(schedule_records(row))
    schedule.set_interrupts(interrupts)
  end
  return audit_fleet(surface,force)
end

local function build()
  local surface,force,report=read_world()
  prepare_chunks(surface)
  report.clearedNatural=clear_natural(surface)
  if spec.tiles and #spec.tiles>0 then surface.set_tiles(spec.tiles,true,false,true) end
  for _, name in ipairs(spec.researched or {}) do
    local technology=assert(force.technologies[name],"Unknown technology " .. name)
    technology.researched=true
  end
  for _, name in ipairs(spec.enabledRecipes or {}) do
    assert(force.recipes[name],"Unknown unlocked recipe " .. name).enabled=true
  end
  report.blueprints={}
  local placement_errors={}
  for _, asset in ipairs(spec.blueprints or {}) do
    if spec.collectPlacementErrors then
      local ok,result=pcall(place_blueprint,surface,force,asset)
      if ok then report.blueprints[#report.blueprints+1]=result
      else placement_errors[#placement_errors+1]={id=asset.id,error=tostring(result)} end
    else
      report.blueprints[#report.blueprints+1]=place_blueprint(surface,force,asset)
    end
  end
  if #placement_errors>0 then
    helpers.write_file("robot-rail-placement-errors.json",helpers.table_to_json(placement_errors),false)
    error(("Native placement failed in %d partitions. First: %s"):format(#placement_errors,placement_errors[1].error))
  end
  report.entities={}
  local placed={}
  local function register(row,entity,foundation_tiles,cleared)
    if row.id then
      assert(not placed[row.id],"Duplicate scene entity ID " .. tostring(row.id))
      placed[row.id]=entity
    end
    local result=describe(entity)
    result.id=row.id
    result.foundationTiles=foundation_tiles
    result.clearedCollisions=cleared
    report.entities[#report.entities+1]=result
  end
  for _, row in ipairs(spec.entities or {}) do
    if spec.collectPlacementErrors then
      local ok,entity,foundation_tiles,cleared=pcall(placed_entity,surface,force,row)
      if ok then register(row,entity,foundation_tiles,cleared)
      else placement_errors[#placement_errors+1]={id=row.id or row.name,error=tostring(entity)} end
    else
      register(row,placed_entity(surface,force,row))
    end
  end
  if #placement_errors>0 then
    helpers.write_file("robot-rail-placement-errors.json",helpers.table_to_json(placement_errors),false)
    error(("Native placement failed for %d direct entities. First: %s"):format(#placement_errors,placement_errors[1].error))
  end
  connect(surface,force,placed)
  report.stock=stock_entities(surface,placed)
  report.fluids=seed_fluids(surface)
  report.fleet=place_fleet(surface,force)
  place_armor(surface,force)
  local spawn=spec.spawn or force.get_spawn_position(surface)
  assert(surface.can_place_entity{name="character",position=spawn,force=force},"Requested spawn is obstructed")
  force.set_spawn_position(spawn,surface)
  report.spawn=force.get_spawn_position(surface)
  if spec.disableCrashsite then remote.call("freeplay","set_disable_crashsite",true) end
  if spec.skipIntro then remote.call("freeplay","set_skip_intro",true) end
  for _, area in ipairs(spec.reveal or {}) do force.chart(surface,area) end
  force.chart(surface,{{spec.armor.position.x-32,spec.armor.position.y-32},{spec.armor.position.x+32,spec.armor.position.y+32}})
  local tagged_armor=false
  for _, tag in ipairs(spec.tags or {}) do
    local p=tag.position
    force.chart(surface,{{p.x-1,p.y-1},{p.x+1,p.y+1}})
    if same_position(p,spec.armor.position) then tagged_armor=true end
    assert(force.add_chart_tag(surface,tag),"Could not add map label " .. tag.text)
  end
  if not tagged_armor then
    assert(force.add_chart_tag(surface,{position=spec.armor.position,text=spec.armor.label or armor_tag,
      icon={type="item",name=armor_name}}),"Could not add armor crate map label")
  end
  report.armor=read_armor(surface)
  report.researched=spec.researched or {}
  report.enabledRecipes=spec.enabledRecipes or {}
  report.pass=true
  return report
end

local function audit_entity(surface,row)
  local entity=find_exact(surface,row)
  if row.recipe then
    local recipe=entity.get_recipe()
    assert(recipe and recipe.name==row.recipe,"Saved recipe changed at " .. helpers.table_to_json(row.position))
  end
  if row.station then
    assert(entity.backer_name==row.station and entity.trains_limit==row.trainLimit,"Saved station changed " .. row.station)
  end
end

local status_names={}
for name,index in pairs(defines.entity_status) do status_names[index]=name end

local function audit_rails(surface,force)
  local plan=spec.railAudit or {}
  if #plan==0 then return end
  local stops,results={},{}
  for index, row in ipairs(plan) do
    local stop=at_train_stop(surface,row)
    assert(stop.connected_rail and stop.backer_name==row.label,"Disconnected or incorrectly named train stop " .. row.label)
    assert(stop.trains_limit==(row.trainLimit or 1),"Incorrect native train limit at " .. row.label)
    stops[index]=stop
    results[index]={station=stop.backer_name,position=stop.position,rail=stop.connected_rail.position,
      trainLimit=stop.trains_limit,waitingLength=row.waitingLength,wagons=row.wagons}
  end
  local signals=surface.find_entities_filtered{type={"rail-signal","rail-chain-signal"},force=force}
  for _, signal in ipairs(signals) do
    local inactive=signal.type=="rail-signal" and signal.signal_state==defines.signal_state.not_connected
      or signal.type=="rail-chain-signal" and signal.chain_signal_state==defines.chain_signal_state.not_connected
    assert(not inactive,"Disconnected rail signal at " .. helpers.table_to_json(signal.position))
  end
  local verified=0
  local failures={}
  local parked_by_stop={}
  if spec.fleet then
    for _,row in ipairs(spec.fleet.trains) do parked_by_stop[at_train_stop(surface,row.park).unit_number]=row end
  end
  for index, row in ipairs(plan) do
    local rail_stock,routes={},{}
    local built,failure=pcall(function()
      local park=parked_by_stop[stops[index].unit_number]
      local wagon_type=row.fluid and "fluid-wagon" or "cargo-wagon"
      local train=park and parked_train(surface,park)
        or spawn_consist(surface,force,row.railCenter,wagon_type,row.wagons or 4,rail_stock)
      local goals={}
      for i, stop in ipairs(stops) do if i~=index then goals[#goals+1]=stop end end
      if #goals>0 then
        local paths=game.train_manager.request_train_path{type="all-goals-accessible",train=train,goals=goals}
        for i, accessible in ipairs(paths.accessible) do
          if accessible then
            routes[#routes+1]=goals[i].backer_name
            verified=verified+1
          else
            local goal=goals[i]
            failures[#failures+1]=("%s%s → %s%s"):format(row.label,helpers.table_to_json(stops[index].position),
              goal.backer_name,helpers.table_to_json(goal.position))
          end
        end
      end
    end)
    if not built then failures[#failures+1]=row.label .. ": " .. tostring(failure) end
    results[index].reachable=routes
    for _, stock in ipairs(rail_stock) do if stock.valid then stock.destroy() end end
  end
  local expected=#stops*(#stops-1)
  if verified~=expected then failures[#failures+1]=("Found %d of %d directed station routes"):format(verified,expected) end
  return {stations=results,signals=#signals,directedRoutes=verified,expectedDirectedRoutes=expected,
    temporaryTrainWagons="1 locomotive plus declared cargo/fluid wagons",failures=failures}
end

local function audit_power(surface,force)
  if not spec.powerAudit or #spec.powerAudit==0 then return end
  local report={ticks=spec.powerAuditTicks,points={},generators={},boilers={},waterSources={},
    totalSteamPowerWatts=0,poleNetworks={},failures={}}
  local network_power={}
  for _, boiler in ipairs(surface.find_entities_filtered{type="boiler",force=force}) do
    local fuel=boiler.get_fuel_inventory()
    report.boilers[#report.boilers+1]={name=boiler.name,position=boiler.position,status=status_names[boiler.status],
      water=boiler.get_fluid_count("water"),steam=boiler.get_fluid_count("steam"),coal=fuel and fuel.get_item_count("coal")}
  end
  local working_water_sources=0
  for _, pump in ipairs(surface.find_entities_filtered{type="offshore-pump",force=force}) do
    local source_tile=pump.get_fluid_source_tile()
    local source_fluid=pump.get_fluid_source_fluid()
    local output_segments={}
    local seen_segments={}
    for index in ipairs(pump.fluidbox_neighbours) do
      for _, connection in ipairs(pump.get_fluid_box_pipe_connections(index) or {}) do
        if connection.target and connection.target_fluidbox_index then
          local target,box=connection.target,connection.target_fluidbox_index
          local connected,id=pcall(target.get_fluid_segment_id,box)
          if connected and not seen_segments[id] then
            seen_segments[id]=true
            output_segments[#output_segments+1]={id=id,fluid=target.get_fluid_segment_fluid(box),
              extent=target.get_fluid_segment_extent_bounding_box(box)}
          end
        end
      end
    end
    local working=pump.active and source_fluid=="water" and #output_segments>0
    if working then working_water_sources=working_water_sources+1 end
    report.waterSources[#report.waterSources+1]={name=pump.name,position=pump.position,status=status_names[pump.status],
      water=pump.get_fluid_count("water"),active=pump.active,sourceTile=source_tile,
      sourceTileName=source_tile and surface.get_tile(source_tile).name,sourceFluid=source_fluid,
      outputSegments=output_segments,working=working}
  end
  report.workingWaterSources=working_water_sources
  if spec.expectedWorkingWaterSources and working_water_sources~=spec.expectedWorkingWaterSources then
    report.failures[#report.failures+1]=("Expected %d working offshore water sources, found %d")
      :format(spec.expectedWorkingWaterSources,working_water_sources)
  end
  for _, name in ipairs({"steam-engine","steam-turbine"}) do
    for _, entity in ipairs(surface.find_entities_filtered{name=name,force=force}) do
      local network,watts=entity.electric_network_id,60*entity.energy_generated_last_tick
      local steam=entity.get_fluid_count("steam")
      report.generators[#report.generators+1]={name=name,position=entity.position,
        network=network,steam=steam,status=status_names[entity.status],watts=watts}
      report.totalSteamPowerWatts=report.totalSteamPowerWatts+watts
      if network then network_power[network]=(network_power[network] or 0)+watts end
    end
  end
  for _, row in ipairs(spec.powerAudit) do
    local entity=find_exact(surface,row)
    local network=entity.electric_network_id
    local watts=network and network_power[network] or 0
    report.points[#report.points+1]={name=entity.name,position=entity.position,network=network,
      steamPowerWatts=watts,status=status_names[entity.status]}
    if row.requireGeneration and watts<=0 then
      report.failures[#report.failures+1]="No steam generation at " .. helpers.table_to_json(entity.position)
    end
  end
  local poles={}
  for _, pole in ipairs(surface.find_entities_filtered{type="electric-pole",force=force}) do
    local network=pole.electric_network_id
    if network then poles[network]=(poles[network] or 0)+1 end
  end
  for network,count in pairs(poles) do
    report.poleNetworks[#report.poleNetworks+1]={id=network,poles=count,steamPowerWatts=network_power[network] or 0}
  end
  table.sort(report.poleNetworks,function(a,b) return a.id<b.id end)
  if spec.expectedPowerNetworks and #report.poleNetworks~=spec.expectedPowerNetworks then
    report.failures[#report.failures+1]=("Expected %d electric networks, found %d"):format(spec.expectedPowerNetworks,#report.poleNetworks)
  end
  return report
end

local function audit_logistics(surface,force,check_stock)
  local plan=spec.logisticsAudit
  if not plan then return end
  local seen,network={},nil
  local all_ports=surface.find_entities_filtered{name="roboport",force=force}
  assert(#all_ports==#plan.roboports,("Expected %d roboports, found %d"):format(#plan.roboports,#all_ports))
  for _, row in ipairs(plan.roboports) do
    local entity=find_exact(surface,{name="roboport",position=row.position or row})
    assert(not seen[entity.unit_number],"Repeated roboport location")
    seen[entity.unit_number]=true
    local current=assert(entity.logistic_network,"Roboport has no native network at " .. helpers.table_to_json(entity.position))
    network=network or current
    assert(network==current,"A roboport is outside the single logistics network")
  end
  assert(network,"Logistics audit needs at least one connected roboport")
  local all_chests=surface.find_entities_filtered{type="logistic-container",force=force}
  for _, entity in ipairs(all_chests) do
    assert(entity.logistic_network==network,
      ("Logistics chest %s at %s is outside the single network"):format(entity.name,helpers.table_to_json(entity.position)))
  end
  local pickup={}
  for _, row in ipairs(plan.pickup or {}) do
    local chest=find_exact(surface,{type="logistic-container",position=row.position})
    local item={name=row.item,quality=row.quality or "normal"}
    local chest_count=chest.get_inventory(defines.inventory.chest).get_item_count(item)
    local network_count=network.get_item_count(item,"providers")
    if check_stock then
      assert(chest_count>0 and network_count>0,"Pickup stock is unavailable to provider network for " .. row.item)
    end
    pickup[#pickup+1]={item=row.item,position=chest.position,count=chest_count,providerNetworkCount=network_count}
  end
  return {networks=1,roboports=#all_ports,logisticContainers=#all_chests,pickup=pickup,
    allLogisticRobots=network.all_logistic_robots,availableLogisticRobots=network.available_logistic_robots,
    allConstructionRobots=network.all_construction_robots}
end

local belt_types={"transport-belt","underground-belt","splitter","loader","loader-1x1"}
local fluid_types={"pipe","pipe-to-ground","storage-tank","pump","offshore-pump","mining-drill","boiler","generator","assembling-machine"}

local function material_endpoint(surface,port)
  local position=port.position
  local types=port.medium=="belt" and belt_types or fluid_types
  for _, entity in ipairs(surface.find_entities_filtered{type=types,position=position,radius=0.55}) do
    local dx,dy=entity.position.x-position.x,entity.position.y-position.y
    if dx==0 and dy==0 then return entity end
    if entity.type=="splitter" and entity.direction==port.direction then
      local step=travel[port.direction]
      if step and dx*step[1]+dy*step[2]==0 and math.abs(dx)+math.abs(dy)==0.5 then return entity end
    end
  end
  error("Missing native material port " .. helpers.table_to_json(position))
end

local function belt_route_length(source,destination)
  local pending,visited={{entity=source,distance=0}},{}
  visited[source.unit_number]=true
  local function add(entity,distance)
    if entity and not visited[entity.unit_number] then
      visited[entity.unit_number]=true
      pending[#pending+1]={entity=entity,distance=distance}
    end
  end
  local cursor=1
  while cursor<=#pending do
    local node=pending[cursor]
    local entity=node.entity
    if entity==destination then return node.distance end
    for _, next_entity in ipairs(entity.belt_neighbours.outputs) do add(next_entity,node.distance+1) end
    if entity.type=="underground-belt" and entity.belt_to_ground_type=="input" then
      add(entity.underground_belt_neighbour,node.distance+1)
    end
    cursor=cursor+1
  end
end

local function fluid_route_length(source,destination)
  local pending,visited={},{}
  local function add(entity,box,distance)
    local p=entity.position
    local id=(entity.unit_number or entity.name .. "@" .. p.x .. "," .. p.y) .. ":" .. box
    if not visited[id] then
      visited[id]=true
      pending[#pending+1]={entity=entity,box=box,distance=distance}
    end
  end
  for box in ipairs(source.fluidbox_neighbours) do add(source,box,0) end
  local cursor=1
  while cursor<=#pending do
    local node=pending[cursor]
    local entity,box=node.entity,node.box
    if entity==destination then return node.distance end
    local has_input=false
    for _, connection in ipairs(entity.get_fluid_box_pipe_connections(box) or {}) do
      if connection.flow_direction=="input" then has_input=true end
      if connection.target and connection.flow_direction~="input" then
        add(connection.target,connection.target_fluidbox_index,node.distance+1)
      end
    end
    if entity.type=="pump" and has_input then
      for other in ipairs(entity.fluidbox_neighbours) do
        if other~=box then
          for _, connection in ipairs(entity.get_fluid_box_pipe_connections(other) or {}) do
            if connection.flow_direction=="output" then add(entity,other,node.distance+1); break end
          end
        end
      end
    end
    cursor=cursor+1
  end
end

local function audit_material(surface)
  if not spec.materialAudit then return end
  local result,failures={belt=0,pipe=0,links={}},{ }
  for _, row in ipairs(spec.materialAudit) do
    local medium=row.source.medium
    local audited=medium=="belt" and belt_route_length or fluid_route_length
    local ok,value=pcall(function()
      local input,output=material_endpoint(surface,row.source),material_endpoint(surface,row.destination)
      return audited(input,output)
    end)
    local length=ok and value or nil
    result.links[#result.links+1]={title=row.title,source=row.source.position,destination=row.destination.position,
      medium=medium,connected=length~=nil,nativeSteps=length,error=not ok and tostring(value) or nil}
    if length then result[medium]=result[medium]+1
    else failures[#failures+1]=(row.title or medium) .. " from " .. helpers.table_to_json(row.source.position) ..
      " to " .. helpers.table_to_json(row.destination.position) .. (not ok and " (" .. tostring(value) .. ")" or "") end
  end
  result.failures=failures
  return result
end

local function audit_section(report,issues,name,callback,...)
  local success,value=pcall(callback,...)
  if not success then
    issues[#issues+1]=name .. ": " .. tostring(value)
  elseif value and value.failures and #value.failures>0 then
    issues[#issues+1]=name .. ": " .. table.concat(value.failures,", ")
  end
  if success then report[name]=value end
end

local function audit_at_load()
  local surface,force=game.surfaces.nauvis,game.forces.player
  local report,issues={},{}
  local rolling_stock={type=rolling_stock_types,force=force}
  report.rollingStock=surface.count_entities_filtered(rolling_stock)
  if spec.logisticsAudit and not spec.fleet and report.rollingStock~=0 then issues[#issues+1]="Unexpected rolling stock was saved" end
  audit_section(report,issues,"fluidsAtLoad",read_fluids,surface)
  audit_section(report,issues,"logistics",audit_logistics,surface,force,true)
  audit_section(report,issues,"fleet",audit_fleet,surface,force)
  audit_section(report,issues,"rail",audit_rails,surface,force)
  if surface.count_entities_filtered(rolling_stock)~=report.rollingStock then
    issues[#issues+1]="Temporary audit train remained in the audit copy"
  end
  return report,issues
end

local audit_report
local function audit(initial,issues)
  local surface,force,report=read_world()
  audit_report=report
  assert(not game.surfaces[calibration_name],"Temporary calibration surface was saved")
  assert(same_position(force.get_spawn_position(surface),spec.spawn),"Player spawn did not survive reload")
  report.spawn=force.get_spawn_position(surface)
  report.armor=read_armor(surface)
  report.researched=spec.researched or {}
  for _, name in ipairs(report.researched) do
    assert(force.technologies[name] and force.technologies[name].researched,"Saved technology did not persist: " .. name)
  end
  report.enabledRecipes=spec.enabledRecipes or {}
  for _, name in ipairs(report.enabledRecipes) do
    assert(force.recipes[name] and force.recipes[name].enabled,"Saved recipe unlock did not persist: " .. name)
  end
  local count=0
  for _, asset in ipairs(spec.blueprints or {}) do
    for _, row in ipairs(asset.entities) do audit_entity(surface,row); count=count+1 end
  end
  for _, row in ipairs(spec.entities or {}) do audit_entity(surface,row); count=count+1 end
  report.worldWiresVerified=0
  for _, wire in ipairs(spec.worldWires or {}) do
    local start,stop=wire_connectors(find_exact(surface,wire.from),find_exact(surface,wire.to),wire)
    assert(start and stop and start.is_connected_to(stop),"Saved cross-group wire did not persist")
    report.worldWiresVerified=report.worldWiresVerified+1
  end
  report.rail=initial.rail
  report.logistics=initial.logistics
  report.fleet=initial.fleet
  report.rollingStock=initial.rollingStock
  report.rollingStockAfterSimulation=surface.count_entities_filtered{type=rolling_stock_types,force=force}
  if spec.logisticsAudit and not spec.fleet and report.rollingStockAfterSimulation~=0 then
    issues[#issues+1]="Unexpected simulated rolling stock"
  end
  audit_section(report,issues,"fleetAfterSimulation",audit_fleet,surface,force)
  report.fluidsAtLoad=initial.fluidsAtLoad
  audit_section(report,issues,"fluidsAfterSimulation",read_fluids,surface)
  audit_section(report,issues,"power",audit_power,surface,force)
  audit_section(report,issues,"logisticsAfterSimulation",audit_logistics,surface,force,false)
  audit_section(report,issues,"material",audit_material,surface)
  assert(#issues==0,table.concat(issues," | "))
  report.verifiedEntities=count+1
  report.pass=true
  return report
end

if fixture.mode=="placement-library" then
  return {place_blueprint=place_blueprint, find_exact=find_exact, at_train_stop=at_train_stop,
    spawn_consist=spawn_consist, connect_one=connect_one, schedule_interrupts=schedule_interrupts,
    calibration_name=calibration_name}
end

local build_report,audit_earliest_tick,audit_initial,audit_issues
local function tick(event)
  if fixture.mode=="audit" then
    if not audit_earliest_tick then
      audit_earliest_tick=event.tick+(spec.powerAuditTicks or 0)
      local checked,initial,issues=pcall(audit_at_load)
      if not checked then
        helpers.write_file("robot-rail-audit.json",helpers.table_to_json{pass=false,error=tostring(initial)},false)
        script.finish_test(false)
        return
      end
      audit_initial,audit_issues=initial,issues
    end
    if event.tick<audit_earliest_tick then return end
    local ok,result=pcall(audit,audit_initial,audit_issues)
    if not ok then
      local partial=audit_report or {}
      partial.pass=false
      partial.error=tostring(result)
      result=partial
    end
    helpers.write_file("robot-rail-audit.json",helpers.table_to_json(result),false)
    script.finish_test(ok)
    return
  end
  if storage.robot_rail_start_built then return end
  if not build_report then
    local ok,result=pcall(build)
    if not ok then
      helpers.write_file("robot-rail-build.json",helpers.table_to_json{pass=false,error=tostring(result)},false)
      error(result)
    end
    build_report=result
    local calibration=game.surfaces[calibration_name]
    if calibration then assert(game.delete_surface(calibration),"Cannot remove the calibration surface") end
  end
  if game.surfaces[calibration_name] then return end
  storage.robot_rail_start_built=true
  helpers.write_file("robot-rail-build.json",helpers.table_to_json(build_report),false)
  game.server_save(fixture.saveName)
end

handler.add_lib{events={[defines.events.on_tick]=tick}}
