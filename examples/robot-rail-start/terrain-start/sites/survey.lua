local fixture = helpers.json_to_table(require("rail_start_fixture"))
local ores = {"iron-ore", "copper-ore", "coal", "stone", "uranium-ore", "crude-oil"}
local cardinal = {{0,-1,0},{1,0,4},{0,1,8},{-1,0,12}}

local function raster(surface, bounds)
  local rows = {}
  for y = bounds.top, bounds.bottom - 1 do
    local cells = {}
    for x = bounds.left, bounds.right - 1 do
      cells[#cells+1] = surface.get_tile(x,y).collides_with("water_tile") and "~" or "."
    end
    rows[#rows+1] = table.concat(cells)
  end
  return rows
end

local function shore_points(surface, bounds, rows, force)
  local candidates = {}
  local function water(x,y)
    return string.byte(rows[y-bounds.top+1], x-bounds.left+1) == 126
  end
  for y = bounds.top + 3, bounds.bottom - 4 do
    for x = bounds.left + 3, bounds.right - 4 do
      if not water(x,y) and (x+y)%3 == 0 then
        for _, side in ipairs(cardinal) do
          if water(x+side[1],y+side[2]) then
            local px,py=x+0.5,y+0.5
            local tile=surface.get_tile(x+side[1],y+side[2])
            local fluid=tile.prototype.fluid
            if fluid and fluid.name=="water" and surface.can_place_entity{
              name="offshore-pump",position={px,py},direction=side[3],force=force
            } then
              candidates[#candidates+1]={x=px,y=py,direction=side[3],sourceTile=tile.name}
            end
          end
        end
      end
    end
  end
  return candidates
end

local function survey(tick)
  local surface = assert(game.surfaces[fixture.surface],"Survey surface missing")
  local force = assert(game.forces.player,"Survey force missing")
  local bounds = fixture.bounds
  local area = {{bounds.left,bounds.top},{bounds.right,bounds.bottom}}
  for y = math.floor(bounds.top/32), math.floor((bounds.bottom-1)/32) do
    for x = math.floor(bounds.left/32), math.floor((bounds.right-1)/32) do
      if not surface.is_chunk_generated{x=x,y=y} then
        surface.request_to_generate_chunks({x=x*32+16,y=y*32+16},0)
      end
    end
  end
  surface.force_generate_chunk_requests()
  local deposits = {}
  for _, name in ipairs(ores) do deposits[name] = {} end
  for _, entity in pairs(surface.find_entities_filtered{area=area,type="resource",name=ores}) do
    local a = deposits[entity.name]
    a[#a+1] = {entity.position.x,entity.position.y,entity.amount}
  end
  local cliffs, buildings = {}, {}
  for _, entity in pairs(surface.find_entities_filtered{area=area,type="cliff"}) do
    local x,y=entity.position.x,entity.position.y
    local b=entity.bounding_box
    cliffs[#cliffs+1]={x,y,entity.direction,b.left_top.x,b.left_top.y,b.right_bottom.x,b.right_bottom.y}
  end
  if fixture.played then
    for _, entity in pairs(surface.find_entities_filtered{area=area,force=force}) do
      buildings[#buildings+1]={entity.name,entity.position.x,entity.position.y,entity.direction}
    end
  end
  local rows = raster(surface,bounds)
  return {
    pass=true, seed=surface.map_gen_settings.seed, version=script.active_mods.base,
    played=fixture.played, tick=tick, bounds=bounds, waterRows=rows, cliffs=cliffs,
    ores=deposits, structures=buildings, shores=shore_points(surface,bounds,rows,force),
  }
end

require("event_handler").add_lib{events={[defines.events.on_tick]=function(event)
  local ok,result=pcall(survey,event.tick)
  helpers.write_file("terrain-survey.json",helpers.table_to_json(ok and result or {pass=false,error=tostring(result)}),false)
  script.finish_test(ok)
end}}
