local function survey()
  local surface = game.surfaces.nauvis
  local x1, y1, x2, y2 = -1008, -720, 1008, 912
  surface.request_to_generate_chunks({0,0},33)
  surface.force_generate_chunk_requests()

  local ores = {}
  local names = {"iron-ore","copper-ore","coal","stone","crude-oil"}
  for _, name in ipairs(names) do ores[name]={} end
  for _, e in pairs(surface.find_entities_filtered{area={{x1,y1},{x2,y2}},name=names}) do
    local list = ores[e.name]
    list[#list+1] = {e.position.x,e.position.y,e.amount}
  end

  local scale, rows = 4, {}
  for y=y1,y2-1,scale do
    local row = {}
    for x=x1,x2-1,scale do
      local tile=surface.get_tile(x,y)
      row[#row+1]=tile.collides_with("water_tile") and "~" or "."
    end
    rows[#rows+1]=table.concat(row)
  end

  local shores, seen = {}, {}
  local steps = {{0,-1,0},{1,0,4},{0,1,8},{-1,0,12}}
  for y=y1+4,y2-5,4 do
    for x=x1+4,x2-5,4 do
      local wet = surface.get_tile(x,y).collides_with("water_tile")
      if not wet then
        for _, step in ipairs(steps) do
          if surface.get_tile(x+step[1]*4,y+step[2]*4).collides_with("water_tile") then
            for dy=-2,2 do
              for dx=-2,2 do
                local px, py = x+dx+0.5,y+dy+0.5
                local key = px..","..py..","..step[3]
                if not seen[key] then
                  seen[key] = true
                  local source = surface.get_tile(math.floor(px)+step[1],math.floor(py)+step[2])
                  local fluid = source.prototype.fluid
                  if fluid and fluid.name=="water"
                      and surface.can_place_entity{name="offshore-pump",position={px,py},direction=step[3],force="player"} then
                    shores[#shores+1] = {x=px,y=py,direction=step[3],sourceTile=source.name}
                  end
                end
              end
            end
          end
        end
      end
    end
  end

  return {
    pass=true,seed=surface.map_gen_settings.seed,peaceful=surface.peaceful_mode,
    raster={minX=x1,minY=y1,spacing=scale,rows=rows}, ores=ores, shores=shores
  }
end

script.on_nth_tick(1,function()
  local ok, result=pcall(survey)
  local payload=ok and result or {pass=false,error=tostring(result)}
  helpers.write_file("nauvis-survey.json",helpers.table_to_json(payload),false)
  script.finish_test(ok)
end)
