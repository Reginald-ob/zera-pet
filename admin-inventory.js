const SUPABASE_URL = 'https://gmoumuxmbbagjgwnevss.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_4_-jBNZHWDD7Imp6GKkXXg_6FxxtOyP';
const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* ================= Google Sheet 資料來源與表頭設定 ================= */
const SHEET_CONFIG = {
  // mode: 'csv'（Google Sheet 發布成 CSV 的公開連結）或 'json'（既有 API 回傳商品陣列）
  mode: 'csv',
  url: 'https://script.google.com/macros/s/AKfycbzVSFUDfgg2bLukXF-rSHlnhg_jX3UkmejTnoFM3WsV_ETot6wuEFsWcpy9oFX9ggI3RQ/exec',

  // 對應 Google Sheet 表頭名稱（可依實際名稱增減別名）
  cols: {
    sku: ['SKU', 'sku', '商品編號', '貨號'],
    name: ['商品名稱', 'name', '品名', 'title'],
    specs: ['規格', 'specs', 'spec', '顏色尺寸'],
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

document.addEventListener('DOMContentLoaded', async () => {
  currentStaff = await ZeraAuthGuard.protectPage(supabase, 'admin');
  if (!currentStaff) return;

  document.getElementById('staff-profile-badge').textContent =
    `${currentStaff.display_name} (${currentStaff.role})`;

  document.getElementById('backend-logout-btn').addEventListener('click', () => {
    ZeraAuthGuard.logout(supabase);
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
  const { data, error } = await supabase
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

  const { data, error } = await supabase.rpc('admin_reset_inventory_baseline');
  if (error) {
    alert(`重設失敗：${error.message}`);
    return;
  }
  baselineAtIso = data;
  document.getElementById('baseline-time-display').textContent = formatTaipeiTime(baselineAtIso);
  computeAndRenderAlertTable();
}

async function loadMovements() {
  const { data, error } = await supabase
    .from('inventory_movements')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  allMovements = data || [];
}

async function loadSheetProducts() {
  const tbody = document.getElementById('alerts-tbody');
  if (!SHEET_CONFIG.url || SHEET_CONFIG.url.includes('YOUR_GOOGLE_SHEET')) {
    sheetProducts = [];
    tbody.innerHTML = '<tr><td colspan="8">請先於 admin-inventory.js 填入 SHEET_CONFIG.url（Google Sheet CSV 或 JSON 連結）。</td></tr>';
    return;
  }

  const res = await fetch(`${SHEET_CONFIG.url}${SHEET_CONFIG.url.includes('?') ? '&' : '?'}_ts=${Date.now()}`);
  if (!res.ok) throw new Error(`讀取 Google Sheet 失敗（HTTP ${res.status}）`);

  let rawRows = [];
  if (SHEET_CONFIG.mode === 'csv') {
    const csvText = await res.text();
    rawRows = parseCsvToObjects(csvText);
  } else {
    const json = await res.json();
    rawRows = Array.isArray(json) ? json : (json.products || json.data || []);
  }

  sheetProducts = rawRows
    .map((row) => {
      const name = pickField(row, SHEET_CONFIG.cols.name).trim();
      const sku = pickField(row, SHEET_CONFIG.cols.sku).trim() || name;
      if (!name) return null;

      const rawCount = pickField(row, SHEET_CONFIG.cols.countedStock).trim();
      const hasCount = rawCount !== '' && !Number.isNaN(Number(rawCount));
      const rawSpecNote = pickField(row, SHEET_CONFIG.cols.specStockNotes).trim();
      const parsedSpec = parseSpecStockNotes(rawSpecNote);

      const fallbackSpecs = pickField(row, SHEET_CONFIG.cols.specs)
        .split(/[,，]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      return {
        sku,
        name,
        hasCount,
        countedQty: hasCount ? parseInt(rawCount, 10) : null,
        rawSpecNote,
        specEntries: parsedSpec.entries,
        specUnparsed: parsedSpec.unparsed,
        specOptions: parsedSpec.entries.length
          ? parsedSpec.entries.map((e) => e.spec)
          : (fallbackSpecs.length ? fallbackSpecs : ['單一規格'])
      };
    })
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

    const { error } = await supabase.rpc('admin_cancel_offline_order', {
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
function initOfflineOrderModal() {
  const modal = document.getElementById('offline-order-modal');
  const openBtn = document.getElementById('open-offline-modal-btn');
  const skuSelect = document.getElementById('off-sku-select');

  openBtn.addEventListener('click', () => {
    modal.hidden = false;
  });

  const closeModal = () => { modal.hidden = true; };
  document.getElementById('off-close-btn').addEventListener('click', closeModal);
  document.getElementById('off-cancel-btn').addEventListener('click', closeModal);

  skuSelect.addEventListener('change', () => {
    const prod = sheetProducts.find((p) => p.sku === skuSelect.value);
    const datalist = document.getElementById('off-spec-datalist');
    const specInput = document.getElementById('off-spec-input');
    const hintBox = document.getElementById('off-stock-hint');

    if (!prod) {
      datalist.innerHTML = '';
      hintBox.textContent = '選擇商品後將顯示目前盤點量與各 Spec 剩餘數。';
      return;
    }

    datalist.innerHTML = prod.specOptions.map((s) => `<option value="${escapeHtml(s)}"></option>`).join('');
    specInput.value = prod.specOptions[0] || '單一規格';

    const row = computedAlertRows.find((r) => r.prod.sku === prod.sku);
    const availText = row && row.availableQty !== null ? row.availableQty : '未填盤點量';
    const specSummary = row && row.specDetails.length
      ? row.specDetails.map((s) => `${s.spec}:剩${s.remaining}`).join('、')
      : (prod.rawSpecNote || '無');
    hintBox.textContent = `即時推算總可用：${availText} ｜ 各規格剩餘：${specSummary}`;
  });

  document.getElementById('offline-order-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const prod = sheetProducts.find((p) => p.sku === skuSelect.value);
    if (!prod) {
      alert('請先選擇商品');
      return;
    }

    const spec = document.getElementById('off-spec-input').value.trim() || '單一規格';
    const qty = parseInt(document.getElementById('off-qty').value, 10);
    const rep = document.getElementById('off-rep').value.trim();
    const note = document.getElementById('off-note').value.trim();

    if (!confirm(`確認登記線下叫貨並立即扣除庫存？\n\n• 商品：${prod.name}\n• 規格：${spec}\n• 數量：${qty}\n• 業務：${rep}`)) return;

    const btn = document.getElementById('off-submit-btn');
    btn.disabled = true;
    const { data, error } = await supabase.rpc('admin_create_offline_order', {
      p_sku: prod.sku,
      p_product_name: prod.name,
      p_spec: spec,
      p_qty: qty,
      p_sales_rep: rep,
      p_note: note
    });
    btn.disabled = false;

    if (error) {
      alert(`登記叫貨失敗：${error.message}`);
      return;
    }

    alert(`已建立叫貨單 ${data.order_no} 並完成扣庫！`);
    e.target.reset();
    closeModal();
    await loadAllInventoryData();
  });
}

function populateOfflineProductSelect() {
  const sel = document.getElementById('off-sku-select');
  sel.innerHTML = '<option value="">請選擇商品...</option>' +
    sheetProducts.map((p) => `<option value="${escapeHtml(p.sku)}">${escapeHtml(p.name)}（${escapeHtml(p.sku)}）</option>`).join('');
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