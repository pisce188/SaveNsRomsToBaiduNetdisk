'use strict';

// ---------- 常量与工具 ----------

const DEFAULT_TITLE = '浅夏的 NS(switch) 游戏清单，持续更新！';
const STORAGE_TARGET = 'pan.targetDir';
const STORAGE_SELECTION = 'pan.selectedIds';
const SESSION_JOB = 'pan.jobId';

const ICONS = {
  link: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" aria-hidden="true"><path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 1 0-3.7-3.7l-.9.9M9.4 6.6a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 1 0 3.7 3.7l.9-.9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  copy: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true"><rect x="5.5" y="5.5" width="7" height="8" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="M10.5 5.5V4.1A1.6 1.6 0 0 0 8.9 2.5H4.1A1.6 1.6 0 0 0 2.5 4.1v4.8a1.6 1.6 0 0 0 1.6 1.6h1.4" stroke="currentColor" stroke-width="1.3"/></svg>',
  close:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  folder:
    '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" aria-hidden="true"><path d="M2.5 6.2A1.7 1.7 0 0 1 4.2 4.5h3.2l1.5 1.8h6.9a1.7 1.7 0 0 1 1.7 1.7v6.3a1.7 1.7 0 0 1-1.7 1.7H4.2a1.7 1.7 0 0 1-1.7-1.7V6.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  folderOpen:
    '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" aria-hidden="true"><path d="M3 8.2A2 2 0 0 1 5 6.2h4l1.8 2.2H19a2 2 0 0 1 2 2v7.4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8.2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  inbox:
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true"><path d="M4 13.5 6.4 5.8A2 2 0 0 1 8.3 4.4h7.4a2 2 0 0 1 1.9 1.4L20 13.5M4 13.5h4.2l1.2 2.3h5.2l1.2-2.3H20v4.1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4.1Z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warning:
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true"><path d="M12 4.5 21 20H3L12 4.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 10v4.2M12 17.2h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

const numberFmt = new Intl.NumberFormat('zh-CN');
function fmtNum(value) {
  const num = Number(value);
  return numberFmt.format(Number.isFinite(num) ? num : 0);
}

const dateFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const dateTimeFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
function formatDate(ms) {
  if (!ms) return '—';
  const date = new Date(Number(ms));
  if (Number.isNaN(date.getTime())) return '—';
  return dateFmt.format(date);
}
function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return dateTimeFmt.format(date);
}

function debounce(fn, delay) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

// ---------- 全局状态 ----------

const state = {
  meta: null,
  items: [],
  itemById: new Map(),
  filtered: [],
  pageItems: [],
  filters: { q: '', category: '', type: '', rec: '', hasBaiduOnly: true },
  page: 1,
  pageSize: 50,
  selected: new Set(),
  targetDir: '',
  account: { connected: false, uk: '' },
  status: null,
  dataLoading: true,
  dataError: '',
  waitingData: false,
  refreshPollTimer: null,
  refreshWasRunning: false,
  transferStarting: false,
  job: null,
  jobId: null,
  jobPollTimer: null,
  jobPollFailures: 0,
  jobNotifiedKey: null,
  jobCollapsed: false,
  modal: null,
  modalSeq: 0,
  dirRequestSeq: 0,
  afterLogin: null,
  dir: { path: '/', dirs: [], loading: false, error: '', onChosen: null },
};

const el = {};

function cacheElements() {
  const ids = [
    'sourceTitle',
    'dataMeta',
    'refreshBtn',
    'loginBtn',
    'stepLoginCard',
    'stepLoginBadge',
    'stepLoginState',
    'stepLoginDesc',
    'setupLoginBtn',
    'stepFolderCard',
    'stepFolderBadge',
    'stepFolderState',
    'stepFolderDesc',
    'setupFolderBtn',
    'stepSelectCard',
    'stepSelectBadge',
    'stepSelectState',
    'listPanel',
    'searchInput',
    'categoryFilter',
    'typeFilter',
    'recFilter',
    'hasBaiduOnly',
    'resetFiltersBtn',
    'resultSummary',
    'selectFilteredBtn',
    'resourceTable',
    'tableBody',
    'pageCheck',
    'loadingState',
    'loadingTitle',
    'loadingText',
    'emptyState',
    'pagination',
    'pageSizeSelect',
    'pageInfo',
    'pageControls',
    'selectionCountBtn',
    'selectedCount',
    'targetButton',
    'targetPathText',
    'clearSelectionBtn',
    'transferBtn',
    'jobPanel',
    'jobIcon',
    'jobTitle',
    'jobSubtitle',
    'jobBody',
    'jobCollapseBtn',
    'jobProgressFill',
    'jobProgressText',
    'jobStats',
    'jobList',
    'jobCancelBtn',
    'jobRetryBtn',
    'jobCloseBtn',
    'toastRoot',
    'modalRoot',
  ];
  for (const id of ids) el[id] = document.getElementById(id);
}

// ---------- 基础请求 ----------

async function api(path, { method = 'GET', body } = {}) {
  const options = { method, cache: 'no-store' };
  if (body !== undefined) {
    options.headers = { 'content-type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    const error = new Error('无法连接本机服务，请确认 npm start 仍在运行');
    error.code = 'LOCAL_NETWORK';
    throw error;
  }
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = null;
  }
  if (!response.ok) {
    const error = new Error(data?.message || `请求失败（HTTP ${response.status}）`);
    error.code = data?.error || `HTTP_${response.status}`;
    error.status = response.status;
    throw error;
  }
  return data ?? {};
}

// ---------- 提示 / 复制 ----------

function toast(message, type = 'info') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  el.toastRoot.appendChild(node);
  while (el.toastRoot.children.length > 4) {
    el.toastRoot.firstElementChild?.remove();
  }
  const timeout = type === 'error' ? 5200 : 3200;
  window.setTimeout(() => {
    node.classList.add('hide');
    window.setTimeout(() => node.remove(), 260);
  }, timeout);
}

async function copyText(text, successMessage = '已复制') {
  if (!text) return;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      throw new Error('clipboard unavailable');
    }
    toast(successMessage, 'success');
  } catch {
    try {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      const ok = document.execCommand('copy');
      helper.remove();
      if (!ok) throw new Error('copy failed');
      toast(successMessage, 'success');
    } catch {
      toast('复制失败，请手动选中链接复制', 'error');
    }
  }
}

// ---------- 状态同步 ----------

async function refreshStatus() {
  try {
    const status = await api('/api/status');
    state.status = status;
    const wasConnected = state.account.connected;
    state.account = status.baidu?.connected
      ? { connected: true, uk: status.baidu.uk || '' }
      : { connected: false, uk: '' };
    renderRefreshButton();
    if (wasConnected !== state.account.connected) {
      renderAccountButton();
      renderSetup();
      renderSelectionBar();
    }
    return status;
  } catch {
    return null;
  }
}

function markAccountDisconnected() {
  state.account = { connected: false, uk: '' };
  if (state.status) state.status.baidu = { connected: false };
  renderAccountButton();
  renderSetup();
  renderSelectionBar();
}

// ---------- 选择集合持久化 ----------

function restoreSelection() {
  state.selected = new Set();
  try {
    const raw = sessionStorage.getItem(STORAGE_SELECTION);
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        for (const id of list) if (typeof id === 'string') state.selected.add(id);
      }
    }
  } catch {
    state.selected = new Set();
  }
  try {
    const target = localStorage.getItem(STORAGE_TARGET);
    if (target) state.targetDir = target;
  } catch {
    state.targetDir = '';
  }
  state.jobId = sessionStorage.getItem(SESSION_JOB) || null;
}

function saveSelection() {
  try {
    sessionStorage.setItem(STORAGE_SELECTION, JSON.stringify([...state.selected]));
  } catch {
    // 忽略存储空间不足等异常
  }
}

function pruneSelection() {
  const valid = new Set();
  for (const item of state.items) {
    if (item.baidu.length > 0) valid.add(item.id);
  }
  let changed = false;
  for (const id of [...state.selected]) {
    if (!valid.has(id)) {
      state.selected.delete(id);
      changed = true;
    }
  }
  if (changed) saveSelection();
}

// ---------- 数据与筛选 ----------

async function loadItems() {
  state.dataLoading = true;
  state.dataError = '';
  if (!state.items.length) {
    renderList();
  }
  try {
    const payload = await api('/api/items');
    state.meta = payload.meta;
    state.items = Array.isArray(payload.items) ? payload.items : [];
    state.itemById = new Map(state.items.map((item) => [item.id, item]));
    state.waitingData = false;
    state.dataLoading = false;
    state.dataError = '';
    pruneSelection();
    rebuildFilterOptions();
    applyFilters({ resetPage: true });
    renderAll();
  } catch (error) {
    if (error.code === 'DATA_NOT_READY') {
      state.dataLoading = true;
      state.dataError = '';
      state.waitingData = true;
      renderAll();
      scheduleRefreshPoll(500);
      return;
    }
    state.dataLoading = false;
    state.waitingData = false;
    state.dataError = error.message || '加载资源清单失败';
    renderAll();
  }
}

function rebuildFilterOptions() {
  const counters = {
    category: new Map(),
    type: new Map(),
    rec: new Map(),
  };
  for (const item of state.items) {
    if (item.category) counters.category.set(item.category, (counters.category.get(item.category) || 0) + 1);
    if (item.type) counters.type.set(item.type, (counters.type.get(item.type) || 0) + 1);
    for (const rec of item.recommendations || []) {
      counters.rec.set(rec, (counters.rec.get(rec) || 0) + 1);
    }
  }
  const buildOptions = (map, allLabel) => {
    const rows = [...map.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'),
    );
    return (
      `<option value="">${esc(allLabel)}</option>` +
      rows
        .map(
          ([name, count]) =>
            `<option value="${esc(name)}">${esc(name)}（${fmtNum(count)}）</option>`,
        )
        .join('')
    );
  };

  el.categoryFilter.innerHTML = buildOptions(counters.category, '全部资源分类');
  el.typeFilter.innerHTML = buildOptions(counters.type, '全部游戏类型');
  el.recFilter.innerHTML = buildOptions(counters.rec, '全部推荐等级');

  el.categoryFilter.value = state.filters.category;
  if (el.categoryFilter.value !== state.filters.category) state.filters.category = '';
  el.categoryFilter.value = state.filters.category;

  el.typeFilter.value = state.filters.type;
  if (el.typeFilter.value !== state.filters.type) state.filters.type = '';
  el.typeFilter.value = state.filters.type;

  el.recFilter.value = state.filters.rec;
  if (el.recFilter.value !== state.filters.rec) state.filters.rec = '';
  el.recFilter.value = state.filters.rec;

  el.hasBaiduOnly.checked = state.filters.hasBaiduOnly;
}

function applyFilters({ resetPage = false } = {}) {
  const { q, category, type, rec, hasBaiduOnly } = state.filters;
  const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);

  state.filtered = state.items.filter((item) => {
    if (hasBaiduOnly && item.baidu.length === 0) return false;
    if (category && item.category !== category) return false;
    if (type && item.type !== type) return false;
    if (rec && !(item.recommendations || []).includes(rec)) return false;
    if (tokens.length) {
      const haystack = `${item.title} ${item.type} ${item.category} ${(item.recommendations || []).join(' ')} ${item.intro}`.toLowerCase();
      for (const token of tokens) {
        if (!haystack.includes(token)) return false;
      }
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
  state.page = resetPage ? 1 : Math.min(Math.max(1, state.page), totalPages);
}

function resetFilters() {
  state.filters = { q: '', category: '', type: '', rec: '', hasBaiduOnly: true };
  el.searchInput.value = '';
  el.categoryFilter.value = '';
  el.typeFilter.value = '';
  el.recFilter.value = '';
  el.hasBaiduOnly.checked = true;
  applyFilters({ resetPage: true });
  renderList();
}

// ---------- 渲染：头部 / 步骤 / 选择栏 ----------

function renderHeader() {
  const meta = state.meta;
  el.sourceTitle.textContent = meta?.sourceTitle || DEFAULT_TITLE;
  el.sourceTitle.title = el.sourceTitle.textContent;
  if (meta) {
    el.dataMeta.textContent = `共 ${fmtNum(meta.itemCount)} 条 · 带百度链接 ${fmtNum(meta.withBaidu)} 条 · 更新于 ${formatDateTime(meta.fetchedAt)}`;
  } else if (state.dataError) {
    el.dataMeta.textContent = '数据加载失败';
  } else {
    el.dataMeta.textContent = '正在加载数据…';
  }
}

function renderRefreshButton() {
  if (!el.refreshBtn) return;
  const job = state.status?.refresh || {};
  if (job.running) {
    el.refreshBtn.disabled = true;
    el.refreshBtn.innerHTML = `<span class="spinner spinner-sm" aria-hidden="true"></span><span>同步中${
      job.total ? ` ${fmtNum(job.processed)}/${fmtNum(job.total)}` : '…'
    }</span>`;
  } else {
    el.refreshBtn.disabled = false;
    el.refreshBtn.textContent = '刷新数据';
  }
}

function renderAccountButton() {
  if (!el.loginBtn) return;
  if (state.account.connected) {
    el.loginBtn.innerHTML = '<span class="status-dot online"></span>百度网盘已连接';
    el.loginBtn.title = state.account.uk ? `账号 uk：${state.account.uk}` : '已连接百度网盘';
  } else {
    el.loginBtn.textContent = '连接百度网盘';
    el.loginBtn.title = '填写百度网盘 Cookie';
  }
}

function renderSetup() {
  const connected = state.account.connected;
  el.stepLoginCard.classList.toggle('done', connected);
  el.stepLoginBadge.textContent = connected ? '✓' : '1';
  el.stepLoginState.textContent = connected ? '已连接' : '未连接';
  el.stepLoginState.title = state.account.uk ? `账号 uk ${state.account.uk}` : '';
  el.stepLoginDesc.textContent = connected
    ? `百度网盘会话已保存在本机服务内存中${state.account.uk ? `（uk ${state.account.uk}）` : ''}；如失效可重新填写 Cookie。`
    : '粘贴已登录网盘网页版的 Cookie，用于读取目录和转存。';
  el.setupLoginBtn.textContent = connected ? '更换 Cookie' : '填写 Cookie';

  const hasTarget = Boolean(state.targetDir);
  el.stepFolderCard.classList.toggle('done', hasTarget);
  el.stepFolderBadge.textContent = hasTarget ? '✓' : '2';
  el.stepFolderState.textContent = hasTarget ? '已选择' : '未选择';
  el.stepFolderState.title = state.targetDir || '';
  el.stepFolderDesc.textContent = hasTarget
    ? `目标目录：${state.targetDir}`
    : '选一个你百度网盘里已有的文件夹作为保存位置。';
  el.setupFolderBtn.textContent = hasTarget ? '更改目录' : '选择目录';

  const selected = state.selected.size;
  el.stepSelectCard.classList.toggle('done', selected > 0);
  el.stepSelectBadge.textContent = selected > 0 ? '✓' : '3';
  el.stepSelectState.textContent = selected > 0 ? `${fmtNum(selected)} 项待转存` : '未选择';
}

function renderSelectionBar() {
  const count = state.selected.size;
  el.selectedCount.textContent = fmtNum(count);
  el.selectionCountBtn.classList.toggle('has-none', count === 0);
  el.selectionCountBtn.disabled = count === 0;
  el.clearSelectionBtn.hidden = count === 0;

  const busy =
    state.transferStarting ||
    state.job?.status === 'running' ||
    Boolean(state.status?.transfer?.activeJobId && !state.job);
  el.transferBtn.disabled = count === 0 || busy;
  el.transferBtn.textContent = state.transferStarting
    ? '正在创建任务…'
    : state.job?.status === 'running'
      ? '转存进行中…'
      : busy
        ? '已有任务进行中'
        : '开始转存';

  if (state.targetDir) {
    el.targetPathText.textContent = state.targetDir;
    el.targetPathText.classList.remove('empty');
    el.targetPathText.title = state.targetDir;
  } else {
    el.targetPathText.textContent = '未选择目录';
    el.targetPathText.classList.add('empty');
    el.targetPathText.title = '';
  }
}

// ---------- 渲染：列表 ----------

function renderToolbarSummary() {
  const activeFilters =
    state.filters.q !== '' ||
    state.filters.category !== '' ||
    state.filters.type !== '' ||
    state.filters.rec !== '' ||
    !state.filters.hasBaiduOnly;
  el.resetFiltersBtn.hidden = !activeFilters;

  if (!state.items.length) {
    if (state.dataError) {
      el.resultSummary.textContent = '资源清单加载失败';
      el.selectFilteredBtn.disabled = true;
      el.selectFilteredBtn.textContent = '选择筛选结果';
    } else {
      el.resultSummary.textContent = '正在加载资源清单…';
      el.selectFilteredBtn.disabled = true;
      el.selectFilteredBtn.textContent = '选择筛选结果';
    }
    return;
  }

  const filtered = state.filtered;
  const targets = filtered.filter((item) => item.baidu.length > 0);
  const missing = targets.filter((item) => !state.selected.has(item.id)).length;
  el.resultSummary.innerHTML = `筛选结果 <strong>${fmtNum(filtered.length)}</strong> 条<span class="sep">·</span>可转存 <strong>${fmtNum(targets.length)}</strong> 条<span class="sep">·</span>全部资源 <strong>${fmtNum(state.items.length)}</strong> 条`;

  if (targets.length === 0) {
    el.selectFilteredBtn.disabled = true;
    el.selectFilteredBtn.textContent = '无可转存项';
  } else if (missing === 0) {
    el.selectFilteredBtn.disabled = true;
    el.selectFilteredBtn.textContent = `筛选结果已全选（${fmtNum(targets.length)}）`;
  } else {
    el.selectFilteredBtn.disabled = false;
    el.selectFilteredBtn.textContent = `选择筛选结果（${fmtNum(missing)}）`;
  }
}

function recMeta(label) {
  const text = String(label || '');
  if (text.startsWith('S+')) return { short: 'S+', cls: 'rec-splus' };
  if (text.startsWith('S（') || text.startsWith('S(')) return { short: 'S', cls: 'rec-s' };
  if (text.startsWith('A')) return { short: 'A', cls: 'rec-a' };
  if (text.startsWith('B')) return { short: 'B', cls: 'rec-b' };
  if (text.startsWith('C')) return { short: 'C', cls: 'rec-c' };
  if (text.includes('任天堂第一方')) return { short: '第一方', cls: 'rec-first' };
  if (text.includes('新版本')) return { short: '新版本', cls: 'rec-new' };
  if (text.includes('其他')) return { short: '其他', cls: 'rec-other' };
  return { short: text, cls: 'rec-other' };
}

function renderRecommendations(list) {
  if (!list || !list.length) return '<span class="cell-muted">—</span>';
  return `<div class="rec-list">${list
    .map((label) => {
      const meta = recMeta(label);
      return `<span class="rec-pill ${meta.cls}" title="${esc(label)}">${esc(meta.short)}</span>`;
    })
    .join('')}</div>`;
}

function renderTableRows() {
  const perPage = state.pageSize;
  const totalPages = Math.max(1, Math.ceil(state.filtered.length / perPage));
  if (state.page > totalPages) state.page = totalPages;
  if (state.page < 1) state.page = 1;
  const start = (state.page - 1) * perPage;
  state.pageItems = state.filtered.slice(start, start + perPage);

  el.tableBody.innerHTML = state.pageItems
    .map((item) => {
      const selected = state.selected.has(item.id);
      const hasBaidu = item.baidu.length > 0;
      const link = item.baidu[0];
      const firstLine = item.intro ? item.intro.split('\n')[0] : '';
      const introHtml = firstLine ? `<p class="row-intro">${esc(firstLine)}</p>` : '';
      let linkHtml;
      if (hasBaidu) {
        const extra = item.baidu.length > 1 ? `<span class="pwd-text">+${item.baidu.length - 1}</span>` : '';
        const pwd = link.pwd ? `<span class="pwd-text">码 ${esc(link.pwd)}</span>` : '';
        linkHtml = `<div class="link-cell"><span class="link-pill">${ICONS.link} 链接</span>${pwd}${extra}<button class="mini-icon-btn" type="button" data-action="copy-link" data-id="${esc(item.id)}" title="复制百度网盘链接" aria-label="复制 ${esc(item.title)} 的百度网盘链接">${ICONS.copy}</button></div>`;
      } else {
        linkHtml = '<span class="no-link">无百度链接</span>';
      }
      return `<tr class="${selected ? 'selected' : ''}" data-id="${esc(item.id)}">
  <td class="col-check"><input class="row-check" type="checkbox" data-id="${esc(item.id)}" ${selected ? 'checked' : ''} ${hasBaidu ? '' : 'disabled title="该条没有百度网盘链接"'} aria-label="选择 ${esc(item.title)}" /></td>
  <td class="cell-title"><button class="title-btn" type="button" data-action="detail" data-id="${esc(item.id)}">${esc(item.title)}</button>${introHtml}</td>
  <td>${item.type ? `<span class="tag tag-type">${esc(item.type)}</span>` : '<span class="cell-muted">—</span>'}</td>
  <td>${item.category ? `<span class="tag tag-cat" title="${esc(item.category)}">${esc(item.category)}</span>` : '<span class="cell-muted">—</span>'}</td>
  <td>${renderRecommendations(item.recommendations)}</td>
  <td><span class="date-text">${formatDate(item.updatedAt)}</span></td>
  <td>${linkHtml}</td>
</tr>`;
    })
    .join('');
  updatePageCheck();
}

function updatePageCheck() {
  const selectable = state.pageItems.filter((item) => item.baidu.length > 0);
  const checked = selectable.filter((item) => state.selected.has(item.id)).length;
  el.pageCheck.disabled = selectable.length === 0;
  el.pageCheck.checked = selectable.length > 0 && checked === selectable.length;
  el.pageCheck.indeterminate = checked > 0 && checked < selectable.length;
}

function paginationItems(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = new Set([1, total]);
  for (let page = current - 1; page <= current + 1; page += 1) {
    if (page > 1 && page < total) pages.add(page);
  }
  if (current <= 3) {
    for (const page of [2, 3, 4]) if (page < total) pages.add(page);
  }
  if (current >= total - 2) {
    for (const page of [total - 3, total - 2, total - 1]) if (page > 1) pages.add(page);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const out = [];
  let previous = null;
  for (const page of sorted) {
    if (previous !== null && page - previous > 1) out.push('…');
    out.push(page);
    previous = page;
  }
  return out;
}

function renderPagination() {
  if (!state.filtered.length) {
    el.pagination.hidden = true;
    el.pageInfo.textContent = '';
    el.pageControls.innerHTML = '';
    return;
  }
  el.pagination.hidden = false;
  const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;
  el.pageSizeSelect.value = String(state.pageSize);
  el.pageInfo.textContent = `第 ${fmtNum(state.page)} / ${fmtNum(totalPages)} 页 · 共 ${fmtNum(state.filtered.length)} 条`;

  const pages = paginationItems(state.page, totalPages);
  const prevDisabled = state.page <= 1;
  const nextDisabled = state.page >= totalPages;
  el.pageControls.innerHTML =
    `<button class="page-btn" type="button" data-page="${state.page - 1}" ${prevDisabled ? 'disabled' : ''} aria-label="上一页">‹</button>` +
    pages
      .map((page) =>
        page === '…'
          ? '<span class="page-ellipsis">…</span>'
          : `<button class="page-btn${page === state.page ? ' active' : ''}" type="button" data-page="${page}" ${page === state.page ? 'aria-current="page"' : ''}>${page}</button>`,
      )
      .join('') +
    `<button class="page-btn" type="button" data-page="${state.page + 1}" ${nextDisabled ? 'disabled' : ''} aria-label="下一页">›</button>`;
}

function showEmptyState({ icon = ICONS.inbox, title, desc, action = '' }) {
  el.emptyState.innerHTML = `<div class="state-icon">${icon}</div><div class="state-title">${esc(title)}</div><div>${esc(desc)}</div>${action ? `<div class="state-actions">${action}</div>` : ''}`;
  el.emptyState.hidden = false;
}

function renderList() {
  renderToolbarSummary();

  if (!state.items.length) {
    el.resourceTable.hidden = true;
    el.pagination.hidden = true;
    el.pageInfo.textContent = '';
    el.pageControls.innerHTML = '';
    if (state.dataError) {
      el.loadingState.hidden = true;
      showEmptyState({
        icon: ICONS.warning,
        title: '资源清单加载失败',
        desc: state.dataError,
        action:
          '<button class="btn btn-primary btn-sm" type="button" data-empty-action="retry-load">重新加载</button>',
      });
    } else {
      el.emptyState.hidden = true;
      el.loadingState.hidden = false;
      const refresh = state.status?.refresh || {};
      el.loadingTitle.textContent = refresh.running
        ? '正在从飞书同步资源清单…'
        : '正在加载资源清单…';
      el.loadingText.textContent =
        refresh.running && refresh.total
          ? `已同步 ${fmtNum(refresh.processed)} / ${fmtNum(refresh.total)} 条记录，完成后会自动显示。`
          : '首次启动会从飞书同步全部记录，请稍候。';
    }
    return;
  }

  if (!state.filtered.length) {
    el.resourceTable.hidden = true;
    el.pagination.hidden = true;
    el.loadingState.hidden = true;
    el.pageInfo.textContent = '';
    el.pageControls.innerHTML = '';
    showEmptyState({
      title: '没有符合条件的资源',
      desc: '换一个关键词，或调整分类、类型、推荐等级筛选后再试。',
      action:
        '<button class="btn btn-ghost btn-sm" type="button" data-empty-action="reset-filters">重置筛选</button>',
    });
    return;
  }

  el.loadingState.hidden = true;
  el.emptyState.hidden = true;
  el.resourceTable.hidden = false;
  el.pagination.hidden = false;
  renderTableRows();
  renderPagination();
}

function updateLoadingProgress() {
  renderRefreshButton();
  if (state.items.length || state.dataError) return;
  const refresh = state.status?.refresh || {};
  el.loadingState.hidden = false;
  el.emptyState.hidden = true;
  el.resourceTable.hidden = true;
  el.pagination.hidden = true;
  el.loadingTitle.textContent = refresh.running
    ? '正在从飞书同步资源清单…'
    : '正在加载资源清单…';
  el.loadingText.textContent =
    refresh.running && refresh.total
      ? `已同步 ${fmtNum(refresh.processed)} / ${fmtNum(refresh.total)} 条记录，完成后会自动显示。`
      : '首次启动会从飞书同步全部记录，请稍候。';
}

function renderAll() {
  renderHeader();
  renderRefreshButton();
  renderAccountButton();
  renderSetup();
  renderList();
  renderSelectionBar();
  renderJobPanel();
}

function selectionChanged({ rerenderTable = false } = {}) {
  saveSelection();
  if (rerenderTable) renderTableRows();
  else updatePageCheck();
  renderToolbarSummary();
  renderSelectionBar();
  renderSetup();
}

// ---------- 刷新数据 ----------

function scheduleRefreshPoll(delay = 600) {
  if (state.refreshPollTimer) window.clearTimeout(state.refreshPollTimer);
  state.refreshPollTimer = window.setTimeout(pollRefresh, delay);
}

async function pollRefresh() {
  state.refreshPollTimer = null;
  const status = await refreshStatus();
  if (!status) {
    scheduleRefreshPoll(1600);
    return;
  }
  const refresh = status.refresh || {};
  if (refresh.running) {
    state.refreshWasRunning = true;
    updateLoadingProgress();
    scheduleRefreshPoll(650);
    return;
  }
  const justFinished = state.refreshWasRunning;
  state.refreshWasRunning = false;
  updateLoadingProgress();

  if (refresh.error && (justFinished || state.waitingData)) {
    if (justFinished) toast(`数据刷新失败：${refresh.error}`, 'error');
    if (state.waitingData) {
      state.waitingData = false;
      state.dataLoading = false;
      state.dataError = refresh.error || '同步失败';
      renderAll();
    }
    return;
  }
  if (justFinished || state.waitingData) {
    const wasWaiting = state.waitingData;
    state.waitingData = false;
    await loadItems();
    if (justFinished && !wasWaiting && !state.dataError) {
      toast(`数据已刷新：共 ${fmtNum(state.meta?.itemCount || 0)} 条资源`, 'success');
    }
  }
}

async function triggerRefresh() {
  if (state.status?.refresh?.running) {
    state.refreshWasRunning = true;
    scheduleRefreshPoll(300);
    return;
  }
  el.refreshBtn.disabled = true;
  try {
    const response = await api('/api/refresh', { method: 'POST' });
    if (!state.status) state.status = {};
    state.status.refresh = response.refresh;
    state.refreshWasRunning = true;
    renderRefreshButton();
    updateLoadingProgress();
    scheduleRefreshPoll(450);
  } catch (error) {
    toast(error.message || '触发刷新失败', 'error');
    await refreshStatus();
    renderRefreshButton();
    renderList();
  }
}

// ---------- 转存任务 ----------

function stopJobPolling() {
  if (state.jobPollTimer) {
    window.clearTimeout(state.jobPollTimer);
    state.jobPollTimer = null;
  }
}

function scheduleJobPoll(delay = 700) {
  stopJobPolling();
  state.jobPollTimer = window.setTimeout(pollJob, delay);
}

function taskStatusKey(job) {
  return `${job.id}:${job.status}`;
}

function notifyJobFinished(job) {
  const key = taskStatusKey(job);
  if (state.jobNotifiedKey === key) return;
  state.jobNotifiedKey = key;
  const counts = job.counts || {};
  if (job.status === 'cancelled') {
    toast(`任务已取消：成功 ${fmtNum(counts.success || 0)} 项，失败 ${fmtNum(counts.failed || 0)} 项`, 'info');
  } else if ((counts.failed || 0) > 0) {
    toast(`转存完成：成功 ${fmtNum(counts.success || 0)} 项，失败 ${fmtNum(counts.failed || 0)} 项`, 'error');
  } else {
    toast(`转存完成：成功 ${fmtNum(counts.success || 0)} 项`, 'success');
  }
}

async function attachJob(jobId, { fromStorage = false } = {}) {
  stopJobPolling();
  try {
    const { job } = await api(`/api/transfer/jobs/${encodeURIComponent(jobId)}`);
    state.job = job;
    state.jobId = job.id;
    state.jobPollFailures = 0;
    sessionStorage.setItem(SESSION_JOB, job.id);
    if (job.status === 'running') {
      state.jobNotifiedKey = null;
      renderJobPanel();
      renderSelectionBar();
      scheduleJobPoll(600);
    } else {
      state.jobNotifiedKey = taskStatusKey(job);
      renderJobPanel();
      renderSelectionBar();
    }
  } catch (error) {
    if (error.status === 404) {
      if (fromStorage || state.jobId === jobId) {
        if (state.jobId === jobId) {
          state.job = null;
          state.jobId = null;
          sessionStorage.removeItem(SESSION_JOB);
          el.jobPanel.hidden = true;
          renderSelectionBar();
        }
      }
    } else {
      console.warn('读取转存任务失败：', error.message);
    }
  }
}

async function pollJob() {
  state.jobPollTimer = null;
  if (!state.jobId) return;
  try {
    const { job } = await api(`/api/transfer/jobs/${encodeURIComponent(state.jobId)}`);
    state.jobPollFailures = 0;
    const previousStatus = state.job?.status;
    state.job = job;
    if (job.status === 'running') {
      renderJobPanel();
      renderSelectionBar();
      scheduleJobPoll(750);
      return;
    }
    renderJobPanel();
    renderSelectionBar();
    if (previousStatus === 'running' || state.jobNotifiedKey === null) {
      notifyJobFinished(job);
    }
    refreshStatus().then(() => renderSelectionBar());
  } catch (error) {
    if (error.status === 404) {
      clearJobPanel();
      return;
    }
    state.jobPollFailures += 1;
    if (state.jobPollFailures >= 8) {
      toast('无法获取转存任务进度，请检查本机服务是否仍在运行', 'error');
      state.jobPollFailures = 0;
    }
    scheduleJobPoll(1600);
  }
}

function visibleJobTasks(tasks) {
  if (tasks.length <= 200) return { list: tasks, note: '' };
  const picked = [];
  const seen = new Set();
  const add = (items, limit) => {
    let added = 0;
    for (const task of items) {
      if (added >= limit) break;
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      picked.push(task);
      added += 1;
    }
  };
  add(tasks.filter((task) => task.status === 'failed'), 80);
  add(tasks.filter((task) => task.status === 'running'), 10);
  add(tasks.filter((task) => task.status === 'pending'), 20);
  add(tasks.filter((task) => task.status === 'cancelled'), 20);
  add(tasks.filter((task) => task.status === 'success').slice(-50), 50);
  const order = new Map(tasks.map((task, index) => [task.id, index]));
  picked.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return {
    list: picked,
    note: `共 ${fmtNum(tasks.length)} 项，仅展示失败 / 进行中及最近的部分结果（${fmtNum(picked.length)} 项）`,
  };
}

function renderJobPanel() {
  const job = state.job;
  if (!job) {
    el.jobPanel.hidden = true;
    return;
  }
  el.jobPanel.hidden = false;
  el.jobPanel.classList.toggle('collapsed', state.jobCollapsed);
  el.jobCollapseBtn.setAttribute('aria-label', state.jobCollapsed ? '展开任务面板' : '折叠任务面板');
  el.jobSubtitle.textContent = `目标目录：${job.targetDir}`;
  el.jobSubtitle.title = job.targetDir;

  const counts = job.counts || { pending: 0, running: 0, success: 0, failed: 0, cancelled: 0 };
  let iconState = 'done';
  if (job.status === 'running') iconState = 'running';
  else if (job.status === 'cancelled') iconState = 'cancelled';
  else if ((counts.failed || 0) > 0 && (counts.success || 0) === 0) iconState = 'failed';
  el.jobIcon.className = `job-icon ${iconState}`;

  if (job.status === 'running') el.jobTitle.textContent = '正在转存';
  else if (job.status === 'cancelled') el.jobTitle.textContent = '转存已取消';
  else el.jobTitle.textContent = (counts.failed || 0) > 0 ? '转存完成（有失败）' : '转存完成';

  const total = job.total || job.tasks.length;
  const completed = (counts.success || 0) + (counts.failed || 0) + (counts.cancelled || 0);
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  el.jobProgressFill.style.width = `${percent}%`;
  el.jobProgressText.textContent = `${fmtNum(completed)} / ${fmtNum(total)}`;

  const chips = [];
  if (counts.running > 0) chips.push(`<span class="stat-chip running">进行中 ${fmtNum(counts.running)}</span>`);
  if (counts.pending > 0) chips.push(`<span class="stat-chip">待处理 ${fmtNum(counts.pending)}</span>`);
  chips.push(`<span class="stat-chip success">成功 ${fmtNum(counts.success || 0)}</span>`);
  if ((counts.failed || 0) > 0) chips.push(`<span class="stat-chip failed">失败 ${fmtNum(counts.failed)}</span>`);
  if ((counts.cancelled || 0) > 0) chips.push(`<span class="stat-chip cancelled">已取消 ${fmtNum(counts.cancelled)}</span>`);
  el.jobStats.innerHTML = chips.join('');

  const { list, note } = visibleJobTasks(job.tasks || []);
  el.jobList.innerHTML =
    list
      .map((task) => {
        const message = task.message || (task.status === 'pending' ? '等待中' : '');
        return `<li class="job-item ${esc(task.status)}" title="${esc(task.url)}">
  <span class="job-dot" aria-hidden="true"></span>
  <div class="job-item-main"><div class="job-item-title">${esc(task.title)}</div><div class="job-item-msg">${esc(message)}</div></div>
</li>`;
      })
      .join('') + (note ? `<li class="job-list-note">${esc(note)}</li>` : '');

  el.jobCancelBtn.hidden = job.status !== 'running';
  el.jobCancelBtn.disabled = job.cancelRequested;
  el.jobCancelBtn.textContent = job.cancelRequested ? '正在取消…' : '取消任务';
  el.jobRetryBtn.hidden = !(job.status !== 'running' && (counts.failed || 0) > 0);
  el.jobRetryBtn.textContent = `重试失败项（${fmtNum(counts.failed || 0)}）`;
  el.jobCloseBtn.hidden = job.status === 'running';
}

function clearJobPanel() {
  stopJobPolling();
  state.job = null;
  state.jobId = null;
  state.jobNotifiedKey = null;
  state.jobCollapsed = false;
  sessionStorage.removeItem(SESSION_JOB);
  el.jobPanel.hidden = true;
  renderSelectionBar();
}

async function startTransfer(ids) {
  if (!ids.length) return;
  state.transferStarting = true;
  renderSelectionBar();
  try {
    const response = await api('/api/transfer', {
      method: 'POST',
      body: { ids, targetDir: state.targetDir },
    });
    const job = response.job;
    state.job = job;
    state.jobId = job.id;
    state.jobNotifiedKey = null;
    state.jobPollFailures = 0;
    state.jobCollapsed = false;
    sessionStorage.setItem(SESSION_JOB, job.id);
    renderJobPanel();
    renderSelectionBar();
    toast(`已开始转存 ${fmtNum(job.total)} 项到 ${job.targetDir}`, 'success');
    scheduleJobPoll(500);
  } catch (error) {
    if (['BAIDU_NOT_CONNECTED', 'BAIDU_COOKIE_EXPIRED'].includes(error.code)) {
      state.account = { connected: false, uk: '' };
      if (state.status) state.status.baidu = { connected: false };
      renderAccountButton();
      renderSetup();
      toast(error.message, 'error');
      openLoginModal({
        reason: error.message,
        afterLogin: () => startTransfer(ids),
      });
    } else if (error.code === 'TRANSFER_BUSY') {
      toast(error.message, 'info');
      await refreshStatus();
      if (state.status?.transfer?.activeJobId) {
        attachJob(state.status.transfer.activeJobId);
      }
    } else if (error.code === 'TARGET_NOT_FOUND' || error.code === 'INVALID_TARGET') {
      toast(error.message, 'error');
      state.targetDir = '';
      try {
        localStorage.removeItem(STORAGE_TARGET);
      } catch {
        // ignore
      }
      renderSetup();
      openDirModal('/', { onChosen: () => startTransfer(ids) });
    } else {
      toast(error.message || '开始转存失败', 'error');
    }
  } finally {
    state.transferStarting = false;
    renderSelectionBar();
  }
}

function selectedTransferIds() {
  const ids = [];
  for (const item of state.items) {
    if (state.selected.has(item.id) && item.baidu.length > 0) ids.push(item.id);
  }
  return ids;
}

function startSelectedTransfer() {
  const ids = selectedTransferIds();
  if (!ids.length) {
    toast('请先勾选至少一条带百度网盘链接的资源', 'info');
    return;
  }
  startTransfer(ids);
}

function onTransferClick() {
  if (state.selected.size === 0) return;
  if (state.transferStarting || state.job?.status === 'running') {
    toast('当前转存任务仍在进行，请稍候', 'info');
    return;
  }
  if (!state.account.connected) {
    openLoginModal({
      reason: '开始转存前需要先连接百度网盘。',
      afterLogin: () => {
        if (!state.targetDir) openDirModal('/', { onChosen: startSelectedTransfer });
        else startSelectedTransfer();
      },
    });
    return;
  }
  if (!state.targetDir) {
    openDirModal('/', { onChosen: startSelectedTransfer });
    return;
  }
  startSelectedTransfer();
}

async function cancelJob() {
  if (!state.job || state.job.status !== 'running' || state.job.cancelRequested) return;
  el.jobCancelBtn.disabled = true;
  el.jobCancelBtn.textContent = '正在取消…';
  try {
    const { job } = await api(`/api/transfer/jobs/${encodeURIComponent(state.job.id)}/cancel`, {
      method: 'POST',
    });
    state.job = job;
    renderJobPanel();
    toast('已请求取消：当前这一项完成后停止剩余任务', 'info');
  } catch (error) {
    toast(error.message || '取消任务失败', 'error');
    if (state.job) {
      el.jobCancelBtn.disabled = false;
      el.jobCancelBtn.textContent = '取消任务';
    }
  }
}

function retryFailedTasks() {
  const failed = (state.job?.tasks || []).filter((task) => task.status === 'failed');
  const ids = [...new Set(failed.map((task) => task.itemId))];
  if (!ids.length) {
    toast('没有失败项需要重试', 'info');
    return;
  }
  const needsLogin = failed.some((task) => task.errorCode === 'AUTH');
  if (!state.account.connected || needsLogin) {
    openLoginModal({
      reason: '部分失败项可能是登录状态失效导致的，请重新连接百度网盘后再重试。',
      afterLogin: () => {
        if (!state.targetDir) openDirModal('/', { onChosen: () => startTransfer(ids) });
        else startTransfer(ids);
      },
    });
    return;
  }
  if (!state.targetDir) {
    openDirModal('/', { onChosen: () => startTransfer(ids) });
    return;
  }
  startTransfer(ids);
}

// ---------- 弹窗通用 ----------

function modalHeader(title, subtitle = '') {
  return `<div class="modal-header"><div class="modal-header-main"><h2>${esc(title)}</h2>${
    subtitle ? `<p>${esc(subtitle)}</p>` : ''
  }</div><button class="modal-close" type="button" data-modal-close="1" aria-label="关闭弹窗">${ICONS.close}</button></div>`;
}

function openModal(html, { className = '', kind = '', onOpen = null } = {}) {
  el.modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-close="1"></div><div class="modal ${className}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  el.modalRoot.hidden = false;
  document.body.classList.add('modal-open');
  state.modal = kind || 'generic';
  state.modalSeq += 1;
  const dialog = el.modalRoot.querySelector('.modal');
  dialog?.focus({ preventScroll: true });
  onOpen?.();
}

function closeModal() {
  if (el.modalRoot.hidden) return;
  state.modalSeq += 1;
  state.dirRequestSeq += 1;
  el.modalRoot.hidden = true;
  el.modalRoot.innerHTML = '';
  document.body.classList.remove('modal-open');
  state.modal = null;
  state.afterLogin = null;
}

// ---------- 登录弹窗 ----------

function openLoginModal({ reason = '', afterLogin = null } = {}) {
  state.afterLogin = typeof afterLogin === 'function' ? afterLogin : null;
  const connected = state.account.connected;
  const html = `<form id="loginForm" novalidate>
${modalHeader('连接百度网盘', 'Cookie 仅保存在本机服务的内存中，不写入磁盘、不发送给第三方。')}
<div class="modal-body">
  ${reason ? `<div class="form-error">${esc(reason)}</div>` : ''}
  ${
    connected
      ? `<div class="connected-box"><span class="status-dot online"></span><div><strong>当前已连接百度网盘</strong><span>${
          state.account.uk ? `账号 uk：${esc(state.account.uk)}` : '会话已通过校验'
        }；在下方重新填写可更换账号。</span></div></div>`
      : ''
  }
  <div class="notice-box">
    <strong>如何获取 Cookie</strong>
    <ol class="step-list">
      <li>用浏览器登录并打开 <a href="https://pan.baidu.com/disk/main" target="_blank" rel="noopener noreferrer">pan.baidu.com/disk/main</a>（建议用无痕窗口）。</li>
      <li>按 <kbd>F12</kbd> 打开开发者工具，切到「网络（Network）」，刷新页面。</li>
      <li>在请求列表中点开 <code>main</code>，在「标头（Headers）」里找到请求头 <code>Cookie:</code>，复制整行内容。</li>
      <li>粘贴到下面（至少需要包含 <code>BDUSS</code> 和 <code>STOKEN</code>）。</li>
    </ol>
  </div>
  <div class="form-field">
    <label class="field-label" for="cookieInput">Cookie 内容</label>
    <textarea id="cookieInput" class="cookie-input" spellcheck="false" autocomplete="off" placeholder="BDUSS=...; STOKEN=...; ..."></textarea>
    <p class="form-hint">验证成功后服务端只在内存中保留会话；重启服务后需重新填写。Cookie 等同于登录凭据，请勿发给他人。</p>
  </div>
  <div class="form-error" id="loginError" hidden></div>
</div>
<div class="modal-footer">
  ${connected ? '<button class="btn btn-text btn-sm left" type="button" data-modal-action="logout">断开连接</button>' : '<span class="left"></span>'}
  <button class="btn btn-ghost btn-sm" type="button" data-modal-close="1">取消</button>
  <button class="btn btn-primary btn-sm" type="submit" id="loginSubmitBtn">验证并连接</button>
</div>
</form>`;
  openModal(html, {
    kind: 'login',
    onOpen: () => {
      window.setTimeout(() => document.getElementById('cookieInput')?.focus(), 40);
    },
  });
}

async function submitLogin() {
  const form = document.getElementById('loginForm');
  if (!form) return;
  const input = document.getElementById('cookieInput');
  const errorEl = document.getElementById('loginError');
  const submitBtn = document.getElementById('loginSubmitBtn');
  if (!input || !errorEl || !submitBtn) return;

  const showError = (message) => {
    errorEl.textContent = message;
    errorEl.hidden = false;
  };
  const modalSeqAtSubmit = state.modalSeq;
  const afterAtSubmit = state.afterLogin;
  const cookie = input.value.trim();
  if (!cookie) {
    showError('请先粘贴 Cookie 内容。');
    input.focus();
    return;
  }

  submitBtn.disabled = true;
  submitBtn.innerHTML = '<span class="spinner spinner-sm" aria-hidden="true"></span>验证中…';
  errorEl.hidden = true;
  try {
    const response = await api('/api/baidu/login', { method: 'POST', body: { cookie } });
    state.account = { connected: true, uk: response.uk || '' };
    if (state.status) state.status.baidu = { connected: true, uk: state.account.uk };
    const stillSameModal = state.modalSeq === modalSeqAtSubmit && !el.modalRoot.hidden;
    if (stillSameModal) {
      closeModal();
      renderAll();
      toast('百度网盘连接成功', 'success');
      if (typeof afterAtSubmit === 'function') {
        try {
          afterAtSubmit();
        } catch (error) {
          console.error(error);
        }
      }
    } else {
      renderAll();
      toast('百度网盘连接成功', 'success');
    }
  } catch (error) {
    if (state.modalSeq !== modalSeqAtSubmit) return;
    const currentError = document.getElementById('loginError');
    const currentBtn = document.getElementById('loginSubmitBtn');
    if (!currentError || !currentBtn) return;
    currentBtn.disabled = false;
    currentBtn.textContent = '验证并连接';
    currentError.textContent = error.message || '连接失败，请检查 Cookie 后重试。';
    currentError.hidden = false;
  }
}

async function logoutBaidu() {
  try {
    await api('/api/baidu/logout', { method: 'POST' });
  } catch {
    // 即使本地服务报错也按断开处理界面状态
  }
  const hadRunningJob = state.job?.status === 'running';
  state.account = { connected: false, uk: '' };
  if (state.status) state.status.baidu = { connected: false };
  closeModal();
  renderAll();
  toast(
    hadRunningJob
      ? '已断开百度网盘连接；正在运行的转存任务会使用已取得的会话继续执行'
      : '已断开百度网盘连接',
    'info',
  );
}

// ---------- 目录选择弹窗 ----------

function parentPath(path) {
  if (!path || path === '/') return '/';
  const index = path.lastIndexOf('/');
  return index <= 0 ? '/' : path.slice(0, index);
}

function openDirModal(startPath = '/', { onChosen = null } = {}) {
  if (!state.account.connected) {
    openLoginModal({
      reason: '请先连接百度网盘，再选择转存目录。',
      afterLogin: () => openDirModal(startPath, { onChosen }),
    });
    return;
  }
  state.dir = {
    path: '/',
    dirs: [],
    loading: true,
    error: '',
    onChosen: typeof onChosen === 'function' ? onChosen : null,
  };
  const html = `${modalHeader('选择转存目录', '点击文件夹进入目录，底部的「选择当前目录」会把资源转存到这里。')}
<div class="modal-body">
  <div class="dir-pathbar">
    <button class="btn btn-ghost btn-sm" id="dirUpBtn" type="button">↑ 上一级</button>
    <div class="dir-path" id="dirPath">/</div>
  </div>
  <form class="dir-create" id="dirCreateForm" novalidate>
    <input id="newDirName" type="text" maxlength="200" placeholder="在当前目录下新建文件夹" autocomplete="off" aria-label="新建文件夹名称" />
    <button class="btn btn-soft btn-sm" type="submit" id="createDirBtn">新建文件夹</button>
  </form>
  <div class="form-error" id="dirActionError" hidden></div>
  <div class="dir-list" id="dirList"><div class="dir-state"><span class="spinner" aria-hidden="true"></span><span>正在读取目录…</span></div></div>
</div>
<div class="modal-footer">
  <span class="left modal-hint-text">当前目录：<span id="dirFooterPath">/</span></span>
  <button class="btn btn-ghost btn-sm" type="button" data-modal-close="1">取消</button>
  <button class="btn btn-primary btn-sm" type="button" id="dirChooseBtn" disabled>选择当前目录</button>
</div>`;
  openModal(html, {
    className: 'modal-wide',
    kind: 'dir',
    onOpen: () => {
      loadDirs(startPath || '/', { initial: true });
    },
  });
}

function setDirActionError(message) {
  const node = el.modalRoot.querySelector('#dirActionError');
  if (!node) return;
  if (message) {
    node.textContent = message;
    node.hidden = false;
  } else {
    node.textContent = '';
    node.hidden = true;
  }
}

function renderDirPicker() {
  if (state.modal !== 'dir') return;
  const root = el.modalRoot;
  const pathEl = root.querySelector('#dirPath');
  if (!pathEl) return;
  const path = state.dir.path || '/';
  pathEl.textContent = path;
  const footerPath = root.querySelector('#dirFooterPath');
  if (footerPath) footerPath.textContent = path;
  const upBtn = root.querySelector('#dirUpBtn');
  if (upBtn) upBtn.disabled = state.dir.loading || path === '/';
  const chooseBtn = root.querySelector('#dirChooseBtn');
  if (chooseBtn) chooseBtn.disabled = state.dir.loading || Boolean(state.dir.error);
  const listEl = root.querySelector('#dirList');
  if (!listEl) return;

  if (state.dir.loading) {
    listEl.innerHTML =
      '<div class="dir-state"><span class="spinner" aria-hidden="true"></span><span>正在读取目录…</span></div>';
    return;
  }
  if (state.dir.error) {
    listEl.innerHTML = `<div class="dir-state"><div class="form-error">${esc(state.dir.error)}</div><button class="btn btn-ghost btn-sm" type="button" data-dir="${esc(path)}">重试</button></div>`;
    return;
  }
  if (!state.dir.dirs.length) {
    listEl.innerHTML = `<div class="dir-state">${ICONS.folderOpen}<span>当前目录下没有子文件夹</span><span>可以直接选择当前目录，或在上面新建文件夹。</span></div>`;
    return;
  }
  listEl.innerHTML = state.dir.dirs
    .map(
      (directory) => `<button class="dir-entry" type="button" data-dir="${esc(directory.path)}">${ICONS.folder}<span>${esc(directory.name)}</span><svg class="dir-arrow" viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true"><path d="m6 4 4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`,
    )
    .join('');
}

async function loadDirs(path, { initial = false } = {}) {
  const dirPath = path || '/';
  const onChosenSnapshot = state.dir.onChosen;
  state.dirRequestSeq += 1;
  const requestSeq = state.dirRequestSeq;
  state.dir.path = dirPath;
  state.dir.dirs = [];
  state.dir.loading = true;
  state.dir.error = '';
  setDirActionError('');
  renderDirPicker();
  try {
    const response = await api(`/api/baidu/dirs?dir=${encodeURIComponent(dirPath)}`);
    if (state.modal !== 'dir' || state.dirRequestSeq !== requestSeq) return;
    state.dir.path = response.path || dirPath;
    state.dir.dirs = Array.isArray(response.dirs) ? response.dirs : [];
    state.dir.loading = false;
    renderDirPicker();
  } catch (error) {
    if (state.modal !== 'dir' || state.dirRequestSeq !== requestSeq) return;
    if (
      error.status === 401 ||
      error.code === 'BAIDU_COOKIE_EXPIRED' ||
      error.code === 'BAIDU_NOT_CONNECTED'
    ) {
      const retryPath = state.dir.path || '/';
      state.account = { connected: false, uk: '' };
      if (state.status) state.status.baidu = { connected: false };
      closeModal();
      renderAll();
      toast(error.message, 'error');
      openLoginModal({
        reason: error.message,
        afterLogin: () => openDirModal(retryPath, { onChosen: onChosenSnapshot }),
      });
      return;
    }
    if (
      initial &&
      dirPath !== '/' &&
      (error.status === 404 || error.code === 'BAIDU_DIR_ERROR' || error.code === 'INVALID_DIR')
    ) {
      toast('原目标目录无法访问，已定位到根目录', 'info');
      state.dir.loading = true;
      renderDirPicker();
      loadDirs('/', { initial: false });
      return;
    }
    state.dir.loading = false;
    state.dir.error = error.message || '读取目录失败';
    renderDirPicker();
  }
}

async function createNewDir() {
  if (state.modal !== 'dir') return;
  const modalSeqAtCreate = state.modalSeq;
  const input = el.modalRoot.querySelector('#newDirName');
  const button = el.modalRoot.querySelector('#createDirBtn');
  if (!input || !button) return;
  const name = input.value.trim();
  if (!name) {
    setDirActionError('请输入文件夹名称。');
    input.focus();
    return;
  }
  if (name === '.' || name === '..' || /[\\/]/.test(name) || /[<>|*?:"\u0000-\u001f]/.test(name)) {
    setDirActionError('文件夹名称不能包含 / \\ < > | * ? : " 等字符。');
    input.focus();
    return;
  }
  const base = state.dir.path || '/';
  const fullPath = `${base === '/' ? '' : base}/${name}`;
  const onChosenSnapshot = state.dir.onChosen;
  setDirActionError('');
  button.disabled = true;
  try {
    await api('/api/baidu/mkdir', { method: 'POST', body: { path: fullPath } });
    if (state.modal !== 'dir' || state.modalSeq !== modalSeqAtCreate) return;
    toast(`已新建文件夹：${name}`, 'success');
    input.value = '';
    await loadDirs(fullPath, { initial: false });
  } catch (error) {
    if (state.modal !== 'dir' || state.modalSeq !== modalSeqAtCreate) return;
    if (
      error.status === 401 ||
      error.code === 'BAIDU_COOKIE_EXPIRED' ||
      error.code === 'BAIDU_NOT_CONNECTED'
    ) {
      const retryPath = state.dir.path || '/';
      state.account = { connected: false, uk: '' };
      if (state.status) state.status.baidu = { connected: false };
      closeModal();
      renderAll();
      toast(error.message, 'error');
      openLoginModal({
        reason: error.message,
        afterLogin: () => openDirModal(retryPath, { onChosen: onChosenSnapshot }),
      });
      return;
    }
    setDirActionError(error.message || '新建文件夹失败');
  } finally {
    if (state.modal === 'dir') {
      const currentButton = el.modalRoot.querySelector('#createDirBtn');
      if (currentButton) currentButton.disabled = false;
    }
  }
}

function chooseDir() {
  if (state.modal !== 'dir' || state.dir.loading || state.dir.error) return;
  const chosen = state.dir.path || '/';
  const after = state.dir.onChosen;
  state.dir.onChosen = null;
  state.targetDir = chosen;
  try {
    localStorage.setItem(STORAGE_TARGET, chosen);
  } catch {
    // ignore
  }
  closeModal();
  renderAll();
  toast(`转存目录已设为 ${chosen}`, 'success');
  if (typeof after === 'function') {
    try {
      after();
    } catch (error) {
      console.error(error);
    }
  }
}

function chooseFolderFlow() {
  if (!state.account.connected) {
    openLoginModal({
      reason: '请先连接百度网盘，连接成功后会自动打开目录选择。',
      afterLogin: () => openDirModal(state.targetDir || '/'),
    });
    return;
  }
  openDirModal(state.targetDir || '/');
}

// ---------- 详情弹窗 ----------

function openDetailModal(id) {
  const item = state.itemById.get(id);
  if (!item) {
    toast('这条资源已不在当前清单中', 'error');
    return;
  }
  const selected = state.selected.has(id);
  const hasBaidu = item.baidu.length > 0;
  const recChips = renderRecommendations(item.recommendations);
  const metaHtml = `<div class="detail-meta">
    ${item.type ? `<span class="tag tag-type">${esc(item.type)}</span>` : ''}
    ${item.category ? `<span class="tag tag-cat">${esc(item.category)}</span>` : ''}
    ${(item.recommendations || []).map((label) => {
      const meta = recMeta(label);
      return `<span class="rec-pill ${meta.cls}">${esc(label)}</span>`;
    }).join('')}
    <span class="detail-date">更新于 ${formatDate(item.updatedAt)}</span>
  </div>`;
  const introHtml = item.intro
    ? `<div class="detail-intro">${esc(item.intro)}</div>`
    : '<div class="detail-empty">这条资源暂无简介。</div>';

  const baiduRows = item.baidu
    .map((link) => {
      return `<div class="link-row">
        <span class="link-pill">${ICONS.link} 百度网盘</span>
        <span class="link-row-url">${esc(link.url)}</span>
        ${link.pwd ? `<span class="pwd-text">提取码 ${esc(link.pwd)}</span>` : ''}
        <a class="btn btn-ghost btn-sm" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">打开</a>
        <button class="btn btn-soft btn-sm" type="button" data-modal-action="copy-link" data-copy="${esc(link.url)}">复制链接</button>
      </div>`;
    })
    .join('');
  const baiduSection = hasBaidu
    ? `<div class="detail-section"><h3>百度网盘链接</h3><div class="link-rows">${baiduRows}</div></div>`
    : '<div class="detail-section"><h3>百度网盘链接</h3><div class="detail-empty">这条记录在源站没有填写百度网盘链接，无法转存。</div></div>';

  const quarkSection =
    item.quark && item.quark.length
      ? `<div class="detail-section"><h3>夸克网盘链接（额外参考）</h3><div class="link-rows">${item.quark
          .map(
            (url) => `<div class="link-row"><span class="link-row-url">${esc(url)}</span><a class="btn btn-ghost btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">打开</a><button class="btn btn-soft btn-sm" type="button" data-modal-action="copy-link" data-copy="${esc(url)}">复制</button></div>`,
          )
          .join('')}</div></div>`
      : '';

  const footer = `<div class="modal-footer">
    ${hasBaidu ? `<span class="left modal-hint-text">${selected ? `已选中；将转存到：${esc(state.targetDir || '未选择目录')}` : '勾选后可在底部批量转存'}</span>` : '<span class="left"></span>'}
    ${hasBaidu ? `<button class="btn ${selected ? 'btn-soft' : 'btn-primary'} btn-sm" type="button" data-modal-action="toggle-select" data-id="${esc(item.id)}">${selected ? '已选中 · 点击取消' : '选中此资源'}</button>` : ''}
    <button class="btn btn-ghost btn-sm" type="button" data-modal-close="1">关闭</button>
  </div>`;

  const html = `${modalHeader(item.title)}
<div class="modal-body">
  ${metaHtml}
  <div class="detail-section"><h3>游戏简介</h3>${introHtml}</div>
  ${baiduSection}
  ${quarkSection}
</div>
${footer}`;
  openModal(html, { className: 'modal-detail', kind: 'detail' });
}

// ---------- 已选清单弹窗 ----------

function openSelectedModal() {
  if (state.selected.size === 0) return;
  const selectedItems = state.items.filter((item) => state.selected.has(item.id));
  const rows = selectedItems
    .map((item) => {
      const sub = [item.type, item.category].filter(Boolean).join(' · ');
      return `<li class="selected-row">
        <div class="selected-main">
          <button class="selected-title" type="button" data-modal-action="detail" data-id="${esc(item.id)}">${esc(item.title)}</button>
          <div class="selected-sub">${esc(sub || '—')}</div>
        </div>
        <button class="btn btn-text btn-sm" type="button" data-modal-action="remove-selected" data-id="${esc(item.id)}">移除</button>
      </li>`;
    })
    .join('');
  const html = `${modalHeader('已选资源', '这里列出所有已勾选的资源；取消勾选会立即从清单中移除。')}
<div class="modal-body">
  <div class="selected-summary">共已选 <strong>${fmtNum(selectedItems.length)}</strong> 项${
    state.targetDir ? `，将转存到 <strong>${esc(state.targetDir)}</strong>` : '，还没有选择目标目录'
  }。</div>
  <ul class="selected-list">${rows}</ul>
</div>
<div class="modal-footer">
  <button class="btn btn-text btn-sm left" type="button" data-modal-action="clear-selected">清空已选</button>
  <button class="btn btn-ghost btn-sm" type="button" data-modal-close="1">关闭</button>
</div>`;
  openModal(html, { className: 'modal-detail', kind: 'selected' });
}

// ---------- 事件处理 ----------

function selectFiltered() {
  const targets = state.filtered.filter((item) => item.baidu.length > 0);
  if (!targets.length) {
    toast('当前筛选结果中没有可转存的百度网盘链接', 'info');
    return;
  }
  let added = 0;
  for (const item of targets) {
    if (!state.selected.has(item.id)) {
      state.selected.add(item.id);
      added += 1;
    }
  }
  if (!added) {
    toast('当前筛选结果已经全部选中', 'info');
    return;
  }
  selectionChanged({ rerenderTable: true });
  toast(`已选择 ${fmtNum(added)} 项`, 'success');
}

function clearSelection() {
  if (state.selected.size === 0) return;
  state.selected.clear();
  selectionChanged({ rerenderTable: true });
  toast('已清空已选', 'info');
}

function scrollToList() {
  const top = el.listPanel.getBoundingClientRect().top + window.scrollY - 72;
  window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

function onModalClick(event) {
  const closeTrigger = event.target.closest('[data-modal-close]');
  if (closeTrigger) {
    closeModal();
    return;
  }

  const actionButton = event.target.closest('[data-modal-action]');
  if (actionButton) {
    const action = actionButton.dataset.modalAction;
    const id = actionButton.dataset.id;
    if (action === 'logout') {
      logoutBaidu();
      return;
    }
    if (action === 'copy-link') {
      copyText(actionButton.dataset.copy || '', '链接已复制');
      return;
    }
    if (action === 'detail' && id) {
      openDetailModal(id);
      return;
    }
    if (action === 'toggle-select' && id) {
      if (state.selected.has(id)) state.selected.delete(id);
      else state.selected.add(id);
      selectionChanged({ rerenderTable: true });
      openDetailModal(id);
      return;
    }
    if (action === 'remove-selected' && id) {
      state.selected.delete(id);
      selectionChanged({ rerenderTable: true });
      if (state.selected.size === 0) closeModal();
      else openSelectedModal();
      return;
    }
    if (action === 'clear-selected') {
      clearSelection();
      closeModal();
      return;
    }
  }

  const upButton = event.target.closest('#dirUpBtn');
  if (upButton) {
    if (state.dir.loading) return;
    loadDirs(parentPath(state.dir.path || '/'));
    return;
  }
  const chooseButton = event.target.closest('#dirChooseBtn');
  if (chooseButton) {
    chooseDir();
    return;
  }
  const dirButton = event.target.closest('[data-dir]');
  if (dirButton) {
    if (state.dir.loading) return;
    loadDirs(dirButton.dataset.dir);
  }
}

function onModalSubmit(event) {
  if (!(event.target instanceof HTMLFormElement)) return;
  if (event.target.id === 'loginForm') {
    event.preventDefault();
    submitLogin();
  } else if (event.target.id === 'dirCreateForm') {
    event.preventDefault();
    createNewDir();
  }
}

function onTableClick(event) {
  const copyButton = event.target.closest('[data-action="copy-link"]');
  if (copyButton) {
    const item = state.itemById.get(copyButton.dataset.id);
    const link = item?.baidu?.[0];
    if (link) copyText(link.url, '百度网盘链接已复制');
    return;
  }
  const titleButton = event.target.closest('[data-action="detail"]');
  if (titleButton) {
    openDetailModal(titleButton.dataset.id);
  }
}

function onEmptyStateClick(event) {
  const button = event.target.closest('[data-empty-action]');
  if (!button) return;
  if (button.dataset.emptyAction === 'retry-load') {
    if (state.status?.refresh?.running) {
      state.refreshWasRunning = true;
      scheduleRefreshPoll(300);
    } else {
      loadItems();
    }
  } else if (button.dataset.emptyAction === 'reset-filters') {
    resetFilters();
  }
}

function onRowCheckChange(event) {
  const checkbox = event.target.closest('.row-check');
  if (!checkbox) return;
  const id = checkbox.dataset.id;
  if (!id) return;
  if (checkbox.checked) state.selected.add(id);
  else state.selected.delete(id);
  checkbox.closest('tr')?.classList.toggle('selected', checkbox.checked);
  selectionChanged({ rerenderTable: false });
}

function bindEvents() {
  el.searchInput.addEventListener(
    'input',
    debounce(() => {
      state.filters.q = el.searchInput.value;
      applyFilters({ resetPage: true });
      renderList();
    }, 120),
  );
  el.categoryFilter.addEventListener('change', () => {
    state.filters.category = el.categoryFilter.value;
    applyFilters({ resetPage: true });
    renderList();
  });
  el.typeFilter.addEventListener('change', () => {
    state.filters.type = el.typeFilter.value;
    applyFilters({ resetPage: true });
    renderList();
  });
  el.recFilter.addEventListener('change', () => {
    state.filters.rec = el.recFilter.value;
    applyFilters({ resetPage: true });
    renderList();
  });
  el.hasBaiduOnly.addEventListener('change', () => {
    state.filters.hasBaiduOnly = el.hasBaiduOnly.checked;
    applyFilters({ resetPage: true });
    renderList();
  });
  el.resetFiltersBtn.addEventListener('click', resetFilters);
  el.selectFilteredBtn.addEventListener('click', selectFiltered);
  el.clearSelectionBtn.addEventListener('click', clearSelection);
  el.pageSizeSelect.addEventListener('change', () => {
    state.pageSize = Number(el.pageSizeSelect.value) || 50;
    state.page = 1;
    applyFilters({ resetPage: true });
    renderList();
  });
  el.pageControls.addEventListener('click', (event) => {
    const button = event.target.closest('[data-page]');
    if (!button || button.disabled) return;
    const page = Number(button.dataset.page);
    const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
    if (!Number.isFinite(page) || page < 1 || page > totalPages || page === state.page) return;
    state.page = page;
    renderTableRows();
    renderPagination();
    renderToolbarSummary();
    scrollToList();
  });
  el.tableBody.addEventListener('click', onTableClick);
  el.tableBody.addEventListener('change', onRowCheckChange);
  el.pageCheck.addEventListener('change', () => {
    const selectable = state.pageItems.filter((item) => item.baidu.length > 0);
    for (const item of selectable) {
      if (el.pageCheck.checked) state.selected.add(item.id);
      else state.selected.delete(item.id);
    }
    selectionChanged({ rerenderTable: true });
  });
  el.emptyState.addEventListener('click', onEmptyStateClick);

  el.selectionCountBtn.addEventListener('click', openSelectedModal);
  el.targetButton.addEventListener('click', chooseFolderFlow);
  el.setupFolderBtn.addEventListener('click', chooseFolderFlow);
  el.setupLoginBtn.addEventListener('click', () => openLoginModal());
  el.loginBtn.addEventListener('click', () => openLoginModal());
  el.transferBtn.addEventListener('click', onTransferClick);
  el.refreshBtn.addEventListener('click', triggerRefresh);

  el.jobCollapseBtn.addEventListener('click', () => {
    state.jobCollapsed = !state.jobCollapsed;
    renderJobPanel();
  });
  el.jobCancelBtn.addEventListener('click', cancelJob);
  el.jobRetryBtn.addEventListener('click', retryFailedTasks);
  el.jobCloseBtn.addEventListener('click', clearJobPanel);

  el.modalRoot.addEventListener('click', onModalClick);
  el.modalRoot.addEventListener('submit', onModalSubmit);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !el.modalRoot.hidden) {
      event.preventDefault();
      closeModal();
    }
  });
}

// ---------- 启动 ----------

async function init() {
  cacheElements();
  restoreSelection();
  bindEvents();
  renderAll();

  const status = await refreshStatus();
  if (status?.refresh?.running) {
    state.refreshWasRunning = true;
    scheduleRefreshPoll(500);
  }

  await loadItems();

  const activeJobId = state.status?.transfer?.activeJobId || null;
  const savedJobId = sessionStorage.getItem(SESSION_JOB);
  const jobToAttach = activeJobId || savedJobId;
  if (jobToAttach) {
    await attachJob(jobToAttach, { fromStorage: !activeJobId && Boolean(savedJobId) });
  }
  renderAll();
}

document.addEventListener('DOMContentLoaded', init);
