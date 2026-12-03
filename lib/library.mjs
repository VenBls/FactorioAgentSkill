import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeBlueprint, encodeBlueprint, inspectBlueprint } from './blueprint.mjs';
import { inspectThumbnail } from './thumbnail.mjs';

const defaultDirectory = fileURLToPath(new URL('../out/library/', import.meta.url));
const idPattern = /^[a-f0-9]{64}$/;
const keyPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const editableFields = new Set(['blueprint', 'label', 'tags', 'notes', 'designReasoning', 'sourcePath', 'materials', 'dimensions', 'flows']);
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function shortText(value, path, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new TypeError(`${path} must be a string of at most ${maxLength} characters`);
  }
  return value.trim();
}

function blueprintStats(inspection) {
  const { type: kind } = inspection;
  if (kind === 'blueprint') return { kind, blueprints: 1, entityCount: inspection.entityCount };
  if (kind !== 'blueprint_book') return { kind, blueprints: 0, entityCount: 0 };
  const pages = inspection.entries.map(blueprintStats);
  return {
    kind,
    blueprints: pages.reduce((sum, page) => sum + page.blueprints, 0),
    entityCount: pages.reduce((sum, page) => sum + page.entityCount, 0),
  };
}

function summary({ blueprint, ...entry }) {
  return entry;
}

function footprint(page) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const item of [...(page.entities ?? []), ...(page.tiles ?? [])]) {
    const { x, y } = item.position ?? {};
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const tileX = Math.floor(x), tileY = Math.floor(y);
    if (!Number.isSafeInteger(tileX) || !Number.isSafeInteger(tileY)) continue;
    minX = Math.min(minX, tileX);
    minY = Math.min(minY, tileY);
    maxX = Math.max(maxX, tileX);
    maxY = Math.max(maxY, tileY);
  }
  if (!Number.isFinite(minX)) return null;
  return { width: maxX - minX + 1, height: maxY - minY + 1, basis: 'occupied-positions' };
}

function countsAndFootprints(document) {
  const counts = new Map();
  const pageFootprints = [];
  function add(name, kind, count, quality) {
    if (typeof name !== 'string' || !name || !Number.isSafeInteger(count) || count < 1) return;
    const actualQuality = typeof quality === 'string' && quality !== 'normal' ? quality : undefined;
    const key = JSON.stringify([name, kind, actualQuality]);
    let row = counts.get(key);
    if (!row) {
      row = { name, kind, ...(actualQuality && { quality: actualQuality }), count: 0 };
      counts.set(key, row);
    }
    row.count += count;
  }
  function visit(node, path) {
    if (node.blueprint_book) {
      for (const [ordinal, { index, ...child }] of (node.blueprint_book.blueprints ?? []).entries()) {
        visit(child, [...path, index ?? ordinal]);
      }
      return;
    }
    const page = node.blueprint;
    if (!page) return;
    pageFootprints.push({ path, label: typeof page.label === 'string' ? page.label.slice(0, 200) : '', dimensions: footprint(page) });
    for (const entity of page.entities ?? []) {
      add(entity.name, 'entity', 1, entity.quality);
      if (Array.isArray(entity.items)) {
        for (const request of entity.items) {
          const { in_inventory = [], grid = [] } = request.items ?? {};
          for (const slot of in_inventory) add(request.id?.name, 'item', slot.count ?? 1, request.id?.quality);
          if (Array.isArray(grid)) add(request.id?.name, 'item', grid.length, request.id?.quality);
        }
      } else {
        for (const [name, count] of Object.entries(entity.items ?? {})) add(name, 'item', count);
      }
    }
    for (const tile of page.tiles ?? []) add(tile.name, 'tile', 1);
  }
  visit(document, []);
  return {
    materials: [...counts.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)),
    pageFootprints,
    dimensions: document.blueprint ? pageFootprints[0].dimensions : null,
  };
}

function providedDimensions(value) {
  if (value === undefined || value === null) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![value.width, value.height].every((side) => Number.isSafeInteger(side) && side > 0 && side <= 1_000_000)) {
    throw new TypeError('dimensions.width and dimensions.height must be positive integer tile counts');
  }
  return { width: value.width, height: value.height, basis: 'provided' };
}

function providedMaterials(value) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || !value.length || value.length > 1024) {
    throw new TypeError('materials must contain 1–1024 entries, or null for automatic counts');
  }
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !Number.isSafeInteger(entry.count) || entry.count < 1) {
      throw new TypeError('Each material must be an object with a positive integer count');
    }
    const name = shortText(entry.name, 'material.name', 200);
    if (!name) throw new TypeError('material.name must not be blank');
    const quality = entry.quality === undefined ? '' : shortText(entry.quality, 'material.quality', 50);
    return { name, count: entry.count, kind: 'item', ...(quality && { quality }) };
  });
}

function providedFlows(value) {
  if (value === undefined || value === null) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![value.inputs, value.outputs].every((side) => Array.isArray(side) && side.length <= 24)
    || value.inputs.length + value.outputs.length === 0) {
    throw new TypeError('flows needs inputs and outputs arrays (up to 24 rows each), or null');
  }
  function side(rows, isInput) {
    const seen = new Set();
    const allowedKinds = isInput ? ['item', 'fluid'] : ['item', 'fluid', 'research', 'power'];
    return rows.map((row) => {
      if (!row || !allowedKinds.includes(row.kind) || !Number.isFinite(row.perMinute) || row.perMinute <= 0) {
        throw new TypeError('Each flow needs a kind and a positive perMinute rate');
      }
      const name = shortText(row.name, 'flow.name', 200);
      const label = shortText(row.label ?? '', 'flow.label', 100);
      const key = JSON.stringify([row.kind, name]);
      if (!name || seen.has(key)) throw new TypeError('Flow names must be nonempty and unique per kind and side');
      seen.add(key);
      const supplementalField = isInput ? 'supplyPerMinute' : 'measuredPerMinute';
      const supplementalRate = row[supplementalField];
      const minimum = isInput ? row.perMinute : 0;
      if (supplementalRate !== undefined && (!Number.isFinite(supplementalRate) || supplementalRate < minimum)) {
        throw new TypeError(`${supplementalField} must be a finite rate of at least ${minimum}`);
      }
      return { name, kind: row.kind, perMinute: row.perMinute, ...(label && { label }),
        ...(supplementalRate !== undefined && { [supplementalField]: supplementalRate }) };
    });
  }
  return {
    inputs: side(value.inputs, true),
    outputs: side(value.outputs, false),
  };
}

function sourceFile(value) {
  const path = shortText(value ?? '', 'sourcePath', 500);
  if (path && (/[\\:\x00-\x1f\x7f]/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..'))) {
    throw new TypeError('sourcePath must be a repository-relative path with forward slashes');
  }
  return path;
}

function metadata(document, materials, dimensions) {
  const counts = countsAndFootprints(document);
  return {
    ...counts,
    ...(dimensions && { dimensions }),
    ...(materials && { materials }),
    materialsSource: materials ? 'provided' : 'blueprint-counts',
  };
}

function pngDimensions(bytes) {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(pngSignature) || bytes.readUInt32BE(8) !== 13
    || bytes.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  return width && height ? { width, height } : null;
}

export function createBlueprintLibrary(directory = process.env.FACTORIO_LIBRARY_DIR || defaultDirectory) {
  const root = resolve(directory);
  const thumbnails = join(root, 'thumbnails');
  function revisionPath(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new TypeError('id must be a lowercase SHA-256');
    return join(root, `${id}.json`);
  }

  async function readEntry(id) {
    try {
      return JSON.parse(await readFile(revisionPath(id), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  function thumbnailPath(entry) {
    return join(thumbnails, `${digest(entry.blueprint)}.png`);
  }

  async function thumbnailInfo(entry) {
    let file;
    try {
      file = await open(thumbnailPath(entry), 'r');
      const header = Buffer.alloc(24);
      await file.read(header, 0, header.length, 0);
      const size = pngDimensions(header);
      return size && { url: `/api/v1/library/${entry.id}/thumbnail`, ...size, provider: 'fbsr', blueprintSha256: entry.blueprintSha256 };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    } finally {
      await file?.close();
    }
  }

  async function describe(entry) {
    const technical = entry.materialsSource ? {} : metadata(decodeBlueprint(entry.blueprint));
    const result = { designReasoning: '', sourcePath: '', ...entry, ...technical, thumbnail: await thumbnailInfo(entry) };
    const dimensions = result.dimensions || (result.pageFootprints.length && result.pageFootprints.every((page) => page.dimensions));
    const missing = [];
    if (!result.thumbnail) missing.push('thumbnail');
    if (!result.designReasoning) missing.push('designReasoning');
    if (!result.notes) missing.push('notes');
    if (!result.materials.length) missing.push('materials');
    if (!dimensions) missing.push('dimensions');
    return { ...result, completeness: { ready: missing.length === 0, missing } };
  }

  async function get(id) {
    const entry = await readEntry(id);
    return entry && describe(entry);
  }

  async function save(input, previous) {
    if (!input || typeof input !== 'object' || typeof input.key !== 'string' || !keyPattern.test(input.key)) {
      throw new TypeError('key must use 1–80 lowercase ASCII letters, digits or hyphens');
    }
    let document, stats;
    try {
      document = decodeBlueprint(input.blueprint);
      stats = blueprintStats(inspectBlueprint(document));
    } catch (error) {
      throw new TypeError(error.message, { cause: error });
    }
    if (!['blueprint', 'blueprint_book'].includes(stats.kind)) throw new TypeError('Library requires a blueprint or blueprint book');
    const blueprint = typeof input.blueprint === 'string' && input.blueprint.trim().startsWith('0')
      ? input.blueprint.trim() : encodeBlueprint(document);
    const preferredLabel = input.label ?? document[stats.kind].label ?? input.key;
    const label = shortText(preferredLabel, 'label', 200) || input.key;
    const notes = shortText(input.notes ?? '', 'notes', 8_000);
    const designReasoning = shortText(input.designReasoning ?? '', 'designReasoning', 8_000);
    const sourcePath = sourceFile(input.sourcePath);
    const materials = providedMaterials(input.materials);
    const dimensions = providedDimensions(input.dimensions);
    const flows = providedFlows(input.flows);
    const providedTags = input.tags ?? [];
    if (!Array.isArray(providedTags) || providedTags.length > 20) throw new TypeError('tags must be an array of at most 20 strings');
    const tags = [...new Set(providedTags.map((tag) => shortText(tag, 'tag', 50)).filter(Boolean))].sort();
    const content = [input.key, blueprint, label, notes, tags];
    if (designReasoning || materials || dimensions || sourcePath || flows) {
      content.push({ designReasoning, materials, dimensions, ...(sourcePath && { sourcePath }), ...(flows && { flows }) });
    }
    if (previous) {
      const original = [previous.key, previous.blueprint, previous.label, previous.notes, previous.tags];
      const oldMaterials = previous.materialsSource === 'provided' ? previous.materials : undefined;
      const oldDimensions = previous.dimensions?.basis === 'provided' ? previous.dimensions : undefined;
      if (previous.designReasoning || oldMaterials || oldDimensions || previous.sourcePath || previous.flows) {
        original.push({
          designReasoning: previous.designReasoning ?? '', materials: oldMaterials, dimensions: oldDimensions,
          ...(previous.sourcePath && { sourcePath: previous.sourcePath }),
          ...(previous.flows && { flows: previous.flows }),
        });
      }
      if (JSON.stringify(original) === JSON.stringify(content)) return describe(previous);
      content.push(previous.id);
    }
    const id = digest(JSON.stringify(content));
    const entry = {
      id, key: input.key, label, tags, notes, designReasoning, sourcePath, ...stats, ...metadata(document, materials, dimensions), blueprint,
      blueprintSha256: digest(blueprint),
      createdAt: new Date(previous ? Math.max(Date.now(), Date.parse(previous.createdAt) + 1) : Date.now()).toISOString(),
      ...(flows && { flows }),
      ...(previous && { previousId: previous.id }),
    };
    await mkdir(root, { recursive: true });
    const temp = join(root, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(entry), { flag: 'wx', mode: 0o600 });
      await link(temp, join(root, `${id}.json`));
      return describe(entry);
    } catch (error) {
      if (error.code === 'EEXIST') {
        const existing = await get(id);
        if (existing) return existing;
      }
      throw error;
    } finally {
      await unlink(temp).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }

  return {
    add: save,

    get,

    async update(id, patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)
        || Object.keys(patch).some((field) => !editableFields.has(field))) {
        throw new TypeError('Patch fields must be blueprint, label, tags, notes, designReasoning, sourcePath, materials, dimensions or flows');
      }
      const previous = await get(id);
      if (!previous) return null;
      const hasOtherBlueprint = Object.hasOwn(patch, 'blueprint') && patch.blueprint !== previous.blueprint;
      return save({
        key: previous.key, label: previous.label, tags: previous.tags, notes: previous.notes,
        designReasoning: previous.designReasoning, sourcePath: previous.sourcePath, blueprint: previous.blueprint,
        materials: hasOtherBlueprint || previous.materialsSource !== 'provided' ? undefined : previous.materials,
        dimensions: hasOtherBlueprint || previous.dimensions?.basis !== 'provided' ? undefined : previous.dimensions,
        flows: hasOtherBlueprint ? undefined : previous.flows,
        ...patch,
      }, previous);
    },

    async remove(id) {
      try {
        await unlink(revisionPath(id));
        return true;
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    },

    async getThumbnail(id) {
      const entry = await readEntry(id);
      if (!entry) return null;
      try {
        const bytes = await readFile(thumbnailPath(entry));
        return { bytes, ...inspectThumbnail(bytes) };
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'renderer_response') return null;
        throw error;
      }
    },

    async setThumbnail(id, { bytes } = {}) {
      const entry = await readEntry(id);
      if (!entry) return null;
      inspectThumbnail(bytes);
      await mkdir(thumbnails, { recursive: true });
      const temporary = join(thumbnails, `.${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
        await rename(temporary, thumbnailPath(entry));
      } finally {
        await unlink(temporary).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
      return get(id);
    },

    async list({ q = '', key } = {}) {
      const query = shortText(q, 'q', 200).toLowerCase();
      if (key !== undefined && (typeof key !== 'string' || !keyPattern.test(key))) throw new TypeError('invalid key');
      const names = await readdir(root).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const entries = [];
      for (const name of names) {
        if (!name.endsWith('.json') || !idPattern.test(name.slice(0, -5))) continue;
        const entry = await readEntry(name.slice(0, -5));
        if (!entry || (key && entry.key !== key)) continue;
        if (query) {
          const flowTerms = [...(entry.flows?.inputs ?? []), ...(entry.flows?.outputs ?? [])].flatMap(({ name, label }) => [name, label ?? '']);
          const searchTerms = [entry.key, entry.label, entry.notes ?? '', entry.designReasoning ?? '', entry.sourcePath ?? '', ...entry.tags, ...flowTerms];
          if (!searchTerms.some((value) => value.toLowerCase().includes(query))) continue;
        }
        entries.push(summary(await describe(entry)));
      }
      return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    },
  };
}
