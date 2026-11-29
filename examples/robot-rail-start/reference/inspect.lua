local function find_cardinal_turn(track_entities)
  local front, back = defines.rail_direction.front, defines.rail_direction.back
  local choices = {defines.rail_connection_direction.left,defines.rail_connection_direction.straight,
    defines.rail_connection_direction.right}
  local function follow(node, outgoing, anchor, path)
    if #path > 9 then return end
    for _, choice in ipairs(choices) do
      local other, incoming = node.get_connected_rail{rail_direction=outgoing,rail_connection_direction=choice}
      if other then
        local p, a = other.position, anchor.position
        if p.x>=node.position.x and p.y>=node.position.y and p.x>a.x and p.x<a.x+20 and p.y<a.y+20 then
          path[#path+1] = {name=other.name,x=p.x-a.x,y=p.y-a.y,direction=other.direction}
          if other.name=="straight-rail" then
            if p.y>a.y and other.direction%8==0 then return path end
          else
            local result = follow(other, incoming==front and back or front, anchor, path)
            if result then return result end
          end
          path[#path]=nil
        end
      end
    end
  end
  for _, rail in ipairs(track_entities) do
    if rail.name=="straight-rail" and rail.direction%8==4 then
      local result = follow(rail,front,rail,{}) or follow(rail,back,rail,{})
      if result then return result end
    end
  end
end

local function inspect()
  local surface = game.surfaces.nauvis
  local force = game.forces.player
  local stops, tags, chests, tracks = {}, {}, {}, {}
  for _, e in pairs(surface.find_entities_filtered{type="train-stop"}) do
    stops[#stops+1] = {name=e.backer_name,position=e.position,direction=e.direction}
  end
  table.sort(stops, function(a,b) return a.name < b.name end)
  for _, tag in pairs(force.find_chart_tags(surface)) do
    tags[#tags+1] = {text=tag.text,position=tag.position}
  end
  for _, entity in pairs(surface.find_entities_filtered{type="logistic-container",force=force}) do
    chests[entity.name] = (chests[entity.name] or 0)+1
  end
  local track_types = {"straight-rail","curved-rail-a","curved-rail-b","half-diagonal-rail",
    "legacy-straight-rail","legacy-curved-rail"}
  local track_entities = surface.find_entities_filtered{type=track_types,force=force}
  for _, entity in pairs(track_entities) do
    tracks[#tracks+1] = {name=entity.name,position=entity.position,direction=entity.direction}
  end
  local factories, studied = {}, {}
  local fluidDocks = {}
  for _, stop in ipairs(stops) do
    if stop.direction==4 and (stop.name:find("水") or stop.name:find("油")) then
      local p = stop.position
      local pumps, tanks = {}, {}
      for _, e in pairs(surface.find_entities_filtered{area={{p.x-60,p.y-1},{p.x+3,p.y+12}},
          type={"pump","storage-tank"}}) do
        local list = e.type=="pump" and pumps or tanks
        list[#list+1]={x=e.position.x-p.x,y=e.position.y-p.y,direction=e.direction}
      end
      if #pumps>0 then fluidDocks[#fluidDocks+1]={name=stop.name,pumps=pumps,tanks=tanks} end
    end
  end
  for _, e in pairs(surface.find_entities_filtered{type={"assembling-machine","furnace"},force=force}) do
    local recipe = e.get_recipe()
    if recipe then factories[recipe.name] = (factories[recipe.name] or 0)+1 end
  end
  for name, tech in pairs(force.technologies) do
    if tech.researched then studied[#studied+1] = name end
  end
  table.sort(studied)
  local report = {
    pass=true, engine=script.active_mods.base, seed=surface.map_gen_settings.seed, spawn=force.get_spawn_position(surface),
    peaceful=surface.peaceful_mode, stops=stops, chartTags=tags, logistics=chests,
    roboports=surface.count_entities_filtered{type="roboport",force=force},
    tracks=tracks, recipes=factories, studied=studied, cardinalTurn=find_cardinal_turn(track_entities),fluidDocks=fluidDocks,
  }
  helpers.write_file("reference-layout.json",helpers.table_to_json(report),false)
end

script.on_nth_tick(1,function()
  local ok, message = pcall(inspect)
  if not ok then helpers.write_file("reference-layout.json",helpers.table_to_json({pass=false,error=message}),false) end
  script.finish_test(ok)
end)
