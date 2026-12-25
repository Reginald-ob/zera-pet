const SUPABASE_URL = 'https://gmoumuxmbbagjgwnevss.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_4_-jBNZHWDD7Imp6GKkXXg_6FxxtOyP';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* ================= Google Sheet 資料來源與表頭設定 ================= */
const SHEET_CONFIG = {
  // 'apps_script'：https://script.google.com/macros/s/.../exec（回傳 JSON）
  // 'csv'：Google Sheet 發布成 CSV 的公開連結
  mode: 'apps_script',
  url: 'https://script.google.com/macros/s/AKfycbzVSFUDfgg2bLukXF-rSHlnhg_jX3UkmejTnoFM3WsV_ETot6wuEFsWcpy9oFX9ggI3RQ/exec',

  // 指定優先讀取的工作表名稱（工作表1）
  sheetNameCandidates: ['工作表1', 'Sheet1', 'sheet1'],

  // 對應工作表1表頭名稱（優先匹配精確欄位 name / spec / pet_size）
  cols: {
    sku: ['sku', 'SKU', '商品編號', '貨號'],
    name: ['name', 'Name', '商品名稱', '品名', 'title'],
    spec: ['spec', 'Spec', 'specs', '規格', '顏色'],
    petSize: ['pet_size', 'petSize', 'size', '尺寸', '體型尺寸'],
    countedStock: ['盤點庫存量', '盤點庫存', '實際盤點庫存', 'stock_count'],
    specStockNotes: ['spec庫存備註', '每種spec的數量', '規格庫存備註', 'spec_stock_notes']
  },

  // 警示閾值
  thresholds: {
    criticalMax: 3, // 1–3 件：嚴重告急
    lowMax: 10      // 4–10 件：低庫存預警
  }
};

const MOVEMENT_TYPE_LABEL = {
  online_sale: '網站銷售',
  offline_order: '業務叫貨',
  cancel_restock: '取消回補',
  manual_adjust: '人工調整'
};

const MOVEMENT_STATUS_LABEL = {
  active: '有效扣庫',
  cancelled_restored: '已取消回補',
  amended_replaced: '明細異動沖銷',
  restored: '回補沖銷列'
};

let currentStaff = null;
let baselineAtIso = null;
let allMovements = [];
let sheetProducts = [];
let computedAlertRows = [];
let activeAlertFilter = 'all';

// 線下叫貨暫存列
let offlineDraftItems = [];

document.addEventListener('DOMContentLoaded', async () => {
  currentStaff = await ZeraAuthGuard.protectPage(sb, 'admin');
  if (!currentStaff) return;

  document.getElementById('staff-profile-badge').textContent =
    `${currentStaff.display_name} (${currentStaff.role})`;

  document.getElementById('backend-logout-btn').addEventListener('click', () => {
    ZeraAuthGuard.logout(sb);
  });

  initSubTabs();
  initLedgerFilters();
  initAlertFilters();
  initOfflineOrderModal();

  document.getElementById('refresh-all-btn').addEventListener('click', loadAllInventoryData);
  document.getElementById('reset-baseline-btn').addEventListener('click', handleResetBaseline);

  await loadAllInventoryData();
});

/* ================= 資料同步總控 ================= */
async function loadAllInventoryData() {
  try {
    await Promise.all([loadBaselineSetting(), loadMovements(), loadSheetProducts()]);
    populateSalesRepFilter();
    populateOfflineProductSelect();
    applyLedgerFiltersAndRender();
    computeAndRenderAlertTable();
  } catch (err) {
    alert(`庫存系統同步失敗：${err.message}`);
  }
}

async function loadBaselineSetting() {
  const { data, error } = await sb
    .from('inventory_settings')
    .select('baseline_at')
    .eq('id', 1)
    .single();
  if (error) throw error;

  baselineAtIso = data.baseline_at;
  document.getElementById('baseline-time-display').textContent = formatTaipeiTime(baselineAtIso);
}

async function handleResetBaseline() {
  const confirmed = confirm(
    '確定已更新 Google Sheet 的「盤點庫存量」與「spec庫存備註」並要將現在設為新的盤點基準時間嗎？\n\n' +
    '重設後，即時可用庫存將改以「現在之後」的新增訂單／叫貨開始扣除（過去異動紀錄仍完整保留）。'
  );
  if (!confirmed) return;

  const { data, error } = await sb.rpc('admin_reset_inventory_baseline');
  if (error) {
    alert(`重設失敗：${error.message}`);
    return;
  }
  baselineAtIso = data;
  document.getElementById('baseline-time-display').textContent = formatTaipeiTime(baselineAtIso);
  computeAndRenderAlertTable();
}

async function loadMovements() {
  const { data, error } = await sb
    .from('inventory_movements')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  allMovements = data || [];
}

async function loadSheetProducts() {
  const alertsTbody = document.getElementById('alerts-tbody');
  const productSelect = document.getElementById('off-product-select');

  if (!SHEET_CONFIG.url || SHEET_CONFIG.url.includes('YOUR_DEPLOY_ID')) {
    sheetProducts = [];
    alertsTbody.innerHTML = '<tr><td colspan="8">請先於 admin-inventory.js 填入 Apps Script 部署網址 SHEET_CONFIG.url。</td></tr>';
    if (productSelect) productSelect.innerHTML = '<option value="">尚未設定 Google Sheet 網址</option>';
    return;
  }

  // 不可加自訂 headers（例如 Content-Type），否則 Apps Script GET 會被 CORS preflight 攔截
  const sep = SHEET_CONFIG.url.includes('?') ? '&' : '?';
  const res = await fetch(`${SHEET_CONFIG.url}${sep}_ts=${Date.now()}`, {
    method: 'GET',
    redirect: 'follow'
  });

  if (!res.ok) throw new Error(`讀取 Google Sheet 失敗（HTTP ${res.status}）`);

  let rawRows = [];
  const rawText = await res.text();

  if (SHEET_CONFIG.mode === 'csv' && !rawText.trim().startsWith('{') && !rawText.trim().startsWith('[')) {
    rawRows = parseCsvToObjects(rawText);
  } else {
    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch {
      console.error('[ZERA Sheet Non-JSON Response]', rawText.slice(0, 300));
      throw new Error('Apps Script 回傳非 JSON 格式，請確認部署權限是否設為「所有人」。');
    }
    console.log('[ZERA Sheet Raw]', payload);
    rawRows = extractSheet1Rows(payload);
  }

  if (!rawRows.length) {
    console.warn('[ZERA Sheet Empty] 找不到工作表1資料列，請檢視上方 [ZERA Sheet Raw] 結構');
  }

  // 依商品 name 聚合：同時支援「單列逗號分隔」與「多列同品名不同規格/尺寸」兩種 Sheet 寫法
  const productMap = new Map();

  rawRows.forEach((row) => {
    const name = pickField(row, SHEET_CONFIG.cols.name).trim();
    if (!name) return;

    const sku = pickField(row, SHEET_CONFIG.cols.sku).trim() || name;
    const rawSpecs = splitMultiValues(pickField(row, SHEET_CONFIG.cols.spec));
    const rawSizes = splitMultiValues(pickField(row, SHEET_CONFIG.cols.petSize));
    const rawCount = pickField(row, SHEET_CONFIG.cols.countedStock).trim();
    const hasCount = rawCount !== '' && !Number.isNaN(Number(rawCount));
    const rawSpecNote = pickField(row, SHEET_CONFIG.cols.specStockNotes).trim();

    if (!productMap.has(name)) {
      const parsedSpec = parseSpecStockNotes(rawSpecNote);
      productMap.set(name, {
        sku,
        name,
        specSet: new Set(rawSpecs),
        sizeSet: new Set(rawSizes),
        variantSkuRows: [{ sku, specs: rawSpecs, sizes: rawSizes }],
        hasCount,
        countedQty: hasCount ? parseInt(rawCount, 10) : null,
        rawSpecNote,
        specEntries: parsedSpec.entries,
        specUnparsed: parsedSpec.unparsed
      });
    } else {
      const existing = productMap.get(name);
      rawSpecs.forEach((s) => existing.specSet.add(s));
      rawSizes.forEach((z) => existing.sizeSet.add(z));
      existing.variantSkuRows.push({ sku, specs: rawSpecs, sizes: rawSizes });
      if (!existing.hasCount && hasCount) {
        existing.hasCount = true;
        existing.countedQty = parseInt(rawCount, 10);
      }
      if (!existing.rawSpecNote && rawSpecNote) {
        const parsedSpec = parseSpecStockNotes(rawSpecNote);
        existing.rawSpecNote = rawSpecNote;
        existing.specEntries = parsedSpec.entries;
        existing.specUnparsed = parsedSpec.unparsed;
      }
    }
  });

  sheetProducts = Array.from(productMap.values()).map((p) => {
    const specList = Array.from(p.specSet);
    const petSizeList = Array.from(p.sizeSet);
    return {
      sku: p.sku,
      name: p.name,
      specList: specList.length ? specList : ['單一規格'],
      petSizeList: petSizeList.length ? petSizeList : ['不限尺寸'],
      variantSkuRows: p.variantSkuRows,
      hasCount: p.hasCount,
      countedQty: p.countedQty,
      rawSpecNote: p.rawSpecNote,
      specEntries: p.specEntries,
      specUnparsed: p.specUnparsed
    };
  });
}

// 自動解包 Apps Script 可能回傳的各種 JSON 結構並優先取「工作表1」
function extractSheet1Rows(payload) {
  const normalizeRows = (candidate) => {
    if (!Array.isArray(candidate) || !candidate.length) return [];
    // 若為二維陣列 [["name","spec","pet_size"], [...]]，自動轉為物件陣列
    if (Array.isArray(candidate[0])) {
      const headers = candidate[0].map((h) => String(h ?? '').replace(/^\uFEFF/, '').trim());
      return candidate.slice(1).map((cols) => {
        const obj = {};
        headers.forEach((h, i) => { obj[h] = cols[i] ?? ''; });
        return obj;
      });
    }
    return candidate.filter((item) => item && typeof item === 'object');
  };

  if (Array.isArray(payload)) return normalizeRows(payload);
  if (!payload || typeof payload !== 'object') return [];

  // 1. 優先尋找明確命名為「工作表1」或「Sheet1」的鍵
  for (const key of SHEET_CONFIG.sheetNameCandidates) {
    if (Array.isArray(payload[key])) return normalizeRows(payload[key]);
    if (payload.sheets && Array.isArray(payload.sheets[key])) return normalizeRows(payload.sheets[key]);
  }

  // 2. 常見 API 包裝鍵
  const wrapperKeys = ['products', 'data', 'items', 'rows', 'records', 'result', 'sheet1'];
  for (const key of wrapperKeys) {
    if (Array.isArray(payload[key])) return normalizeRows(payload[key]);
  }

  // 3. Fallback：取第一個陣列屬性
  const firstArr = Object.values(payload).find((v) => Array.isArray(v));
  return normalizeRows(firstArr || []);
}

function splitMultiValues(raw) {
  return String(raw ?? '')
    .split(/[,，、;；/\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/* ================= 子頁面切換 ================= */
function initSubTabs() {
  document.querySelectorAll('.inv-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.subtab;
      document.querySelectorAll('.inv-tab-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.getElementById('subtab-panel-ledger').hidden = target !== 'ledger';
      document.getElementById('subtab-panel-alerts').hidden = target !== 'alerts';
    });
  });
}

/* ================= 用途 2：業務叫貨與網站銷售總表 + 篩選 ================= */
function initLedgerFilters() {
  const ids = ['flt-date-from', 'flt-date-to', 'flt-type', 'flt-status', 'flt-rep', 'flt-keyword'];
  ids.forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener(id === 'flt-keyword' ? 'input' : 'change', applyLedgerFiltersAndRender);
  });

  document.getElementById('flt-reset-btn').addEventListener('click', () => {
    document.getElementById('flt-date-from').value = '';
    document.getElementById('flt-date-to').value = '';
    document.getElementById('flt-type').value = 'all';
    document.getElementById('flt-status').value = 'all';
    document.getElementById('flt-rep').value = 'all';
    document.getElementById('flt-keyword').value = '';
    applyLedgerFiltersAndRender();
  });

  // 取消業務線下叫貨（事件委派）
  document.getElementById('ledger-tbody').addEventListener('click', async (e) => {
    const cancelBtn = e.target.closest('[data-cancel-offline-id]');
    if (!cancelBtn) return;

    const moveId = cancelBtn.dataset.cancelOfflineId;
    const orderNo = cancelBtn.dataset.orderNo;
    const reason = prompt(`確定取消線下叫貨單「${orderNo}」並將庫存加回嗎？\n可輸入取消原因：`, '客戶取消叫貨');
    if (reason === null) return;

    const { error } = await sb.rpc('admin_cancel_offline_order', {
      p_movement_id: moveId,
      p_reason: reason
    });
    if (error) {
      alert(`取消失敗：${error.message}`);
      return;
    }
    await loadAllInventoryData();
  });
}

function populateSalesRepFilter() {
  const sel = document.getElementById('flt-rep');
  const prev = sel.value;
  const reps = Array.from(new Set(allMovements.map((m) => (m.sales_rep || '').trim()).filter(Boolean))).sort();

  sel.innerHTML = '<option value="all">全部人員</option>' +
    reps.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
  if (reps.includes(prev)) sel.value = prev;
}

function applyLedgerFiltersAndRender() {
  const from = document.getElementById('flt-date-from').value;
  const to = document.getElementById('flt-date-to').value;
  const type = document.getElementById('flt-type').value;
  const status = document.getElementById('flt-status').value;
  const rep = document.getElementById('flt-rep').value;
  const kw = document.getElementById('flt-keyword').value.trim().toLowerCase();

  const filtered = allMovements.filter((m) => {
    const dateKey = toTaipeiDateStr(m.created_at);
    if (from && dateKey < from) return false;
    if (to && dateKey > to) return false;
    if (type !== 'all' && m.movement_type !== type) return false;
    if (status !== 'all' && m.status !== status) return false;
    if (rep !== 'all' && (m.sales_rep || '') !== rep) return false;
    if (kw) {
      const hay = `${m.order_no} ${m.sku} ${m.product_name} ${m.spec} ${m.sales_rep} ${m.note}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  // 更新篩選內 KPI
  let onlineSold = 0;
  let offlineSold = 0;
  let restored = 0;
  filtered.forEach((m) => {
    if (m.movement_type === 'online_sale' && m.status === 'active') onlineSold += m.qty;
    if (m.movement_type === 'offline_order' && m.status === 'active') offlineSold += m.qty;
    if (m.movement_type === 'cancel_restock') restored += m.qty;
  });
  document.getElementById('kpi-online-sold').textContent = onlineSold.toLocaleString();
  document.getElementById('kpi-offline-sold').textContent = offlineSold.toLocaleString();
  document.getElementById('kpi-restored').textContent = restored.toLocaleString();
  document.getElementById('kpi-net-out').textContent = (onlineSold + offlineSold).toLocaleString();

  const tbody = document.getElementById('ledger-tbody');
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="9">查無符合篩選條件的異動紀錄</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map((m) => {
    const typeCls = m.movement_type === 'online_sale' ? 'b-online' : m.movement_type === 'offline_order' ? 'b-offline' : 'b-restock';
    const statusCls = m.status === 'active' ? 'b-active' : 'b-cancelled';
    const deltaStyle = m.qty_delta > 0 ? 'color:#047857;font-weight:800;' : 'color:#b91c1c;font-weight:800;';
    const actionHtml = (m.movement_type === 'offline_order' && m.status === 'active')
      ? `<button type="button" class="btn-danger-outline" data-cancel-offline-id="${m.id}" data-order-no="${escapeHtml(m.order_no)}">取消回補</button>`
      : (m.movement_type === 'online_sale' ? '<span style="font-size:11px;color:#6b7280;">由訂單頁連動</span>' : '-');

    return `
      <tr>
        <td style="white-space:nowrap;">${formatTaipeiTime(m.created_at)}</td>
        <td><span class="badge ${typeCls}">${MOVEMENT_TYPE_LABEL[m.movement_type] || m.movement_type}</span></td>
        <td><code>${escapeHtml(m.order_no || '-')}</code></td>
        <td><strong>${escapeHtml(m.product_name)}</strong><br><span style="font-size:11px;color:#6b7280;">${escapeHtml(m.sku)}</span></td>
        <td>${escapeHtml(m.spec)}</td>
        <td style="${deltaStyle}">${m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta}</td>
        <td><span class="badge ${statusCls}">${MOVEMENT_STATUS_LABEL[m.status] || m.status}</span></td>
        <td>${m.sales_rep ? `<strong>${escapeHtml(m.sales_rep)}</strong><br>` : ''}<span style="font-size:12px;color:#4b5563;">${escapeHtml(m.note || '')}</span></td>
        <td>${actionHtml}</td>
      </tr>
    `;
  }).join('');
}

/* ================= 用途 3：盤點對照與營運警示 SOP ================= */
function initAlertFilters() {
  document.querySelectorAll('.alert-filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      activeAlertFilter = chip.dataset.level;
      document.querySelectorAll('.alert-filter-chip').forEach((c) => c.classList.toggle('is-active', c === chip));
      renderAlertTableRows();
    });
  });
}

function computeAndRenderAlertTable() {
  if (!sheetProducts.length) return;
  const baselineMs = baselineAtIso ? new Date(baselineAtIso).getTime() : 0;

  // 僅計入「基準時間後」且 status='active' 的網站銷售與業務叫貨（已取消回補者自動排除）
  const activeMovesSinceBaseline = allMovements.filter(
    (m) => m.status === 'active'
      && (m.movement_type === 'online_sale' || m.movement_type === 'offline_order')
      && new Date(m.created_at).getTime() >= baselineMs
  );

  computedAlertRows = sheetProducts.map((prod) => {
    const prodSkuKey = normalizeKey(prod.sku);
    const prodNameKey = normalizeKey(prod.name);

    const matchedMoves = activeMovesSinceBaseline.filter((m) => {
      const mSku = normalizeKey(m.sku);
      const mName = normalizeKey(m.product_name);
      return (prodSkuKey && mSku === prodSkuKey) || (prodNameKey && mName === prodNameKey);
    });

    const onlineSold = matchedMoves
      .filter((m) => m.movement_type === 'online_sale')
      .reduce((s, m) => s + m.qty, 0);
    const offlineSold = matchedMoves
      .filter((m) => m.movement_type === 'offline_order')
      .reduce((s, m) => s + m.qty, 0);

    const specSoldMap = {};
    matchedMoves.forEach((m) => {
      const key = normalizeKey(m.spec);
      specSoldMap[key] = (specSoldMap[key] || 0) + m.qty;
    });

    // 推算各 Spec 剩餘數與斷碼檢查
    const specDetails = prod.specEntries.map((entry) => {
      const sold = specSoldMap[normalizeKey(entry.spec)] || 0;
      return { spec: entry.spec, counted: entry.qty, sold, remaining: entry.qty - sold };
    });

    const specSum = prod.specEntries.reduce((s, e) => s + e.qty, 0);
    const hasMismatch = !prod.hasCount
      || prod.specUnparsed.length > 0
      || (prod.specEntries.length > 0 && specSum !== prod.countedQty);

    const availableQty = prod.hasCount ? (prod.countedQty - onlineSold - offlineSold) : null;
    const oosSpecs = specDetails.filter((s) => s.remaining <= 0).map((s) => s.spec);
    const critSpecs = specDetails.filter((s) => s.remaining > 0 && s.remaining <= SHEET_CONFIG.thresholds.criticalMax).map((s) => s.spec);

    const assessment = evaluateOperationalAlert({
      hasCount: prod.hasCount,
      availableQty,
      hasMismatch,
      specUnparsed: prod.specUnparsed,
      specSum,
      countedQty: prod.countedQty,
      oosSpecs,
      critSpecs
    });

    return { prod, onlineSold, offlineSold, availableQty, specDetails, hasMismatch, specSum, assessment };
  });

  // 更新 KPI
  document.getElementById('alert-cnt-oos').textContent = computedAlertRows.filter((r) => r.assessment.level === 'oos').length;
  document.getElementById('alert-cnt-crit').textContent = computedAlertRows.filter((r) => r.assessment.level === 'critical').length;
  document.getElementById('alert-cnt-low').textContent = computedAlertRows.filter((r) => r.assessment.level === 'low').length;
  document.getElementById('alert-cnt-mismatch').textContent = computedAlertRows.filter((r) => r.hasMismatch).length;

  renderAlertTableRows();
}

function evaluateOperationalAlert({ hasCount, availableQty, hasMismatch, specUnparsed, specSum, countedQty, oosSpecs, critSpecs }) {
  const actions = [];
  if (hasMismatch) {
    if (!hasCount) actions.push('補填 Google Sheet「盤點庫存量」欄位（純整數）。');
    if (specUnparsed.length) actions.push(`修正「spec庫存備註」無法解析內容：${specUnparsed.join(' / ')}。`);
    if (hasCount && specSum !== countedQty && specSum > 0) {
      actions.push(`實體複盤：Spec 備註總和（${specSum}）與盤點總量（${countedQty}）差 ${Math.abs(countedQty - specSum)} 件。`);
    }
  }

  if (!hasCount) {
    return { level: 'mismatch', badgeClass: 'lvl-mismatch', label: '🔵 盤點待補', actions };
  }

  if (availableQty <= 0) {
    actions.unshift('立即將前台商品改為「售完／預購」，並暫停該品項廣告投放。');
    actions.push('盤查已核帳待出貨訂單，若庫存不足即聯繫客戶協商拆單或退款。');
    actions.push('緊急向供應商追加採購並記錄預計到貨日，同步通知業務停接線下單。');
    return { level: 'oos', badgeClass: 'lvl-oos', label: '🔴 缺貨／超賣', actions };
  }

  if (availableQty <= SHEET_CONFIG.thresholds.criticalMax) {
    actions.unshift('限制前台單筆最大購買數量，庫存優先保留給已付款訂單。');
    actions.push('立即啟動緊急補貨／調撥，通知業務暫停承諾線下大單。');
    if (oosSpecs.length) actions.push(`斷碼提醒：將規格 [${oosSpecs.join('、')}] 設為缺貨防超賣。`);
    return { level: 'critical', badgeClass: 'lvl-critical', label: '🟠 嚴重告急', actions };
  }

  if (availableQty <= SHEET_CONFIG.thresholds.lowMax) {
    actions.unshift('排入本週採購補貨清單，確認供應商 MOQ 與交期。');
    actions.push('檢視近 14 天銷量判斷補貨數量，避免檔期斷貨。');
    if (oosSpecs.length) actions.push(`主規格斷碼：[${oosSpecs.join('、')}] 已歸零，需單獨關閉該規格下單。`);
    else if (critSpecs.length) actions.push(`規格預警：[${critSpecs.join('、')}] 僅剩 1–3 件，請留意調配。`);
    return { level: 'low', badgeClass: 'lvl-low', label: '🟡 低庫存預警', actions };
  }

  if (hasMismatch) {
    return { level: 'mismatch', badgeClass: 'lvl-mismatch', label: '🔵 備註異常', actions };
  }

  if (oosSpecs.length) {
    actions.push(`總量充足但規格 [${oosSpecs.join('、')}] 已售完，請於前台標記該規格缺貨並優先補該規格。`);
    return { level: 'low', badgeClass: 'lvl-low', label: '🟡 部分規格斷碼', actions };
  }

  actions.push('維持正常銷售與例行週期盤點；留意高週轉規格耗速。');
  return { level: 'ok', badgeClass: 'lvl-ok', label: '🟢 庫存健康', actions };
}

function renderAlertTableRows() {
  const tbody = document.getElementById('alerts-tbody');
  const rows = computedAlertRows.filter((r) => {
    if (activeAlertFilter === 'all') return true;
    if (activeAlertFilter === 'action_needed') return r.assessment.level !== 'ok' || r.hasMismatch;
    if (activeAlertFilter === 'mismatch') return r.hasMismatch;
    return r.assessment.level === activeAlertFilter;
  });

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="8">此分類下目前無商品資料</td></tr>';
    return;
  }

  // 警示嚴重度排序：缺貨 → 告急 → 低庫存 → 異常 → 健康
  const priority = { oos: 1, critical: 2, low: 3, mismatch: 4, ok: 5 };
  rows.sort((a, b) => (priority[a.assessment.level] || 9) - (priority[b.assessment.level] || 9));

  tbody.innerHTML = rows.map((r) => {
    const specHtml = r.specDetails.length
      ? `<div class="spec-pill-list">${r.specDetails.map((s) => {
          const cls = s.remaining <= 0 ? 'is-zero' : s.remaining <= SHEET_CONFIG.thresholds.criticalMax ? 'is-low' : '';
          return `<span class="spec-pill ${cls}">${escapeHtml(s.spec)}: 剩 ${s.remaining} (盤${s.counted}/售${s.sold})</span>`;
        }).join('')}</div>`
      : `<span style="font-size:12px;color:#6b7280;">${escapeHtml(r.prod.rawSpecNote || '未填寫 Spec 備註')}</span>`;

    const availStyle = !r.prod.hasCount
      ? 'color:#1d4ed8;'
      : r.availableQty <= 0
        ? 'color:#b91c1c;font-weight:900;'
        : r.availableQty <= SHEET_CONFIG.thresholds.criticalMax
          ? 'color:#c2410c;font-weight:800;'
          : 'color:#111827;font-weight:700;';

    return `
      <tr>
        <td><strong>${escapeHtml(r.prod.name)}</strong><br><span style="font-size:11px;color:#6b7280;">${escapeHtml(r.prod.sku)}</span></td>
        <td><strong>${r.prod.hasCount ? r.prod.countedQty : '未填'}</strong></td>
        <td>${specHtml}</td>
        <td>${r.onlineSold}</td>
        <td>${r.offlineSold}</td>
        <td style="font-size:16px;${availStyle}">${r.availableQty === null ? '-' : r.availableQty}</td>
        <td><span class="badge ${r.assessment.badgeClass}">${r.assessment.label}</span></td>
        <td><ul class="sop-list">${r.assessment.actions.map((act) => `<li>${escapeHtml(act)}</li>`).join('')}</ul></td>
      </tr>
    `;
  }).join('');
}

/* ================= 用途 1：業務線下叫貨彈窗 ================= */
function populateOfflineProductSelect() {
  const sel = document.getElementById('off-product-select');
  if (!sel) return;

  if (!sheetProducts.length) {
    sel.innerHTML = '<option value="">未讀取到商品（請檢查工作表1 name 欄位）</option>';
    return;
  }

  sel.innerHTML = '<option value="">請選擇商品（工作表1 name）...</option>' +
    sheetProducts.map((p) => (
      `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`
    )).join('');
}

function initOfflineOrderModal() {
  const modal = document.getElementById('offline-order-modal');
  const openBtn = document.getElementById('open-offline-modal-btn');
  const productSelect = document.getElementById('off-product-select');
  const specSelect = document.getElementById('off-spec-select');
  const sizeSelect = document.getElementById('off-size-select');
  const qtyInput = document.getElementById('off-qty');
  const hintBox = document.getElementById('off-stock-hint');
  const draftListEl = document.getElementById('off-draft-list');
  const submitBtn = document.getElementById('off-submit-btn');

  openBtn.addEventListener('click', () => {
    renderOfflineDraftList();
    modal.hidden = false;
  });

  // 關閉／取消防呆：暫存列有資料時必須二次確認
  const attemptCloseModal = () => {
    if (offlineDraftItems.length > 0) {
      const ok = confirm(`暫存列尚有 ${offlineDraftItems.length} 項未送出資料，確定要取消並清空暫存列嗎？`);
      if (!ok) return;
      offlineDraftItems = [];
      renderOfflineDraftList();
    }
    resetOfflineEntryInputs();
    modal.hidden = true;
  };

  document.getElementById('off-close-btn').addEventListener('click', attemptCloseModal);
  document.getElementById('off-cancel-btn').addEventListener('click', attemptCloseModal);

  // 選擇商品 → 連動填入該商品對應的 spec 與 pet_size 列表
  productSelect.addEventListener('change', () => {
    const prod = sheetProducts.find((p) => p.name === productSelect.value);
    if (!prod) {
      specSelect.innerHTML = '<option value="">請先選擇商品</option>';
      sizeSelect.innerHTML = '<option value="">請先選擇商品</option>';
      specSelect.disabled = true;
      sizeSelect.disabled = true;
      hintBox.textContent = '選擇商品後將顯示盤點庫存與各規格參考剩餘數。';
      return;
    }

    specSelect.innerHTML = prod.specList
      .map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`)
      .join('');
    specSelect.disabled = false;

    sizeSelect.innerHTML = prod.petSizeList
      .map((z) => `<option value="${escapeHtml(z)}">${escapeHtml(z)}</option>`)
      .join('');
    sizeSelect.disabled = false;

    const alertRow = computedAlertRows.find((r) => r.prod.name === prod.name);
    const availText = alertRow && alertRow.availableQty !== null ? alertRow.availableQty : '未填盤點量';
    const specSummary = alertRow && alertRow.specDetails.length
      ? alertRow.specDetails.map((s) => `${s.spec}:剩${s.remaining}`).join('、')
      : (prod.rawSpecNote || '無備註');
    hintBox.textContent = `即時推算總可用：${availText} ｜ 各規格剩餘：${specSummary}`;
  });

  // 上方「重新填寫」：僅重置品項輸入區，保留業務姓名與下方暫存列
  document.getElementById('off-reset-entry-btn').addEventListener('click', resetOfflineEntryInputs);

  // 上方「寫入訂單暫存列」
  document.getElementById('off-add-item-btn').addEventListener('click', () => {
    const prod = sheetProducts.find((p) => p.name === productSelect.value);
    if (!prod) {
      alert('請先選擇叫貨商品');
      productSelect.focus();
      return;
    }

    const spec = specSelect.value.trim() || '單一規格';
    const petSize = sizeSelect.value.trim() || '不限尺寸';
    const qty = parseInt(qtyInput.value, 10);
    if (Number.isNaN(qty) || qty <= 0) {
      alert('叫貨數量必須為大於 0 的整數');
      qtyInput.focus();
      return;
    }

    // 若多列同品名含有對應規格/尺寸的專屬 SKU，自動匹配
    const exactVariant = prod.variantSkuRows.find(
      (r) => r.specs.includes(spec) && r.sizes.includes(petSize)
    );
    const resolvedSku = exactVariant ? exactVariant.sku : prod.sku;

    // 防呆：偵測重複品項（同 SKU + 規格 + 尺寸）提供合併數量
    const dupIndex = offlineDraftItems.findIndex(
      (it) => it.sku === resolvedSku && it.spec === spec && it.pet_size === petSize
    );
    if (dupIndex >= 0) {
      const target = offlineDraftItems[dupIndex];
      const merge = confirm(
        `暫存列已有相同品項：\n${target.product_name}｜${target.spec}｜${target.pet_size}（目前 ${target.qty} 件）\n\n點擊「確定」直接累加數量至 ${target.qty + qty} 件；點擊「取消」則不新增。`
      );
      if (!merge) return;
      target.qty += qty;
    } else {
      offlineDraftItems.push({
        sku: resolvedSku,
        product_name: prod.name,
        spec,
        pet_size: petSize,
        qty
      });
    }

    renderOfflineDraftList();
    resetOfflineEntryInputs();
  });

  // 中間暫存列右側「X」刪除（附帶防呆確認）
  draftListEl.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-remove-draft-idx]');
    if (!removeBtn) return;

    const idx = Number(removeBtn.dataset.removeDraftIdx);
    const item = offlineDraftItems[idx];
    if (!item) return;

    const ok = confirm(
      `確定要刪除第 ${idx + 1} 列暫存資料嗎？\n\n` +
      `• 商品：${item.product_name}\n` +
      `• 規格：${item.spec}\n` +
      `• 尺寸：${item.pet_size}\n` +
      `• 數量：${item.qty} 件`
    );
    if (!ok) return;

    offlineDraftItems.splice(idx, 1);
    renderOfflineDraftList();
  });

  // 下方「送出訂單」
  submitBtn.addEventListener('click', async () => {
    if (!offlineDraftItems.length) {
      alert('暫存列目前是空的，請先加入至少一項叫貨品項。');
      return;
    }

    const salesRep = document.getElementById('off-rep').value.trim();
    const note = document.getElementById('off-note').value.trim();
    if (!salesRep) {
      alert('請填寫「負責業務／經辦人員」。');
      document.getElementById('off-rep').focus();
      return;
    }

    const totalQty = offlineDraftItems.reduce((s, it) => s + it.qty, 0);
    const previewLines = offlineDraftItems
      .map((it, i) => `${i + 1}. ${it.product_name}｜${it.spec}｜${it.pet_size} × ${it.qty}`)
      .join('\n');

    const ok = confirm(
      `確認送出以下業務線下叫貨單並立即扣庫？\n\n` +
      `業務人員：${salesRep}\n` +
      `整單備註：${note || '無'}\n\n` +
      `${previewLines}\n\n` +
      `合計：${offlineDraftItems.length} 項 / ${totalQty} 件`
    );
    if (!ok) return;

    submitBtn.disabled = true;
    submitBtn.textContent = '送出扣庫中...';

    const { data, error } = await sb.rpc('admin_create_offline_order_batch', {
      p_items: offlineDraftItems,
      p_sales_rep: salesRep,
      p_note: note
    });

    submitBtn.textContent = '送出訂單';

    if (error) {
      submitBtn.disabled = false;
      alert(`送出叫貨單失敗：${error.message}`);
      return;
    }

    alert(`已建立叫貨單 ${data.order_no}（共 ${data.item_count} 項 / ${data.total_qty} 件）並完成扣庫！`);
    offlineDraftItems = [];
    document.getElementById('off-rep').value = '';
    document.getElementById('off-note').value = '';
    resetOfflineEntryInputs();
    renderOfflineDraftList();
    modal.hidden = true;
    await loadAllInventoryData();
  });

  function resetOfflineEntryInputs() {
    productSelect.value = '';
    specSelect.innerHTML = '<option value="">請先選擇商品</option>';
    sizeSelect.innerHTML = '<option value="">請先選擇商品</option>';
    specSelect.disabled = true;
    sizeSelect.disabled = true;
    qtyInput.value = '1';
    hintBox.textContent = '選擇商品後將顯示盤點庫存與各規格參考剩餘數。';
  }
}

function renderOfflineDraftList() {
  const listEl = document.getElementById('off-draft-list');
  const summaryEl = document.getElementById('off-draft-summary');
  const submitBtn = document.getElementById('off-submit-btn');

  const totalQty = offlineDraftItems.reduce((s, it) => s + it.qty, 0);
  summaryEl.textContent = `共 ${offlineDraftItems.length} 項 / 總計 ${totalQty} 件`;
  submitBtn.disabled = offlineDraftItems.length === 0;

  if (!offlineDraftItems.length) {
    listEl.innerHTML = '<div class="off-draft-empty">尚未加入任何叫貨品項，請於上方填寫後點擊「寫入訂單暫存列」。</div>';
    return;
  }

  listEl.innerHTML = offlineDraftItems
    .map((item, idx) => `
      <div class="off-draft-row">
        <div class="off-draft-info">
          <strong>${idx + 1}. ${escapeHtml(item.product_name)}</strong>
          <div class="off-draft-tags">
            <span>規格：${escapeHtml(item.spec)}</span>
            <span>尺寸：${escapeHtml(item.pet_size)}</span>
          </div>
        </div>
        <span class="off-draft-qty">× ${item.qty}</span>
        <button type="button" class="off-remove-btn" data-remove-draft-idx="${idx}" aria-label="刪除此列" title="刪除此列">X</button>
      </div>
    `)
    .join('');
}

/* ================= 工具函式 ================= */
function pickField(obj, keys) {
  const entries = Object.entries(obj || {});
  for (const key of keys) {
    const exact = entries.find(([k]) => k.trim().toLowerCase() === key.toLowerCase());
    if (exact && exact[1] !== null && exact[1] !== undefined) return String(exact[1]);
  }
  return '';
}

function parseSpecStockNotes(raw) {
  const entries = [];
  const unparsed = [];
  if (!raw) return { entries, unparsed };

  raw.split(/[,，;；\n|]+/).forEach((chunk) => {
    const t = chunk.trim();
    if (!t) return;
    const m = t.match(/^(.+?)\s*[:：=]\s*(-?\d+)\s*(?:件|個|組|包)?$/);
    if (m) {
      entries.push({ spec: m[1].trim(), qty: parseInt(m[2], 10) });
    } else {
      unparsed.push(t);
    }
  });
  return { entries, unparsed };
}

function parseCsvToObjects(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && next === '\n') i++;
        row.push(field);
        if (row.some((cell) => cell.trim() !== '')) rows.push(row);
        row = []; field = '';
      } else field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ''; });
    return obj;
  });
}

function normalizeKey(str) {
  return String(str ?? '').trim().toUpperCase();
}

function formatTaipeiTime(isoStr) {
  if (!isoStr) return '-';
  return new Date(isoStr).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  });
}

function toTaipeiDateStr(isoStr) {
  return new Date(isoStr).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}