import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { luaString } from './rcon-lua.mjs';

const script = readFileSync(new URL('./material-build.lua', import.meta.url), 'utf8');
const storageKey = '"factorio_agent_material_build_v1"';
const batchSize = 128;

function chunks(text) {
  const parts = [];
  let part = '';
  let bytes = 0;
  for (const character of text) {
    bytes += Buffer.byteLength(character);
    if (bytes > 1650) {
      parts.push(part);
      part = '';
      bytes = Buffer.byteLength(character);
    }
    part += character;
  }
  if (part) parts.push(part);
  return parts;
}

function merge(target, source) {
  for (const [key, count] of Object.entries(source)) target[key] = (target[key] ?? 0) + count;
}

export function materialReceipt(id, call) {
  if (!/^[a-f0-9]{64}$/.test(id ?? '')) throw new Error('--id requires the 64-character buildId.');
  return call(`
    local root=storage[${storageKey}]; local r=root and root.receipts[${luaString(id)}]
    if not r then return {status='absent'} end
    local count=0; for _,done in pairs(r.done) do if done then count=count+1 end end
    return {status='recorded',built=count,charged=r.charged,cleared=r.cleared,lastTick=r.lastTick}
  `);
}

export function materialBuild(design, target, apply, call) {
  const [l, t, r, b] = target.area;
  const rows = design.entities.map(({ name, position, direction = 0, quality = 'normal' }) =>
    [name, position.x + target.offset[0], position.y + target.offset[1], direction, quality]
  ).filter(([, x, y]) => x >= l && x <= r && y >= t && y <= b);
  if (!rows.length) throw new Error('No blueprint entity centers inside --area.');
  if (rows.some(([, , , d, q]) => !Number.isInteger(d) || d < 0 || d > 15
      || typeof q !== 'string' || !q || Buffer.byteLength(q) > 126)) {
    throw new Error('Each entity needs a valid direction and quality name.');
  }
  if (new Set(rows.map(row => JSON.stringify(row))).size !== rows.length) {
    throw new Error('Duplicate entity centers, directions and qualities in the selected blueprint.');
  }
  const identity = call(`
    local s=assert(game.get_surface(${luaString(target.surface)}),"Surface not found")
    local f=assert(game.forces[${luaString(target.force)}],"Force not found")
    return {surfaceIndex=s.index,forceIndex=f.index,seed=s.map_gen_settings.seed or 0}
  `);
  const order = { ...target, ...identity, rows };
  const id = createHash('sha256').update(JSON.stringify([design.sha256, target, identity])).digest('hex');
  const stage = luaString(randomUUID());
  const uploaded = { code: chunks(script), data: chunks(JSON.stringify(order)) };
  const result = { buildId: id, blueprintSha256: design.sha256, target, selected: rows.length,
    counts: {}, need: {}, unfunded: {}, bySource: {}, sourceCount: {}, cleared: {} };

  try {
    for (const [kind, parts] of Object.entries(uploaded)) {
      for (const [i, text] of parts.entries()) {
        const accepted = call(`
          local root=storage[${storageKey}] or {staging={},receipts={}}
          local upload=root.staging[${stage}] or {code={},data={}}
          upload.${kind}[${i + 1}]=${luaString(text)}
          root.staging[${stage}]=upload; storage[${storageKey}]=root
          return #upload.${kind}
        `);
        if (accepted !== i + 1) throw new Error('Stock build upload lost a part.');
      }
    }
    const size = apply ? batchSize : rows.length;
    for (let first = 1; first <= rows.length; first += size) {
      const last = Math.min(first + size - 1, rows.length);
      const batch = call(`
        local root=storage[${storageKey}]; local u=assert(root.staging[${stage}],"Missing upload")
        assert(#u.code==${uploaded.code.length} and #u.data==${uploaded.data.length},"Incomplete upload")
        local order=helpers.json_to_table(table.concat(u.data))
        local build=assert(load(table.concat(u.code),"@material-build.lua","t"))()
        local id=${luaString(id)}
        local rec=root.receipts[id] or {done={},charged={}}
        if ${Boolean(apply)} then root.receipts[id]=rec; rec.lastTick=game.tick end
        return build(order,rec,${first},${last},${Boolean(apply)})
      `);
      result.tick = batch.tick;
      result.sourceCount = batch.sourceCount;
      for (const key of ['counts', 'need', 'unfunded', 'cleared']) merge(result[key], batch[key]);
      for (const [key, materials] of Object.entries(batch.bySource)) merge(result.bySource[key] ??= {}, materials);
    }
  } catch (error) {
    throw new Error(`${error.message}\nCheck material-receipt --id ${id} and inspect the work area before retrying.`);
  } finally {
    try {
      call(`local r=storage[${storageKey}]; if r then r.staging[${stage}]=nil end; return true`);
    } catch {
      // A disconnected server may retain an isolated upload. It cannot charge any stock.
    }
  }
  const built = result.counts.built ?? 0;
  const complete = built + (result.counts.alreadyBuilt ?? 0) === rows.length;
  result.status = !apply ? 'preview' : complete ? 'built' : built > 0 ? 'partial' : 'blocked';
  if (apply) result.receipt = materialReceipt(id, call);
  return result;
}
