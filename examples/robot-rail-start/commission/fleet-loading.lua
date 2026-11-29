local loading={}

local function chest_inventory(surface,point)
  local chest=assert(surface.find_entity("steel-chest",point),"Missing source station chest at " .. helpers.table_to_json(point))
  return chest.get_inventory(defines.inventory.chest)
end

function loading.prepare(surface,stops,options)
  local report={stations=0,chestsCapped=0,stacksPerUpstreamChest=options.loadingStacks,steamReserveAdded=0}
  for _,stop in ipairs(stops) do
    if stop.mode=="load" and stop.item and not stop.fluid then
      assert(#stop.buffers==24 and stop.wagons==4,"Expected four six-chest loading bays at " .. stop.label)
      report.stations=report.stations+1
      for wagon=2,4,2 do
        for slot=(wagon-1)*6+1,wagon*6 do
          local inventory=chest_inventory(surface,stop.buffers[slot])
          local bar=options.loadingStacks+1
          if inventory.get_bar()>bar then inventory.set_bar(bar); report.chestsCapped=report.chestsCapped+1 end
        end
      end
    end
    if stop.district=="steam-power" and stop.mode=="unload" and stop.item=="coal" and options.steamReserve then
      local per_chest=math.floor(options.steamReserve/#stop.buffers)
      local leftover=options.steamReserve-per_chest*#stop.buffers
      local total=0
      for slot,position in ipairs(stop.buffers) do
        local inventory=chest_inventory(surface,position)
        local existing=inventory.get_item_count("coal")
        local addition=math.max(0,per_chest+(slot<=leftover and 1 or 0)-existing)
        if addition>0 then
          assert(inventory.insert{name="coal",count=addition}==addition,"Steam coal reserve does not fit at " .. helpers.table_to_json(position))
          report.steamReserveAdded=report.steamReserveAdded+addition
        end
        total=total+inventory.get_item_count("coal")
      end
      report.steamReserveAfter=total
    end
  end
  if options.steamReserve then assert(report.steamReserveAfter,"Steam coal reserve station was not found") end
  return report
end

function loading.steam_coal(surface,stops)
  for _,stop in ipairs(stops) do
    if stop.district=="steam-power" and stop.mode=="unload" and stop.item=="coal" then
      local total=0
      for _,point in ipairs(stop.buffers) do total=total+chest_inventory(surface,point).get_item_count("coal") end
      return total
    end
  end
end

return loading
