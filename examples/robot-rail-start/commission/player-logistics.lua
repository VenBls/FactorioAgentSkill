local profile = {}
local storage_key = "robot_rail_start_personal_logistics"
local requester_index = defines.logistic_member_index.character_requester

local function integer_count(value)
  return type(value) == "number" and value >= 0 and value <= 2147483647 and value % 1 == 0
end

local function validate(plan)
  assert(type(plan) == "table" and type(plan.sections) == "table" and #plan.sections > 0,
    "Personal logistics plan must contain a section list")
  assert(plan.targetPlayerName == nil or (type(plan.targetPlayerName) == "string" and #plan.targetPlayerName > 0),
    "targetPlayerName must be an exact, nonempty player name")
  local used_names, used_items = {}, {}
  for _, category in ipairs(plan.sections) do
    assert(type(category.name) == "string" and #category.name > 0 and not used_names[category.name],
      "Personal logistics needs distinct section names")
    used_names[category.name] = true
    assert(category.enabled == nil or type(category.enabled) == "boolean", "Section enabled must be a boolean")
    assert(type(category.filters) == "table" and #category.filters > 0, "Empty personal logistics section " .. category.name)
    for _, rule in ipairs(category.filters) do
      local quality = rule.quality or "normal"
      assert(type(rule.item) == "string" and #rule.item > 0, "A logistics filter needs an item prototype name")
      assert(type(quality) == "string" and #quality > 0, "A logistics filter needs an exact quality")
      assert(integer_count(rule.min) and integer_count(rule.max) and rule.min <= rule.max,
        "Personal logistics needs finite min/max for " .. rule.item)
      local key = rule.item .. "/" .. quality
      assert(not used_items[key], "Conflicting personal limits for " .. key)
      used_items[key] = true
    end
  end
end

local function new_group_name(force, requested)
  if not force.get_logistic_group(requested) then return requested end
  for number = 2, 99 do
    local alternate = requested .. "（开局 " .. number .. "）"
    if not force.get_logistic_group(alternate) then return alternate end
  end
  error("Unable to select a unique logistics section named " .. requested)
end

local function existing_filters(point)
  for _, section in pairs(point.sections) do
    if section.filters_count > 0 then return true end
  end
  return false
end

local function quality_name(quality)
  return type(quality) == "string" and quality or quality and quality.name
end

local function plan_keys(plan)
  local keys = {}
  for _, category in ipairs(plan.sections) do
    for _, rule in ipairs(category.filters) do
      keys[rule.item] = keys[rule.item] or {}
      keys[rule.item][rule.quality or "normal"] = rule
    end
  end
  return keys
end

local function find_legacy_sections(point, plan)
  local keys = plan_keys(plan)
  local changed = {}
  for _, section in pairs(point.sections) do
    if section.active then
      local conflicts, preserved = {}, {}
      for _, rule in ipairs(section.filters) do
        local value = rule.value
        local by_quality = value and keys[value.name]
        local exact = value and value.comparator == "=" and quality_name(value.quality)
        if by_quality and not exact then
          error("Existing quality range would overlap the capped request for " .. value.name)
        elseif by_quality and by_quality[exact] then
          conflicts[#conflicts + 1] = value.name
        else
          preserved[#preserved + 1] = rule
        end
      end
      if #conflicts > 0 then
        assert(section.is_manual, "An automatic personal section overlaps the requested preset")
        changed[#changed + 1] = { section = section, name = section.group, index = section.index,
          multiplier = section.multiplier, conflicts = conflicts, preserved = preserved }
      end
    end
  end
  return changed
end

local function add_profile(point, force, plan)
  local previously_enabled = point.enabled
  local other_requests = existing_filters(point)
  local added, applied_groups, archived = {}, {}, {}
  local ok, problem = pcall(function()
    for _, prior in ipairs(find_legacy_sections(point, plan)) do
      prior.section.active = false
      archived[#archived + 1] = { index = prior.index, originalName = prior.name, conflictingItems = prior.conflicts,
        retainedUnrelatedFilters = #prior.preserved }
      if #prior.preserved > 0 then
        local group = new_group_name(force, (prior.name == "" and "原有个人请求" or prior.name) .. "（保留）")
        local remaining = assert(point.add_section(group), "Could not preserve unrelated personal filters")
        added[#added + 1] = { index = remaining.index, group = group }
        remaining.filters = prior.preserved
        remaining.multiplier = prior.multiplier
        remaining.active = true
        archived[#archived].remainingGroup = group
      end
    end
    for _, category in ipairs(plan.sections) do
      local group = new_group_name(force, category.name)
      local section = assert(point.add_section(group), "Could not add personal section " .. group)
      added[#added + 1] = { index = section.index, group = group }
      assert(section.is_manual and section.group == group, "Personal section could not be customized: " .. group)
      section.active = category.enabled ~= false
      section.multiplier = 1
      for index, rule in ipairs(category.filters) do
        local item, quality = rule.item, rule.quality or "normal"
        assert(not section.set_slot(index, { value = { type = "item", name = item, quality = quality, comparator = "=" },
          min = rule.min, max = rule.max }), "Duplicate request for " .. item)
        local actual = section.get_slot(index)
        assert(actual.value and actual.value.name == item and quality_name(actual.value.quality) == quality and
          (actual.min or 0) == rule.min and actual.max == rule.max, "Native personal limit could not be verified for " .. item)
      end
      applied_groups[#applied_groups + 1] = { name = group, active = section.active, filters = #category.filters }
    end
    if plan.enablePersonalRequests ~= false and not other_requests then point.enabled = true end
  end)
  if not ok then
    for index = #added, 1, -1 do
      local entry = added[index]
      point.remove_section(entry.index)
      force.delete_logistic_group(entry.group)
    end
    for _, prior in ipairs(archived) do point.get_section(prior.index).active = true end
    point.enabled = previously_enabled
    error(problem, 0)
  end
  return applied_groups, archived
end

local function eligible(player, plan)
  return player and player.valid and player.character and player.force.name == (plan.forceName or "player")
    and (plan.targetPlayerName == nil or player.name == plan.targetPlayerName)
end

local function normalized(plan)
  if plan.sections then return plan end
  return { sections = plan }
end

local function requester(player, plan)
  assert(eligible(player, plan), "The selected player does not own an eligible character")
  assert(player.force.character_logistic_requests, "Character logistics are locked for this player")
  return assert(player.character.get_logistic_point(requester_index), "The selected character has no personal requester")
end

local function installed_state(player)
  local state = storage[storage_key]
  if state then
    assert(state.ownerIndex == player.index and state.ownerName == player.name, "The logistics preset belongs to a different player")
  end
  return state
end

function profile.audit(player, plan)
  plan = normalized(plan)
  validate(plan)
  local point = requester(player, plan)
  local state = assert(installed_state(player), "Personal logistics profile not installed")
  assert(state.complete, "Personal logistics profile did not complete")

  local by_name = {}
  for _, section in pairs(point.sections) do by_name[section.group] = section end
  local compiled = {}
  for _, rule in ipairs(point.filters) do
    compiled[rule.name .. "/" .. (quality_name(rule.quality) or "*")] = rule
  end
  local groups = {}
  local count, active_count = 0, 0
  for index, category in ipairs(plan.sections) do
    local installed = state.sections[index]
    local section = installed and by_name[installed.name]
    local active = category.enabled ~= false
    assert(section and section.active == active and section.multiplier == 1 and section.filters_count == #category.filters,
      "Personal logistics section mismatch: " .. category.name)
    for slot, rule in ipairs(category.filters) do
      local actual = section.get_slot(slot)
      local quality = rule.quality or "normal"
      assert(actual.value and actual.value.name == rule.item and quality_name(actual.value.quality) == quality and
        actual.value.comparator == "=" and (actual.min or 0) == rule.min and actual.max == rule.max,
        "Saved personal logistics limit mismatch for " .. rule.item)
      local effective = compiled[rule.item .. "/" .. quality]
      if active then
        assert(effective and effective.comparator == "=" and effective.count == rule.min and effective.max_count == rule.max,
          "Effective native min/max does not match the preset for " .. rule.item)
        active_count = active_count + 1
      else
        assert(not effective, "An inactive item still has a managed effective request: " .. rule.item)
      end
      count = count + 1
    end
    groups[#groups + 1] = { name = section.group, active = section.active, filters = section.filters_count }
  end
  for _, legacy in ipairs(state.archived or {}) do
    assert(not point.get_section(legacy.index).active, "Superseded legacy requests are still active")
  end
  return { player = player.name, playerIndex = player.index, personalRequestsEnabled = point.enabled,
    sections = groups, filters = count, activeFilters = active_count, archivedSections = state.archived or {} }
end

function profile.apply(player, plan)
  plan = normalized(plan)
  validate(plan)
  local point = requester(player, plan)
  local state = installed_state(player)
  if state and state.complete then return profile.audit(player, plan) end
  for _, category in ipairs(plan.sections) do
    for _, rule in ipairs(category.filters) do
      local quality = rule.quality or "normal"
      assert(prototypes.item[rule.item], "Unknown personal logistics item " .. rule.item)
      assert(prototypes.quality[quality], "Unknown personal logistics quality " .. quality)
    end
  end
  local installed, archived = add_profile(point, player.force, plan)
  storage[storage_key] = { ownerIndex = player.index, ownerName = player.name, sections = installed,
    archived = archived, complete = true }
  return profile.audit(player, plan)
end

return profile
