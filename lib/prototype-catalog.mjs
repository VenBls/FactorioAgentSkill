import { access, readFile, readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';

const kinds = new Set(['item', 'entity', 'tile', 'fluid', 'quality']);
const moduleNames = ['core', 'base', 'quality', 'elevated-rails', 'recycler', 'space-age'];
const extensions = ['.png', '.webp'];
const namePattern = /^[a-z0-9_.-]{1,200}$/i;

function key(kind, name) {
  return `${kind}/${name}`;
}

function valid({ kind, name } = {}) {
  return kinds.has(kind) && typeof name === 'string' && namePattern.test(name);
}

async function optional(operation, fallback) {
  try { return await operation; } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return fallback;
  }
}

async function readLocale(root) {
  const labels = new Map();
  for (const module of moduleNames) {
    const directory = join(root, module, 'locale', 'zh-CN');
    const files = await optional(readdir(directory), []);
    for (const file of files.filter((name) => name.endsWith('.cfg')).sort()) {
      const contents = await readFile(join(directory, file), 'utf8');
      let kind;
      for (const line of contents.split(/\r?\n/)) {
        if (line.startsWith('[')) {
          kind = /^\[([a-z]+)-name\]$/.exec(line)?.[1];
        } else if (kinds.has(kind)) {
          const separator = line.indexOf('=');
          const name = line.slice(0, separator);
          const label = line.slice(separator + 1).trim();
          if (separator > 0 && namePattern.test(name) && label && !label.includes('__')) labels.set(key(kind, name), label);
        }
      }
    }
  }
  return labels;
}

function rawIcon(root, source) {
  const path = /^__([a-z-]+)__\/(graphics\/[a-z0-9_.\/-]+)$/i.exec(source ?? '');
  if (!path || !moduleNames.includes(path[1]) || path[2].split('/').some((part) => part === '..')
    || !extensions.includes(extname(path[2]))) return null;
  return join(root, path[1], path[2]);
}

async function readPrototypes(path) {
  if (!path) return new Map();
  const raw = JSON.parse(await optional(readFile(path, 'utf8'), '{}'));
  const prototypes = new Map();
  for (const [type, rows] of Object.entries(raw)) {
    for (const [name, row] of Object.entries(rows ?? {})) {
      if (!row || typeof row !== 'object' || row.name !== name || !namePattern.test(name)) continue;
      const kind = kinds.has(type) ? type : Number.isInteger(row.stack_size) ? 'item'
        : row.collision_box || row.selection_box ? 'entity' : null;
      if (kind) prototypes.set(key(kind, name), row);
    }
  }
  return prototypes;
}

async function available(path) {
  return optional(access(path).then(() => true), false);
}

export function createPrototypeCatalog({
  directory = process.env.FACTORIO_GAME_DATA,
  dump = process.env.FACTORIO_PROTOTYPE_DUMP,
} = {}) {
  if (!directory) return null;
  const root = resolve(directory);
  const cache = new Map();
  let index;

  async function find(kind, name) {
    if (!valid({ kind, name })) return null;
    index ??= Promise.all([readLocale(root), readPrototypes(dump)]);
    const [labels, prototypes] = await index;
    const id = key(kind, name);
    if (cache.has(id)) return cache.get(id);
    const row = prototypes.get(id);
    const placeable = Array.isArray(row?.placeable_by) ? row.placeable_by[0] : row?.placeable_by;
    const item = ['entity', 'tile'].includes(kind) ? placeable?.item ?? row?.minable?.result ?? name : undefined;
    const itemId = key('item', item);
    const itemRow = prototypes.get(itemId);
    const locale = row?.localised_name?.[0]?.match?.(/^(item|entity|fluid|tile|quality)-name\.([a-z0-9_.-]+)$/i);
    const label = (locale && labels.get(key(locale[1], locale[2]))) || labels.get(id) || labels.get(itemId);
    const candidates = [];
    for (const prototype of [row, itemRow]) {
      const icon = rawIcon(root, prototype?.icon ?? prototype?.icons?.[0]?.icon);
      if (icon) candidates.push(icon);
    }
    const folder = kind === 'fluid' ? ['icons', 'fluid'] : ['icons'];
    for (const module of moduleNames.toReversed()) {
      for (const extension of extensions) {
        candidates.push(join(root, module, 'graphics', ...folder, name + extension));
      }
    }
    let icon;
    for (const candidate of new Set(candidates)) {
      if (await available(candidate)) {
        icon = candidate;
        break;
      }
    }
    if (!label && !icon) return null;
    const entry = { name, kind, label: label ?? name, ...(icon && {
      icon, iconUrl: `/api/v1/prototypes/icon/${kind}/${encodeURIComponent(name)}`,
    }) };
    cache.set(id, entry);
    return entry;
  }

  return {
    async lookup(requested) {
      if (!Array.isArray(requested) || requested.length > 4096 || requested.some((row) => !row || !valid(row))) {
        throw new TypeError('prototypes must contain up to 4096 objects with a valid kind and name');
      }
      const unique = new Map(requested.map(({ kind, name }) => [key(kind, name), { kind, name }]));
      const entries = await Promise.all([...unique.values()].map(({ kind, name }) => find(kind, name)));
      return entries.filter(Boolean).map(({ icon, ...asset }) => asset);
    },

    async image(kind, name) {
      const entry = await find(kind, name);
      if (!entry?.icon) return null;
      const bytes = await optional(readFile(entry.icon), null);
      if (!bytes) return null;
      const contentType = extname(entry.icon) === '.webp' ? 'image/webp' : 'image/png';
      return { bytes, contentType };
    },
  };
}
