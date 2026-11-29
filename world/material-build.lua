local function overlaps(box, area)
  if not box or not area then return false end
  local l, t, r, b = box.left_top.x, box.left_top.y, box.right_bottom.x, box.right_bottom.y
  if box.orientation then
    local angle = box.orientation * math.pi * 2
    local x, y = (l + r) / 2, (t + b) / 2
    local w = math.abs(math.cos(angle)) * (r - l) / 2 + math.abs(math.sin(angle)) * (b - t) / 2
    local h = math.abs(math.sin(angle)) * (r - l) / 2 + math.abs(math.cos(angle)) * (b - t) / 2
    l, t, r, b = x - w, y - h, x + w, y + h
  end
  return l <= area[3] and r >= area[1] and t <= area[4] and b >= area[2]
end

local rocks = {["big-rock"] = true, ["huge-rock"] = true, ["big-sand-rock"] = true}
local rails = {["straight-rail"] = true, ["curved-rail-a"] = true, ["curved-rail-b"] = true,
  ["half-diagonal-rail"] = true, ["legacy-straight-rail"] = true, ["legacy-curved-rail"] = true}

local function natural_blockers(surface, ghost, protected_area)
  local found, seen = {}, {}
  local layers = ghost.ghost_prototype.collision_mask.layers
  for _, box in ipairs{ghost.bounding_box, ghost.secondary_bounding_box} do
    if layers.water_tile and #surface.find_tiles_filtered{area = box, collision_mask = {"water_tile"}, limit = 1} > 0 then
      return
    end
    for _, entity in ipairs(surface.find_entities_filtered{area = box}) do
      local kind = entity.type
      if kind == "cliff" or (kind == "resource" and rails[ghost.ghost_type]) then return end
      if kind ~= "entity-ghost" and kind ~= "tile-ghost"
          and not (rails[kind] and rails[ghost.ghost_type] and entity.force == ghost.force) then
        for layer in pairs(entity.prototype.collision_mask.layers) do
          if layers[layer] then
            local rock = kind == "simple-entity" and rocks[entity.name]
            if not (kind == "tree" or rock) or entity.force.name ~= "neutral" or not entity.minable
                or overlaps(entity.bounding_box, protected_area) then return end
            local p = entity.position
            local key = entity.name .. ":" .. p.x .. ":" .. p.y
            if not seen[key] then
              seen[key] = true
              found[#found+1] = {entity = entity, kind = rock and "rock" or "tree"}
            end
            break
          end
        end
      end
    end
  end
  if #found > 0 then return found end
end

local function spill_loot(surface, position, inventory)
  if not inventory.is_empty() then
    local spot = position
    for _, offset in ipairs{{6, 0}, {-6, 0}, {0, 6}, {0, -6}, {6, 6}, {-6, -6}} do
      local x, y = position.x + offset[1], position.y + offset[2]
      if not surface.get_tile(x, y).collides_with("water_tile")
          and surface.count_entities_filtered{area = {{x-1, y-1}, {x+1, y+1}}, type = "entity-ghost", limit = 1} == 0 then
        spot = {x, y}
        break
      end
    end
    surface.spill_inventory{position = spot, inventory = inventory, allow_belts = false, drop_full_stack = true}
  end
  inventory.destroy()
end

local function inventory_sources(surface, force, order, receipt)
  local a = order.sourceArea
  local area = {{a[1], a[2]}, {a[3], a[4]}}
  local automated = {}
  local function mark(entity)
    if entity and entity.unit_number then automated[entity.unit_number] = true end
  end
  local machines = surface.find_entities_filtered{
    area = {{a[1]-4, a[2]-4}, {a[3]+4, a[4]+4}}, type = {"inserter", "loader", "loader-1x1"}
  }
  for _, entity in ipairs(machines) do
    if entity.type == "inserter" then
      mark(entity.pickup_target)
      mark(entity.drop_target)
    else
      mark(entity.loader_container)
    end
  end

  local inventory_ids = defines.inventory
  local cargo = {car = inventory_ids.car_trunk, ["spider-vehicle"] = inventory_ids.spider_trunk,
    ["cargo-wagon"] = inventory_ids.cargo_wagon}
  local kinds = {"container", "logistic-container"}
  if order.vehicles then
    for kind in pairs(cargo) do kinds[#kinds+1] = kind end
  end

  local sources = {}
  local function add(inventory, rank, kind, id, cap)
    if inventory and inventory.valid then
      sources[#sources+1] = {inventory = inventory, rank = rank, kind = kind, id = id, cap = cap, known = {}}
    end
  end
  for _, entity in ipairs(surface.find_entities_filtered{area = area, force = force, type = kinds}) do
    local p = entity.position
    if p.x >= a[1] and p.x <= a[3] and p.y >= a[2] and p.y <= a[4]
        and not entity.to_be_deconstructed(force) then
      if cargo[entity.type] then
        add(entity.get_inventory(cargo[entity.type]), 4, "vehicle", entity.unit_number)
      elseif entity.type == "logistic-container" then
        add(entity.get_inventory(inventory_ids.chest), 3, "logistic", entity.unit_number)
      elseif not automated[entity.unit_number] then
        add(entity.get_inventory(inventory_ids.chest), 1, "ordinary", entity.unit_number)
      elseif order.includeAutomated then
        add(entity.get_inventory(inventory_ids.chest), 2, "automatedOrdinary", entity.unit_number)
      end
    end
  end
  if order.backpack then
    local player = assert(game.get_player(order.backpack.name), "Authorized backpack player not found")
    assert(player.connected and player.force == force and player.character and player.character.surface == surface,
      "Authorized backpack player must be online on the target surface and force")
    add(player.get_main_inventory(), 5, "backpack", player.index, order.backpack.limit - (receipt.backpackSpent or 0))
  end
  table.sort(sources, function(a, b) return a.rank < b.rank or (a.rank == b.rank and a.id < b.id) end)
  return sources
end

local function increment(map, key, count)
  map[key] = (map[key] or 0) + count
end

local function allocate(sources, item, label)
  local remaining = item.count
  local parts = {}
  for _, source in ipairs(sources) do
    if source.known[label] == nil then source.known[label] = source.inventory.get_item_count(item) end
    local count = math.min(remaining, source.known[label], source.cap or remaining)
    if count > 0 then
      parts[#parts+1] = {source = source, count = count}
      remaining = remaining - count
      if remaining == 0 then return parts end
    end
  end
end

local function revive(ghost, material, parts)
  local ok, built = pcall(function()
    for _, part in ipairs(parts) do
      part.removed = part.source.inventory.remove{name = material.name, quality = material.quality, count = part.count}
      assert(part.removed == part.count, "Source changed while charging")
    end
    local _, made = ghost.silent_revive{raise_revive = false}
    return made
  end)
  if ok and built and built.valid then return true end

  local complete = true
  for _, part in ipairs(parts) do
    if (part.removed or 0) > 0 then
      local refunded, returned = pcall(part.source.inventory.insert,
        {name = material.name, quality = material.quality, count = part.removed})
      complete = refunded and returned == part.removed and complete
    end
  end
  assert(complete, "Refund incomplete; inspect the source and world before retrying")
  return false
end

return function(order, receipt, first, last, apply)
  local surface = assert(game.get_surface(order.surface), "Surface not found")
  local force = assert(game.forces[order.force], "Force not found")
  assert(game.is_multiplayer() and surface.index == order.surfaceIndex and force.index == order.forceIndex
    and (surface.map_gen_settings.seed or 0) == order.seed, "Target world changed")

  local sources = inventory_sources(surface, force, order, receipt)
  local result = {tick = game.tick, counts = {}, need = {}, unfunded = {}, bySource = {}, sourceCount = {}, cleared = {}}
  for _, source in ipairs(sources) do increment(result.sourceCount, source.kind, 1) end

  local players = {}
  if order.playerClearance then
    for _, player in ipairs(game.connected_players) do
      if player.surface == surface then players[#players+1] = player.position end
      if player.character and player.character.surface == surface then
        players[#players+1] = player.character.position
      end
    end
  end

  local function handle(index)
    local row = order.rows[index]
    local name, x, y, direction, quality = table.unpack(row)
    local target = {position = {x, y}, radius = 0.01, force = force}
    local ghost
    for _, entity in ipairs(surface.find_entities_filtered{position = target.position, radius = target.radius,
        force = force, type = "entity-ghost", ghost_name = name}) do
      if entity.position.x == x and entity.position.y == y and entity.direction == direction
          and entity.quality.name == quality then
        ghost = entity
        break
      end
    end
    if not ghost then
      target.name = name
      for _, entity in ipairs(surface.find_entities_filtered(target)) do
        if entity.position.x == x and entity.position.y == y and entity.direction == direction
            and entity.quality.name == quality then return "alreadyBuilt" end
      end
      return "missingGhost"
    end
    if receipt.done[index] then return "previouslyPaid" end
    if overlaps(ghost.bounding_box, order.protectedArea) or overlaps(ghost.secondary_bounding_box, order.protectedArea) then
      return "protected"
    end
    for _, p in ipairs(players) do
      if (p.x-x)^2 + (p.y-y)^2 <= order.playerClearance^2 then return "nearPlayer" end
    end

    local items = ghost.ghost_prototype.items_to_place_this
    if not items or #items ~= 1 then return "unsupported" end
    local item_type = prototypes.item[items[1].name].type
    if item_type ~= "item" and item_type ~= "rail-planner" then return "unsupported" end
    local material = {name = items[1].name, count = items[1].count, quality = quality}
    local label = quality == "normal" and material.name or material.name .. "@" .. quality
    increment(result.need, label, material.count)
    local check = {name = name, position = target.position, direction = direction, force = force,
      build_check_type = defines.build_check_type.ghost_revive}
    local blockers
    if not surface.can_place_entity(check) then
      blockers = order.clearNatural and natural_blockers(surface, ghost, order.protectedArea)
      if not blockers then return "blocked" end
    end

    local parts = allocate(sources, material, label)
    if not parts then
      increment(result.unfunded, label, material.count)
      return "shortOfStock"
    end
    local loot
    if apply and blockers then
      loot = game.create_inventory(32)
      receipt.cleared = receipt.cleared or {}
      for _, blocker in ipairs(blockers) do
        if not blocker.entity.mine{inventory = loot, raise_destroyed = false} then break end
        increment(result.cleared, blocker.kind, 1)
        increment(receipt.cleared, blocker.kind, 1)
        if surface.can_place_entity(check) then break end
      end
      if not surface.can_place_entity(check) then
        spill_loot(surface, {x = x, y = y}, loot)
        return "blocked"
      end
    end
    if apply and not revive(ghost, material, parts) then
      if loot then spill_loot(surface, {x = x, y = y}, loot) end
      return "engineRejected"
    end
    if apply then receipt.done[index] = true end
    for _, part in ipairs(parts) do
      local source = part.source
      source.known[label] = source.known[label] - part.count
      if source.cap then source.cap = source.cap - part.count end
      result.bySource[source.kind] = result.bySource[source.kind] or {}
      increment(result.bySource[source.kind], label, part.count)
      if apply then
        receipt.charged[source.kind] = receipt.charged[source.kind] or {}
        increment(receipt.charged[source.kind], label, part.count)
        if source.kind == "backpack" then receipt.backpackSpent = (receipt.backpackSpent or 0) + part.count end
      end
    end
    if loot then spill_loot(surface, {x = x, y = y}, loot) end
    return apply and "built" or blockers and "readyAfterClearance" or "ready"
  end

  for index = first, last do increment(result.counts, handle(index), 1) end
  return result
end
