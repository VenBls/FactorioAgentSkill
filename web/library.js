const element = (id) => document.getElementById(id);
const api = '/api/v1/library';
const number = new Intl.NumberFormat('zh-CN');
const rateNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const names = new Intl.Collator('zh-CN', { numeric: true });
const missingLabels = { thumbnail: '封面', designReasoning: '设计思路', notes: '设计说明', materials: '耗材', dimensions: '占地' };
const materialKinds = { entity: '实体', tile: '图块', item: '物品' };
const flowUnits = { item: '件', fluid: '流体单位', research: '研究单位', power: '兆焦' };

function titleOf(entry) {
  return entry.label || entry.key;
}

function footprintText(dimensions) {
  if (!dimensions) return '无占地记录';
  const { width, height, basis } = dimensions;
  return `${number.format(width)} × ${number.format(height)} 格 · ${number.format(width * height)} 格²${basis === 'occupied-positions' ? '（坐标估算）' : ''}`;
}

function parseMaterials(text) {
  const rows = text.trim().split(/\r?\n/).filter((line) => line.trim());
  if (!rows.length) return null;
  return rows.map((line) => {
    const [name, rawCount, quality, ...extra] = line.trim().split(/\s+/);
    const count = Number(rawCount);
    if (extra.length || !Number.isSafeInteger(count) || count < 1) {
      throw Error('耗材每行需要物品名、正整数数量和可选品质。');
    }
    return { name, count, ...(quality && { quality }) };
  });
}

function parseFlows(id, supplementalField) {
  return element(id).value.trim().split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const [name, rate, kind = 'item', ...label] = line.trim().split(/\s+/);
    const perMinute = Number(rate);
    if (!Number.isFinite(perMinute) || perMinute <= 0 || !Object.hasOwn(flowUnits, kind)) {
      throw Error('流量每行需要原型名、正数速率、类型和可选显示名。');
    }
    const extra = label[0]?.startsWith('@') ? label.shift().slice(1) : undefined;
    if (extra !== undefined && (!extra || !Number.isFinite(Number(extra)))) throw Error('请在 @ 后填写供料或实测速率。');
    return { name, perMinute, kind, ...(label.length && { label: label.join(' ') }),
      ...(extra !== undefined && { [supplementalField]: Number(extra) }) };
  });
}

function flowRows(entry) {
  return [...(entry.flows?.inputs ?? []), ...(entry.flows?.outputs ?? [])];
}

function assetKind(kind) {
  return kind === 'research' || kind === 'power' ? 'item' : kind;
}

export function createLibraryView({ request, openLayout }) {
  const results = element('library-results');
  const cardTemplate = element('blueprint-card-template');
  const query = element('library-query');
  const kind = element('library-kind');
  const tag = element('library-tag');
  const sort = element('library-sort');
  const history = element('library-history');
  const reset = element('library-reset');
  const detail = element('library-detail');
  const copyDialog = element('copy-dialog');
  const editor = element('library-editor');
  const editorButton = element('library-save-button');
  const renderButton = element('entry-render');
  const validateButton = element('entry-validate');
  const validationPage = element('entry-validation-page');
  const thumbnail = element('entry-thumbnail');
  const thumbnailPlaceholder = element('entry-thumbnail-placeholder');
  const deleteDialog = element('delete-dialog');
  const copyTimeouts = new WeakMap();
  const assets = new Map();
  const thumbnailVersions = new Map();
  const rendering = new Set();
  const validating = new Set();
  let capabilities;
  let selected;
  let editing;
  let deleting;
  let entries;
  let refreshSequence = 0;
  let selectionSequence = 0;
  let noticeTimeout;

  function announce(text, failed = false, target = 'library-status') {
    const status = element(target);
    status.textContent = text;
    status.dataset.error = String(failed);
    if (target === 'library-status') {
      clearTimeout(noticeTimeout);
      if (text && !failed) noticeTimeout = setTimeout(() => { status.textContent = ''; }, 3500);
    }
  }

  function setCover(image, placeholder, entry) {
    image.hidden = !entry.thumbnail;
    placeholder.hidden = Boolean(entry.thumbnail);
    placeholder.textContent = '未生成封面';
    if (entry.thumbnail) {
      const version = thumbnailVersions.get(entry.blueprintSha256);
      image.src = entry.thumbnail.url + (version ? '?v=' + version : '');
    } else {
      image.removeAttribute('src');
    }
  }

  function coverFailed(image, placeholder) {
    image.hidden = true;
    placeholder.hidden = false;
    placeholder.textContent = '封面读取失败';
  }

  async function loadAssets(rows) {
    const requested = new Map();
    for (const { name, kind, quality } of rows) {
      for (const [type, value] of [[assetKind(kind), name], ['quality', quality]]) {
        if (!value || !/^[a-z0-9_.-]{1,200}$/i.test(value)) continue;
        const key = `${type}/${value}`;
        if (!assets.has(key)) requested.set(key, { name: value, kind: type });
      }
    }
    const batch = [...requested.values()];
    try {
      for (let i = 0; i < batch.length; i += 4096) {
        const prototypes = batch.slice(i, i + 4096);
        const { entries } = await (await request('/api/v1/prototypes/lookup', { prototypes })).json();
        for (const { name, kind } of prototypes) assets.set(`${kind}/${name}`, null);
        for (const asset of entries) assets.set(`${asset.kind}/${asset.name}`, asset);
      }
    } catch { /* Local game assets are optional on other deployments. */ }
  }

  function illustrated(kind, name, label) {
    const asset = assets.get(`${assetKind(kind)}/${name}`);
    const fullName = asset?.label || name;
    const row = document.createElement('span');
    row.className = 'prototype-label';
    row.title = fullName === name ? name : `${fullName} (${name})`;
    if (asset?.iconUrl) {
      const icon = document.createElement('span');
      icon.className = 'prototype-icon';
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', () => icon.remove(), { once: true });
      image.src = asset.iconUrl;
      icon.append(image);
      row.append(icon);
    }
    const text = document.createElement('span');
    text.textContent = label || fullName;
    row.append(text);
    return row;
  }

  function drawFlows(container, flows) {
    container.replaceChildren();
    container.hidden = !flows;
    if (!flows) return;
    const caption = document.createElement('p');
    caption.className = 'flow-caption';
    const power = flows.outputs.some(({ kind }) => kind === 'power');
    caption.textContent = power ? '额定 · 物料每分钟 / 功率 MW' : '额定流量 · 每游戏分钟';
    const columns = document.createElement('div');
    columns.className = 'flow-columns';
    const research = flows.outputs.some(({ kind }) => kind === 'research');
    for (const [side, label] of [['inputs', research ? '输入带道' : '输入'], ['outputs', '产出']]) {
      const column = document.createElement('div');
      const heading = document.createElement('strong');
      heading.textContent = label;
      const list = document.createElement('ul');
      for (const flow of flows[side]) {
        const row = document.createElement('li');
        const name = illustrated(flow.kind, flow.name, flow.label);
        const amount = document.createElement('span');
        amount.className = 'flow-amount';
        const format = (rate) => flow.kind === 'power' ? `${rateNumber.format(rate / 60)} MW` : rateNumber.format(rate);
        amount.textContent = format(flow.perMinute);
        amount.title = flow.kind === 'power' ? `额定 ${format(flow.perMinute)}`
          : `额定 ${format(flow.perMinute)} ${flowUnits[flow.kind]}/游戏分钟`;
        const detail = side === 'inputs' ? flow.supplyPerMinute : flow.measuredPerMinute;
        if (detail !== undefined && (side === 'outputs' || detail !== flow.perMinute)) {
          const alternate = document.createElement('small');
          alternate.textContent = `${side === 'inputs' ? '配给' : '实测'} ${format(detail)}`;
          amount.append(alternate);
        }
        row.append(name, amount);
        list.append(row);
      }
      if (!list.childElementCount) {
        const row = document.createElement('li');
        row.textContent = '—';
        list.append(row);
      }
      column.append(heading, list);
      columns.append(column);
    }
    container.append(caption, columns);
  }

  function drawCard(entry) {
    const card = cardTemplate.content.firstElementChild.cloneNode(true);
    const link = card.querySelector('.blueprint-card-link');
    const image = card.querySelector('img');
    const placeholder = card.querySelector('.thumbnail-placeholder');
    const copy = card.querySelector('.card-copy');
    const book = entry.kind === 'blueprint_book';
    const title = titleOf(entry);
    link.href = '?revision=' + entry.id;
    link.setAttribute('aria-label', `查看「${title}」详情`);
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      select(entry.id, { navigate: true }).catch((error) => announce(error.message, true));
    });
    image.addEventListener('error', () => coverFailed(image, placeholder));
    setCover(image, placeholder, entry);
    drawFlows(card.querySelector('.card-flows'), entry.flows);
    card.querySelector('.card-kind').textContent = book ? '蓝图书' : '单张蓝图';
    card.querySelector('.card-key').textContent = entry.key + (history.checked ? ' · ' + entry.id.slice(0, 8) : '');
    card.querySelector('.card-title').textContent = title;
    const size = entry.dimensions ? `${number.format(entry.dimensions.width)} × ${number.format(entry.dimensions.height)} 格` : '';
    const contents = book ? `${number.format(entry.blueprints)} 页` : `${number.format(entry.entityCount)} 个实体`;
    card.querySelector('.card-meta').textContent = [size, contents, entry.completeness.ready ? '' : '草稿'].filter(Boolean).join(' · ');
    card.querySelector('.card-description').textContent = entry.notes || entry.designReasoning || '暂无设计说明';
    const tags = card.querySelector('.card-tags');
    for (const label of entry.tags.slice(0, 3)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = label;
      chip.title = `按「${label}」筛选`;
      chip.setAttribute('aria-pressed', String(tag.value === label));
      chip.addEventListener('click', () => {
        tag.value = tag.value === label ? '' : label;
        drawList();
        tag.focus({ preventScroll: true });
      });
      tags.append(chip);
    }
    if (entry.tags.length > 3) {
      const more = document.createElement('small');
      more.textContent = '+' + (entry.tags.length - 3);
      more.title = entry.tags.slice(3).join('、');
      tags.append(more);
    }
    copy.setAttribute('aria-label', `复制字符串：${title}`);
    copy.addEventListener('click', () => copyBlueprint(copy, entry.id));
    return card;
  }

  function drawList() {
    if (!entries) return;
    const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const chosenKind = kind.querySelector('input:checked').value;
    const seen = new Set();
    const matches = entries.filter((entry) => {
      if (!history.checked && seen.has(entry.key)) return false;
      seen.add(entry.key);
      if (chosenKind && entry.kind !== chosenKind) return false;
      if (tag.value && !entry.tags.includes(tag.value)) return false;
      if (!words.length) return true;
      const flows = flowRows(entry).flatMap(({ kind, name, label }) => [name, label, assets.get(`${assetKind(kind)}/${name}`)?.label]);
      const searchable = [entry.key, entry.label, entry.notes, entry.designReasoning, entry.sourcePath, ...entry.tags, ...flows]
        .map((text) => (text ?? '').toLowerCase());
      return words.every((word) => searchable.some((text) => text.includes(word)));
    });
    if (sort.value === 'name') matches.sort((a, b) => names.compare(titleOf(a), titleOf(b)));
    results.replaceChildren(...matches.map(drawCard));
    element('library-count').textContent = `${number.format(matches.length)} 项蓝图`;
    element('library-empty').hidden = matches.length > 0;
    element('library-empty-title').textContent = entries.length ? '未找到匹配的蓝图' : '蓝图库还是空的';
    element('library-empty-description').textContent = entries.length
      ? '试试更短的搜索词，或清除筛选。'
      : '点击「导入蓝图」保存你的第一份蓝图。';
    reset.hidden = !(words.length || chosenKind || tag.value || history.checked);
  }

  async function refresh() {
    const sequence = ++refreshSequence;
    const payload = await (await request(api)).json();
    await loadAssets(payload.entries.flatMap(flowRows));
    if (sequence !== refreshSequence) return;
    entries = payload.entries;
    const savedTag = tag.value;
    const tags = [...new Set(entries.flatMap((entry) => entry.tags))].sort(names.compare);
    tag.replaceChildren(new Option('全部标签', ''), ...tags.map((name) => new Option(name, name)));
    tag.value = tags.includes(savedTag) ? savedTag : '';
    drawList();
  }

  function showCapabilities() {
    renderButton.disabled = !capabilities?.remoteThumbnail || rendering.has(selected?.blueprintSha256);
    renderButton.title = capabilities?.remoteThumbnail ? '' : '渲染接口尚未配置';
    validateButton.disabled = !capabilities?.serverValidation || validating.has(selected?.id);
    validateButton.title = capabilities?.serverValidation ? '' : 'Factorio 服务端验证入口尚未配置';
    if (capabilities && !capabilities.remoteThumbnail && selected && !selected.thumbnail) {
      thumbnailPlaceholder.textContent = '渲染接口尚未配置';
    }
    if (capabilities && !capabilities.serverValidation) {
      announce('Factorio 服务端验证入口尚未配置。', false, 'entry-validation-status');
    }
  }

  function showEntryCover(entry) {
    element('entry-status').textContent = entry.completeness.ready
      ? '资料完整'
      : '草稿 · 待补 ' + entry.completeness.missing.map((key) => missingLabels[key] ?? key).join('、');
    thumbnail.alt = titleOf(entry) + ' 的蓝图封面';
    setCover(thumbnail, thumbnailPlaceholder, entry);
    renderButton.textContent = entry.thumbnail ? '重新生成封面' : '生成封面';
  }

  function showDetail(entry) {
    selected = entry;
    element('entry-id').textContent = [entry.key, entry.id.slice(0, 8), ...entry.tags].join(' · ');
    element('entry-label').textContent = titleOf(entry);
    showEntryCover(entry);
    drawFlows(element('entry-flows'), entry.flows);
    const listed = entry.pageFootprints.filter((page) => page.dimensions);
    element('entry-dimensions').textContent = entry.dimensions
      ? footprintText(entry.dimensions)
      : listed.length
        ? listed.map(({ label, path, dimensions }) => `${label || '页 ' + path.join('/')} · ${footprintText(dimensions)}`).join('\n')
        : '无占地记录';
    element('entry-reasoning').textContent = entry.designReasoning || '待补充';
    element('entry-notes').textContent = entry.notes || '待补充';
    element('entry-source-row').hidden = !entry.sourcePath;
    element('entry-source').textContent = entry.sourcePath || '';
    element('entry-material-basis').textContent = entry.materialsSource === 'provided'
      ? '按保存的物品清单'
      : (entry.kind === 'blueprint_book' ? '各页合计。' : '') + '按蓝图统计实体、图块和附带物品。可填写实际物品清单。';
    const materials = entry.materials.map(({ name, count, quality, kind }) => {
      const row = document.createElement('li');
      const material = illustrated(kind, name);
      const amount = document.createElement('span');
      const qualityLabel = quality && (assets.get(`quality/${quality}`)?.label || quality);
      const type = entry.materialsSource === 'provided' ? '' : materialKinds[kind];
      if (qualityLabel || type) {
        const meta = document.createElement('small');
        meta.textContent = [qualityLabel, type].filter(Boolean).join(' · ');
        material.append(meta);
      }
      amount.textContent = number.format(count);
      row.append(material, amount);
      return row;
    });
    if (!materials.length) {
      const empty = document.createElement('li');
      empty.textContent = '无耗材记录';
      materials.push(empty);
    }
    element('entry-materials').replaceChildren(...materials);
    const pages = entry.pageFootprints.map(({ path, label }) => {
      const option = document.createElement('option');
      option.value = JSON.stringify(path);
      option.textContent = label || '页 ' + path.join('/');
      return option;
    });
    validationPage.replaceChildren(...pages);
    validationPage.hidden = entry.kind !== 'blueprint_book';
    element('entry-game').value = entry.tags.includes('太空时代') ? 'space-age' : 'base';
    element('entry-validation-report').hidden = true;
    announce('', false, 'entry-action-status');
    announce(rendering.has(entry.blueprintSha256) ? '正在生成封面…' : '', false, 'entry-render-status');
    announce(validating.has(entry.id) ? '服务端正在验证蓝图…' : '', false, 'entry-validation-status');
    showCapabilities();
    if (!detail.open) detail.showModal();
    detail.scrollTop = 0;
  }

  function currentRevision() {
    return new URLSearchParams(window.location.search).get('revision');
  }

  function setRevision(id) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('revision', id);
    else url.searchParams.delete('revision');
    if (id && !currentRevision()) window.history.pushState({ blueprintDialog: true }, '', url);
    else window.history.replaceState(id ? window.history.state : null, '', url);
  }

  async function readEntry(id) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw Error('无效的蓝图修订编号。');
    const { entry } = await (await request(api + '/' + id)).json();
    return entry;
  }

  async function select(id, { navigate = false } = {}) {
    const sequence = ++selectionSequence;
    const entry = await readEntry(id);
    await loadAssets([...entry.materials, ...flowRows(entry)]);
    if (sequence !== selectionSequence) return;
    if (navigate) setRevision(entry.id);
    showDetail(entry);
  }

  function syncDetail() {
    const revision = currentRevision();
    if (revision) select(revision).catch((error) => announce(error.message, true));
    else {
      ++selectionSequence;
      if (detail.open) detail.close();
    }
  }

  element('entry-close').addEventListener('click', () => detail.close());
  detail.addEventListener('close', () => {
    if (detail.open) return;
    ++selectionSequence;
    selected = undefined;
    if (document.activeElement === document.body) query.focus({ preventScroll: true });
    if (!currentRevision()) return;
    if (window.history.state?.blueprintDialog) window.history.back();
    else setRevision(null);
  });
  window.addEventListener('popstate', syncDetail);

  async function copyBlueprint(button, entryOrId) {
    if (button.dataset.copyState === 'pending') return;
    const label = button.querySelector('.copy-label');
    const status = typeof entryOrId === 'string' ? 'library-status' : 'entry-action-status';
    const resetCopy = () => {
      delete button.dataset.copyState;
      label.textContent = '复制字符串';
    };
    clearTimeout(copyTimeouts.get(button));
    button.dataset.copyState = 'pending';
    label.textContent = '正在读取…';
    try {
      const entry = typeof entryOrId === 'string' ? await readEntry(entryOrId) : entryOrId;
      try {
        await navigator.clipboard.writeText(entry.blueprint);
      } catch {
        const fallback = element('copy-fallback');
        fallback.value = entry.blueprint;
        if (!copyDialog.open) copyDialog.showModal();
        fallback.focus();
        fallback.select();
        return;
      }
      button.dataset.copyState = 'copied';
      label.textContent = '已复制';
      announce(`已复制「${titleOf(entry)}」，可在游戏中导入。`, false, status);
      copyTimeouts.set(button, setTimeout(resetCopy, 1800));
    } catch (error) {
      announce(error.message, true, status);
    } finally {
      if (button.dataset.copyState === 'pending') resetCopy();
    }
  }

  function openEditor(entry = null, initial = {}) {
    editing = entry;
    element('editor-title').textContent = entry ? '编辑蓝图修订' : '导入蓝图';
    const key = element('library-key');
    key.value = entry?.key ?? '';
    key.readOnly = Boolean(entry);
    element('editor-label').value = entry?.label ?? initial.label ?? '';
    element('editor-blueprint').value = entry?.blueprint ?? initial.blueprint ?? '';
    element('editor-reasoning').value = entry?.designReasoning || '';
    element('editor-notes').value = entry?.notes || '';
    element('editor-source').value = entry?.sourcePath || '';
    element('editor-tags').value = entry?.tags.join('，') || '';
    const exact = entry?.dimensions?.basis === 'provided' ? entry.dimensions : {};
    element('editor-width').value = exact.width ?? '';
    element('editor-height').value = exact.height ?? '';
    element('editor-materials').value = entry?.materialsSource === 'provided'
      ? entry.materials.map(({ name, count, quality }) => [name, count, quality].filter(Boolean).join(' ')).join('\n')
      : '';
    for (const [side, id, extra] of [
      ['inputs', 'editor-input-flows', 'supplyPerMinute'], ['outputs', 'editor-output-flows', 'measuredPerMinute'],
    ]) {
      element(id).value = entry?.flows?.[side].map(({ name, perMinute, kind, label, [extra]: supplemental }) =>
        [name, perMinute, kind, supplemental === undefined ? '' : `@${supplemental}`, label].filter(Boolean).join(' ')).join('\n') ?? '';
    }
    announce('', false, 'editor-status');
    editor.showModal();
  }

  element('library-add').addEventListener('click', () => openEditor());
  element('entry-edit').addEventListener('click', () => openEditor(selected));
  const cancelEdit = element('editor-cancel');
  cancelEdit.addEventListener('click', () => editor.close());
  editor.addEventListener('cancel', (event) => {
    if (editorButton.disabled) event.preventDefault();
  });

  element('library-save').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (editorButton.disabled) return;
    editorButton.disabled = true;
    cancelEdit.disabled = true;
    try {
      const width = element('editor-width').value;
      const height = element('editor-height').value;
      if (Boolean(width) !== Boolean(height)) throw Error('请一起填写占地宽度和高度。');
      const inputs = parseFlows('editor-input-flows', 'supplyPerMinute');
      const outputs = parseFlows('editor-output-flows', 'measuredPerMinute');
      const input = {
        blueprint: element('editor-blueprint').value.trim(),
        designReasoning: element('editor-reasoning').value.trim(),
        notes: element('editor-notes').value.trim(),
        sourcePath: element('editor-source').value.trim(),
        tags: element('editor-tags').value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
        materials: parseMaterials(element('editor-materials').value),
        dimensions: width ? { width: Number(width), height: Number(height) } : null,
        flows: inputs.length || outputs.length ? { inputs, outputs } : null,
      };
      const label = element('editor-label').value.trim();
      if (label || editing) input.label = label;
      if (!editing) input.key = element('library-key').value.trim();
      const path = editing ? api + '/' + editing.id : api;
      const { entry } = await (await request(path, input, editing ? 'PATCH' : 'POST')).json();
      await loadAssets([...entry.materials, ...flowRows(entry)]);
      editor.close();
      ++selectionSequence;
      setRevision(entry.id);
      showDetail(entry);
      announce(entry.completeness.ready ? '已保存蓝图。' : '已保存草稿，可补齐详情并生成封面。', false, 'entry-action-status');
      await refresh();
    } catch (error) {
      announce(error.message, true, editor.open ? 'editor-status' : 'entry-action-status');
    } finally {
      editorButton.disabled = false;
      cancelEdit.disabled = false;
    }
  });

  const deleteButton = element('entry-delete');
  deleteButton.addEventListener('click', () => {
    deleting = selected;
    element('delete-message').textContent = `将删除「${titleOf(deleting)}」的修订 ${deleting.id.slice(0, 8)}。`;
    deleteDialog.returnValue = 'cancel';
    deleteDialog.showModal();
  });

  deleteDialog.addEventListener('close', async () => {
    if (deleteDialog.returnValue !== 'delete') return;
    const removed = deleting;
    deleteButton.disabled = true;
    try {
      await request(api + '/' + removed.id, undefined, 'DELETE');
      if (detail.open && selected?.id === removed.id) detail.close();
      await refresh();
      announce('已删除该修订。');
    } catch (error) {
      announce(error.message, true, detail.open ? 'entry-action-status' : 'library-status');
    } finally {
      deleteButton.disabled = false;
    }
  });

  const entryCopy = element('entry-copy');
  entryCopy.addEventListener('click', () => copyBlueprint(entryCopy, selected));
  copyDialog.addEventListener('close', () => { element('copy-fallback').value = ''; });
  element('entry-inspect').addEventListener('click', () => {
    const entry = selected;
    setRevision(null);
    detail.close();
    openLayout(entry);
  });

  renderButton.addEventListener('click', async () => {
    const entry = selected;
    const hash = entry.blueprintSha256;
    rendering.add(hash);
    showCapabilities();
    announce('正在生成封面…', false, 'entry-render-status');
    try {
      const { entry: rendered } = await (await request(api + '/' + entry.id + '/thumbnail', {}, 'POST')).json();
      thumbnailVersions.set(hash, Date.now());
      const visible = selected;
      if (detail.open && visible?.blueprintSha256 === hash) {
        const updated = visible.id === entry.id ? rendered : await readEntry(visible.id);
        if (detail.open && selected?.id === visible.id) {
          selected = updated;
          showEntryCover(updated);
          announce('已保存封面。', false, 'entry-render-status');
        }
      }
      await refresh();
    } catch (error) {
      if (detail.open && selected?.blueprintSha256 === hash) announce(error.message, true, 'entry-render-status');
    } finally {
      rendering.delete(hash);
      showCapabilities();
    }
  });

  thumbnail.addEventListener('error', () => coverFailed(thumbnail, thumbnailPlaceholder));

  validateButton.addEventListener('click', async () => {
    const entry = selected;
    const game = element('entry-game').value;
    const pagePath = JSON.parse(validationPage.value || '[]');
    const report = element('entry-validation-report');
    validating.add(entry.id);
    showCapabilities();
    report.hidden = true;
    announce('服务端正在验证蓝图…', false, 'entry-validation-status');
    try {
      let blueprint = entry.blueprint;
      if (entry.kind === 'blueprint_book') {
        if (!pagePath.length) throw Error('蓝图书中没有可验证的单页。');
        const { document: book } = await (await request('/api/v1/blueprints/decode', { blueprint })).json();
        let page = book;
        for (const index of pagePath) page = page?.blueprint_book?.blueprints.find((child, ordinal) => (child.index ?? ordinal) === index);
        if (!page?.blueprint) throw Error('找不到选中的蓝图页。');
        ({ blueprint } = await (await request('/api/v1/blueprints/encode', { document: { blueprint: page.blueprint } })).json());
      }
      const result = await (await request('/api/v1/blueprints/validate', { blueprint, game })).json();
      if (!detail.open || selected?.id !== entry.id) return;
      const passed = result.passed ?? result.pass ?? result.report?.passed ?? result.report?.pass;
      announce(passed === true ? '服务端验证通过。' : passed === false ? '服务端验证未通过。' : '服务端已返回验证报告。', passed === false, 'entry-validation-status');
      report.textContent = JSON.stringify(result, null, 2);
      report.hidden = false;
    } catch (error) {
      if (detail.open && selected?.id === entry.id) announce(error.message, true, 'entry-validation-status');
    } finally {
      validating.delete(entry.id);
      showCapabilities();
    }
  });

  element('library-search').addEventListener('submit', (event) => {
    event.preventDefault();
    drawList();
  });
  query.addEventListener('input', (event) => {
    if (!event.isComposing) drawList();
  });
  query.addEventListener('compositionend', drawList);
  for (const filter of [kind, tag, sort, history]) filter.addEventListener('change', drawList);
  reset.addEventListener('click', () => {
    query.value = '';
    kind.querySelector('input[value=""]').checked = true;
    tag.value = '';
    history.checked = false;
    drawList();
    query.focus();
  });
  refresh().catch((error) => {
    element('library-empty-title').textContent = '无法读取蓝图库';
    element('library-empty-description').textContent = error.message;
  });
  request('/api/v1/health').then((response) => response.json()).then(({ capabilities: available }) => {
    capabilities = available ?? {};
    showCapabilities();
  }).catch((error) => announce(error.message, true));
  syncDetail();

  return { openEditor };
}
