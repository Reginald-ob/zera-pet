const adminSupabase = ZeraAuthGuard.createClient();
const backendStatus = document.getElementById('backend-status');
let currentStaffId = null;
let cachedOrders = [];
let cachedReservations = [];

const ORDER_STATUS_MAP = {
    '未結帳': '未結帳',
    '處理中': '處理中',
    '已完成': '已完成',
    '已取消': '已取消'
};

const GROOMING_STATUS_MAP = {
    '已付款處理中': '已付款處理中',
    '已取消': '已取消',
    '已完成': '已完成'
};

const editorState = {
    type: null,
    recordId: null,
    isUnlocked: false,
    originalSnapshot: null,
    workingItems: [],
    workingSlots: []
};

function setBackendStatus(message, isError = false) {
    backendStatus.textContent = message;
    backendStatus.classList.toggle('is-error', isError);
}

function makeCell(value) {
    const cell = document.createElement('td');
    cell.textContent = value === null || value === undefined || value === '' ? '—' : String(value);
    return cell;
}

function renderTable(container, headers, rows) {
    container.replaceChildren();
    if (!rows.length) {
        container.textContent = '目前沒有符合條件的資料。';
        return;
    }

    const table = document.createElement('table');
    table.className = 'backend-table';
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    headers.forEach(label => {
        const header = document.createElement('th');
        header.scope = 'col';
        header.textContent = label;
        headerRow.appendChild(header);
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    rows.forEach(row => tbody.appendChild(row));
    table.appendChild(tbody);
    container.appendChild(table);
}

function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-TW');
}

function showTableMessage(tbody, columnCount, message) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = columnCount;
    cell.textContent = message;
    row.appendChild(cell);
    tbody.replaceChildren(row);
}

function makeStatusSelect(status, statusMap, onChange) {
    const select = document.createElement('select');
    select.className = `inline-status-select ${statusClass(status)}`;
    select.setAttribute('aria-label', '變更資料狀態');

    const options = { ...statusMap };
    if (status && !Object.prototype.hasOwnProperty.call(options, status)) {
        options[status] = status;
    }
    Object.entries(options).forEach(([value, label]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        option.selected = value === status;
        select.appendChild(option);
    });

    select.addEventListener('click', event => event.stopPropagation());
    select.addEventListener('dblclick', event => event.stopPropagation());
    select.addEventListener('change', () => onChange(select, status));
    return select;
}

function statusClass(status) {
    if (status === '已取消') return 'status-cancelled';
    if (status === '已完成') return 'status-completed';
    if (status === '處理中' || status === '已付款處理中') return 'status-processing';
    return 'status-pending';
}

function parseJsonValue(value, label) {
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch (error) {
        throw new Error(`${label} JSON 格式錯誤：${error.message}`);
    }
}

function cloneValue(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function parseReservedSlots(reservation) {
    const parsed = parseJsonValue(reservation.reserved_slots || [], '預約時段');
    if (!Array.isArray(parsed)) {
        throw new Error(`預約 ${reservation.id} 的 reserved_slots 不是陣列。`);
    }
    if (parsed.length) return parsed.map(slot => ({ ...slot }));
    if (reservation.groomer_id || reservation.reserved_time) {
        return [{
            groomer_id: reservation.groomer_id || '',
            groomer_name: reservation.groomer_name || '',
            groomer_title: reservation.groomer_title || '',
            time: reservation.reserved_time || '',
            price: Number(reservation.price) || 0
        }];
    }
    return [];
}

function getShippingLabel(method) {
    const labels = {
        '7-11': '7-ELEVEN',
        FamilyMart: '全家',
        BlackCat: '黑貓宅急便',
        HCT: '新竹物流'
    };
    return labels[method] || method || '—';
}

function formatMoney(value) {
    return `NT$ ${(Number(value) || 0).toLocaleString()}`;
}

async function loadStaffAccounts() {
    const container = document.getElementById('staff-list-container');
    container.textContent = '載入人員名單中...';

    const { data, error } = await adminSupabase
        .from('staff_accounts')
        .select('id, email, display_name, role, groomer_code, is_active, created_at')
        .order('created_at', { ascending: false });
    if (error) {
        container.textContent = `讀取人員權限失敗：${error.message}`;
        setBackendStatus('讀取人員權限失敗，請確認資料庫 RLS 政策與網路連線。', true);
        return;
    }

    const rows = (data || []).map(staff => {
        const row = document.createElement('tr');
        row.append(
            makeCell(staff.display_name),
            makeCell(staff.email),
            makeCell(staff.role),
            makeCell(staff.groomer_code),
            makeCell(staff.is_active ? '啟用中' : '已停用'),
            makeCell(formatDate(staff.created_at))
        );

        const actionCell = document.createElement('td');
        const toggleButton = document.createElement('button');
        toggleButton.type = 'button';
        toggleButton.className = 'backend-tab-btn backend-row-action';
        toggleButton.dataset.staffId = staff.id;
        toggleButton.dataset.nextActive = String(!staff.is_active);
        toggleButton.textContent = staff.is_active ? '停用帳號' : '重新啟用';
        toggleButton.disabled = staff.id === currentStaffId;
        if (staff.id === currentStaffId) {
            toggleButton.title = '不能從目前登入的帳號停用自己';
        }
        actionCell.appendChild(toggleButton);
        row.appendChild(actionCell);
        return row;
    });

    renderTable(container, ['姓名', 'Email', '角色', '美容師代碼', '狀態', '建立時間', '操作'], rows);
    setBackendStatus(`已載入 ${(data || []).length} 筆人員資料。`);
}

function initStaffForm() {
    const roleSelect = document.getElementById('staff-role-select');
    const groomerCodeInput = document.getElementById('groomer-code-input');
    const form = document.getElementById('assign-staff-form');
    if (!roleSelect || !groomerCodeInput || !form) return;

    roleSelect.addEventListener('change', () => {
        const isGroomer = roleSelect.value === 'groomer';
        groomerCodeInput.style.display = isGroomer ? 'block' : 'none';
        groomerCodeInput.required = isGroomer;
        if (!isGroomer) groomerCodeInput.value = '';
    });
    roleSelect.dispatchEvent(new Event('change'));

    form.addEventListener('submit', async event => {
        event.preventDefault();
        const submitBtn = document.getElementById('assign-submit-btn');
        const feedback = document.getElementById('assign-feedback-msg');
        submitBtn.disabled = true;
        feedback.style.color = '#374151';
        feedback.textContent = '權限寫入中...';

        try {
            const { error } = await adminSupabase.rpc('admin_assign_staff_by_email', {
                p_email: document.getElementById('staff-email-input').value.trim(),
                p_display_name: document.getElementById('staff-name-input').value.trim(),
                p_role: roleSelect.value,
                p_groomer_code: groomerCodeInput.value.trim()
            });
            if (error) {
                feedback.style.color = '#b91c1c';
                feedback.textContent = `開通失敗：${error.message}`;
                return;
            }

            feedback.style.color = '#047857';
            feedback.textContent = '權限已成功開通！該帳號重新登入前台即可進入對應後台。';
            form.reset();
            roleSelect.dispatchEvent(new Event('change'));
            await loadStaffAccounts();
        } catch (error) {
            console.error('開通人員後台權限失敗：', error);
            feedback.style.color = '#b91c1c';
            feedback.textContent = `開通失敗：${error.message || '發生非預期錯誤，請稍後再試。'}`;
        } finally {
            submitBtn.disabled = false;
        }
    });
}

async function loadOrders() {
    const tbody = document.getElementById('orders-tbody');
    showTableMessage(tbody, 6, '載入訂單中...');
    const { data, error } = await adminSupabase
        .from('orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
    if (error) {
        showTableMessage(tbody, 6, `讀取訂單失敗：${error.message}`);
        setBackendStatus('讀取訂單失敗，請確認資料庫 RLS 政策與網路連線。', true);
        return;
    }

    cachedOrders = data || [];
    if (!cachedOrders.length) {
        showTableMessage(tbody, 6, '目前尚無訂單資料。');
        setBackendStatus('目前沒有訂單資料。');
        return;
    }

    const rows = cachedOrders.map(order => {
        const row = document.createElement('tr');
        row.className = 'dblclick-row';
        row.dataset.orderId = order.order_id;
        row.title = '雙擊檢視或編輯訂單';

        const orderCell = makeCell(order.order_id);
        orderCell.classList.add('font-bold');
        const recipientCell = document.createElement('td');
        recipientCell.textContent = `${order.recipient_name || '—'} / ${order.recipient_phone || '—'}`;
        const shippingCell = document.createElement('td');
        const shippingDetails = [getShippingLabel(order.shipping_method), order.store_name, order.shipping_address]
            .filter(Boolean)
            .join(' · ');
        shippingCell.textContent = shippingDetails || '—';
        row.append(
            orderCell,
            recipientCell,
            shippingCell,
            makeCell(order.payment_last5 || '未填寫'),
            makeCell(formatMoney((Number(order.items_amount) || 0) + (Number(order.shipping_fee) || 0)))
        );

        const statusCell = document.createElement('td');
        statusCell.appendChild(makeStatusSelect(order.status, ORDER_STATUS_MAP, (select, oldStatus) => {
            quickUpdateOrderStatus(order.order_id, select.value, oldStatus);
        }));
        row.appendChild(statusCell);
        row.addEventListener('dblclick', () => {
            try {
                openOrderDetailModal(order.order_id);
            } catch (openError) {
                console.error('開啟訂單明細失敗：', openError);
                setBackendStatus(`開啟訂單明細失敗：${openError.message}`, true);
            }
        });
        return row;
    });

    tbody.replaceChildren(...rows);
    setBackendStatus(`已載入 ${cachedOrders.length} 筆訂單（最多顯示 200 筆）。`);
}

async function quickUpdateOrderStatus(orderId, newStatus, oldStatus) {
    if (newStatus === oldStatus) return;
    const label = ORDER_STATUS_MAP[newStatus] || newStatus;
    if (!window.confirm(`確定將訂單 ${orderId} 狀態更改為「${label}」？`)) {
        await loadOrders();
        return;
    }

    try {
        const { data, error } = await adminSupabase
            .from('orders')
            .update({ status: newStatus, updated_at: new Date().toISOString() })
            .eq('order_id', orderId)
            .select('order_id')
            .maybeSingle();
        if (error || !data) {
            throw new Error(error?.message || '資料庫政策未允許此操作。');
        }
        setBackendStatus(`訂單 ${orderId} 狀態已更新為「${label}」。`);
    } catch (error) {
        console.error('更新訂單狀態失敗：', error);
        setBackendStatus(`更新訂單狀態失敗：${error.message}`, true);
    }
    await loadOrders();
}

function makeInputField(labelText, id, type, value, options = {}) {
    const label = document.createElement('label');
    label.className = 'field-group';
    const caption = document.createElement('span');
    caption.textContent = labelText;
    const input = document.createElement('input');
    input.id = id;
    input.type = type;
    input.value = value === null || value === undefined ? '' : String(value);
    if (options.required) input.required = true;
    if (options.min !== undefined) input.min = String(options.min);
    if (options.step !== undefined) input.step = String(options.step);
    if (options.maxLength !== undefined) input.maxLength = options.maxLength;
    label.append(caption, input);
    return label;
}

function makeTextareaField(labelText, id, value, rows = 3) {
    const label = document.createElement('label');
    label.className = 'field-group';
    const caption = document.createElement('span');
    caption.textContent = labelText;
    const textarea = document.createElement('textarea');
    textarea.id = id;
    textarea.rows = rows;
    textarea.value = value === null || value === undefined ? '' : String(value);
    label.append(caption, textarea);
    return label;
}

function makeSelectField(labelText, id, value, options) {
    const label = document.createElement('label');
    label.className = 'field-group';
    const caption = document.createElement('span');
    caption.textContent = labelText;
    const select = document.createElement('select');
    select.id = id;
    const optionList = [...options];
    if (value && !optionList.some(option => option.value === value)) {
        optionList.push({ value, label: `${value}（目前值）` });
    }
    optionList.forEach(item => {
        const option = document.createElement('option');
        option.value = item.value;
        option.textContent = item.label;
        option.selected = item.value === value;
        select.appendChild(option);
    });
    label.append(caption, select);
    return label;
}

function makeSection(title) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    heading.style.margin = '0 0 10px';
    heading.style.fontSize = '15px';
    section.appendChild(heading);
    return section;
}

function makeGrid() {
    const grid = document.createElement('div');
    grid.className = 'form-grid-2';
    return grid;
}

function parseOrderItems(value) {
    const items = parseJsonValue(value || [], '訂單商品明細');
    if (!Array.isArray(items)) throw new Error('訂單商品明細必須是陣列。');
    return items.map(item => ({
        ...item,
        quantity: Number(item.quantity) || 1,
        price: Number(item.price) || 0
    }));
}

function openOrderDetailModal(orderId) {
    const order = cachedOrders.find(item => item.order_id === orderId);
    if (!order) return;

    editorState.type = 'order';
    editorState.recordId = order.order_id;
    editorState.isUnlocked = false;
    editorState.workingItems = parseOrderItems(order.items);
    editorState.originalSnapshot = {
        recipient_name: order.recipient_name || '',
        recipient_phone: order.recipient_phone || '',
        shipping_method: order.shipping_method || '',
        shipping_address: order.shipping_address || '',
        store_id: order.store_id || '',
        store_name: order.store_name || '',
        payment_last5: order.payment_last5 || '',
        shipping_fee: Number(order.shipping_fee) || 0,
        items_amount: Number(order.items_amount) || 0,
        status: order.status || '',
        items: JSON.stringify(editorState.workingItems)
    };

    document.getElementById('detail-modal-title').textContent = `訂單詳細內容｜${order.order_id}`;
    const body = document.getElementById('detail-modal-body');
    body.replaceChildren();

    const orderSection = makeSection('收件與付款資料');
    const fields = makeGrid();
    fields.append(
        makeSelectField('訂單狀態', 'ed-order-status', order.status, Object.entries(ORDER_STATUS_MAP).map(([value, label]) => ({ value, label }))),
        makeInputField('匯款帳號末五碼', 'ed-order-payment-last5', 'text', order.payment_last5 || '', { maxLength: 5 }),
        makeInputField('收件人姓名', 'ed-order-recipient-name', 'text', order.recipient_name || '', { required: true }),
        makeInputField('收件人電話', 'ed-order-recipient-phone', 'tel', order.recipient_phone || '', { required: true }),
        makeSelectField('物流方式', 'ed-order-shipping-method', order.shipping_method, [
            { value: '7-11', label: '7-ELEVEN 超商取貨' },
            { value: 'FamilyMart', label: '全家超商取貨' },
            { value: 'BlackCat', label: '黑貓宅急便' },
            { value: 'HCT', label: '新竹物流' }
        ]),
        makeInputField('門市／宅配地址', 'ed-order-shipping-address', 'text', order.shipping_address || '', { required: true }),
        makeInputField('門市名稱', 'ed-order-store-name', 'text', order.store_name || ''),
        makeInputField('門市代碼', 'ed-order-store-id', 'text', order.store_id || '')
    );
    orderSection.appendChild(fields);
    body.appendChild(orderSection);

    const itemsSection = makeSection('商品明細');
    const itemsToolbar = document.createElement('div');
    itemsToolbar.style.display = 'flex';
    itemsToolbar.style.justifyContent = 'space-between';
    itemsToolbar.style.alignItems = 'center';
    itemsToolbar.style.gap = '8px';
    const itemsHint = document.createElement('span');
    itemsHint.textContent = '修改品名、規格、數量或單價會重新計算商品小計。';
    const addItemButton = document.createElement('button');
    addItemButton.type = 'button';
    addItemButton.id = 'ed-add-item-btn';
    addItemButton.className = 'btn-outline';
    addItemButton.textContent = '新增品項';
    itemsToolbar.append(itemsHint, addItemButton);
    const itemsBox = document.createElement('div');
    itemsBox.id = 'ed-order-items-box';
    itemsSection.append(itemsToolbar, itemsBox);
    body.appendChild(itemsSection);

    const totalsSection = makeSection('金額');
    const totals = makeGrid();
    totals.append(
        makeInputField('運費（NT$）', 'ed-order-shipping-fee', 'number', order.shipping_fee || 0, { min: 0, step: 1 }),
        makeInputField('商品小計（自動計算）', 'ed-order-items-amount', 'number', order.items_amount || 0, { min: 0, step: 1 }),
        makeInputField('應付總額（自動計算）', 'ed-order-total', 'number', (Number(order.items_amount) || 0) + (Number(order.shipping_fee) || 0), { min: 0, step: 1 })
    );
    totals.querySelector('#ed-order-items-amount').readOnly = true;
    totals.querySelector('#ed-order-total').readOnly = true;
    totalsSection.appendChild(totals);
    body.appendChild(totalsSection);

    addItemButton.addEventListener('click', () => {
        editorState.workingItems.push({ sku: '', name: '', variant: '', price: 0, quantity: 1 });
        renderEditableOrderItems();
        recalculateOrderTotal();
        syncEditorLockUI();
    });
    itemsBox.addEventListener('input', handleOrderItemInput);
    itemsBox.addEventListener('click', handleOrderItemClick);
    document.getElementById('ed-order-shipping-fee').addEventListener('input', recalculateOrderTotal);

    renderEditableOrderItems();
    recalculateOrderTotal();
    syncEditorLockUI();
    document.getElementById('detail-editor-modal').hidden = false;
}

function renderEditableOrderItems() {
    const box = document.getElementById('ed-order-items-box');
    box.replaceChildren();
    editorState.workingItems.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = 'item-edit-row';
        row.dataset.itemIndex = String(index);
        const fields = [
            ['name', '品名', 'text', item.name || ''],
            ['variant', '規格', 'text', item.variant || ''],
            ['quantity', '數量', 'number', item.quantity],
            ['price', '單價', 'number', item.price]
        ];
        fields.forEach(([key, placeholder, type, value]) => {
            const input = document.createElement('input');
            input.type = type;
            input.placeholder = placeholder;
            input.value = String(value ?? '');
            input.dataset.itemField = key;
            if (key === 'quantity') {
                input.min = '1';
                input.step = '1';
            } else if (key === 'price') {
                input.min = '0';
                input.step = '1';
            }
            row.appendChild(input);
        });
        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'btn-outline';
        removeButton.dataset.removeItem = 'true';
        removeButton.textContent = '移除';
        row.appendChild(removeButton);
        box.appendChild(row);
    });
}

function handleOrderItemInput(event) {
    const input = event.target.closest('[data-item-field]');
    if (!input) return;
    const row = input.closest('[data-item-index]');
    const item = editorState.workingItems[Number(row.dataset.itemIndex)];
    if (!item) return;
    const key = input.dataset.itemField;
    item[key] = key === 'quantity' || key === 'price' ? input.value : input.value;
    recalculateOrderTotal();
}

function handleOrderItemClick(event) {
    const button = event.target.closest('[data-remove-item]');
    if (!button) return;
    if (editorState.workingItems.length <= 1) {
        window.alert('訂單至少須保留一項商品明細。');
        return;
    }
    const row = button.closest('[data-item-index]');
    editorState.workingItems.splice(Number(row.dataset.itemIndex), 1);
    renderEditableOrderItems();
    recalculateOrderTotal();
    syncEditorLockUI();
}

function recalculateOrderTotal() {
    const subtotal = editorState.workingItems.reduce((sum, item) => {
        const quantity = Number(item.quantity);
        const price = Number(item.price);
        return sum + (Number.isFinite(quantity) ? quantity : 0) * (Number.isFinite(price) ? price : 0);
    }, 0);
    const feeInput = document.getElementById('ed-order-shipping-fee');
    const fee = Number(feeInput?.value);
    const shippingFee = Number.isFinite(fee) ? Math.max(0, fee) : 0;
    const subtotalInput = document.getElementById('ed-order-items-amount');
    const totalInput = document.getElementById('ed-order-total');
    if (subtotalInput) subtotalInput.value = String(subtotal);
    if (totalInput) totalInput.value = String(subtotal + shippingFee);
}

function validateOrderEdits() {
    const recipientName = document.getElementById('ed-order-recipient-name').value.trim();
    const recipientPhone = document.getElementById('ed-order-recipient-phone').value.trim();
    const paymentLast5 = document.getElementById('ed-order-payment-last5').value.trim();
    const shippingMethod = document.getElementById('ed-order-shipping-method').value;
    const shippingAddress = document.getElementById('ed-order-shipping-address').value.trim();
    const shippingFee = Number(document.getElementById('ed-order-shipping-fee').value);
    const status = document.getElementById('ed-order-status').value;

    if (!recipientName || !recipientPhone || !shippingMethod || !shippingAddress) {
        throw new Error('收件人姓名、電話、物流方式與配送地址不可空白。');
    }
    if (paymentLast5 && !/^\d{5}$/.test(paymentLast5)) {
        throw new Error('匯款末五碼必須為 5 位數字，或留空。');
    }
    if (!Number.isSafeInteger(shippingFee) || shippingFee < 0) {
        throw new Error('運費必須是大於或等於 0 的整數。');
    }
    if (!Object.prototype.hasOwnProperty.call(ORDER_STATUS_MAP, status) && status !== editorState.originalSnapshot.status) {
        throw new Error('訂單狀態無效。');
    }
    if (!editorState.workingItems.length) {
        throw new Error('訂單至少須保留一項商品明細。');
    }

    const items = editorState.workingItems.map((item, index) => {
        const quantity = Number(item.quantity);
        const price = Number(item.price);
        const name = String(item.name || '').trim();
        if (!name) throw new Error(`第 ${index + 1} 項商品名稱不可空白。`);
        if (!Number.isSafeInteger(quantity) || quantity < 1) {
            throw new Error(`第 ${index + 1} 項商品數量必須是正整數。`);
        }
        if (!Number.isSafeInteger(price) || price < 0) {
            throw new Error(`第 ${index + 1} 項商品單價必須是大於或等於 0 的整數。`);
        }
        return { ...item, name, variant: String(item.variant || '').trim(), quantity, price };
    });
    const itemsAmount = items.reduce((sum, item) => sum + item.quantity * item.price, 0);
    if (!Number.isSafeInteger(itemsAmount) || !Number.isSafeInteger(itemsAmount + shippingFee)) {
        throw new Error('金額超出安全整數範圍。');
    }

    return {
        recipient_name: recipientName,
        recipient_phone: recipientPhone,
        payment_last5: paymentLast5 || null,
        shipping_method: shippingMethod,
        shipping_address: shippingAddress,
        store_id: document.getElementById('ed-order-store-id').value.trim() || null,
        store_name: document.getElementById('ed-order-store-name').value.trim() || null,
        shipping_fee: shippingFee,
        items_amount: itemsAmount,
        status,
        items
    };
}

async function saveOrderEdits() {
    if (!editorState.isUnlocked) return;
    let updated;
    try {
        updated = validateOrderEdits();
    } catch (error) {
        setBackendStatus(`訂單編輯驗證失敗：${error.message}`, true);
        window.alert(error.message);
        return;
    }

    const original = editorState.originalSnapshot;
    const changes = [
        ['收件人姓名', original.recipient_name, updated.recipient_name],
        ['收件人電話', original.recipient_phone, updated.recipient_phone],
        ['訂單狀態', original.status, updated.status],
        ['物流方式', original.shipping_method, updated.shipping_method],
        ['配送地址', original.shipping_address, updated.shipping_address],
        ['門市名稱', original.store_name, updated.store_name || ''],
        ['門市代碼', original.store_id, updated.store_id || ''],
        ['匯款末五碼', original.payment_last5, updated.payment_last5 || ''],
        ['運費', original.shipping_fee, updated.shipping_fee],
        ['商品小計', original.items_amount, updated.items_amount],
        ['商品明細', original.items, JSON.stringify(updated.items)]
    ].filter(([, before, after]) => String(before ?? '') !== String(after ?? ''))
        .map(([label, before, after]) => `• ${label}：${before || '—'} → ${after || '—'}`);

    if (!changes.length) {
        setBackendStatus('未偵測到訂單資料變更。');
        return;
    }

    const total = updated.items_amount + updated.shipping_fee;
    if (!window.confirm(`請核對以下異動：\n\n${changes.join('\n')}\n\n商品小計：${formatMoney(updated.items_amount)}\n運費：${formatMoney(updated.shipping_fee)}\n應付總額：${formatMoney(total)}\n\n確定寫入資料庫？`)) return;

    const saveButton = document.getElementById('detail-save-btn');
    saveButton.disabled = true;
    try {
        const { data, error } = await adminSupabase
            .from('orders')
            .update({ ...updated, updated_at: new Date().toISOString() })
            .eq('order_id', editorState.recordId)
            .select('order_id')
            .maybeSingle();
        if (error || !data) {
            throw new Error(error?.message || '沒有更新資料，請確認管理員 RLS 政策。');
        }
        const orderId = editorState.recordId;
        closeEditorModal(true);
        setBackendStatus(`訂單 ${orderId} 已更新。`);
        await loadOrders();
    } catch (error) {
        console.error('儲存訂單異動失敗：', error);
        setBackendStatus(`儲存訂單異動失敗：${error.message}`, true);
        window.alert(`儲存失敗：${error.message}`);
    } finally {
        saveButton.disabled = !editorState.isUnlocked;
    }
}

function reservationSlotSummary(reservation) {
    return parseReservedSlots(reservation)
        .map(slot => `${slot.groomer_name || slot.groomer_id || '未指定'} · ${slot.time || slot.reserved_time || '未指定時段'}`)
        .join('、') || '未指定時段';
}

async function loadGroomingReservations() {
    const tbody = document.getElementById('grooming-tbody');
    showTableMessage(tbody, 6, '載入預約中...');
    const { data, error } = await adminSupabase
        .from('grooming_reservations')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);
    if (error) {
        showTableMessage(tbody, 6, `讀取美容預約失敗：${error.message}`);
        setBackendStatus('讀取美容預約失敗，請確認資料庫 RLS 政策與網路連線。', true);
        return;
    }

    cachedReservations = data || [];
    if (!cachedReservations.length) {
        showTableMessage(tbody, 6, '目前尚無美容預約資料。');
        setBackendStatus('目前沒有美容預約資料。');
        return;
    }

    const rows = cachedReservations.map(reservation => {
        const row = document.createElement('tr');
        row.className = 'dblclick-row';
        row.dataset.reservationId = reservation.id;
        row.title = '雙擊檢視或編輯美容預約';
        const contactCell = document.createElement('td');
        contactCell.textContent = `${reservation.contact_name || '—'} · ${formatDate(reservation.created_at)}`;
        row.append(
            contactCell,
            makeCell(reservationSlotSummary(reservation)),
            makeCell(reservation.pet_count),
            makeCell(reservation.address),
            makeCell(reservation.payment_last5 || '未填寫')
        );

        const statusCell = document.createElement('td');
        statusCell.appendChild(makeStatusSelect(reservation.status, GROOMING_STATUS_MAP, (select, oldStatus) => {
            quickUpdateGroomingStatus(reservation.id, select.value, oldStatus);
        }));
        row.appendChild(statusCell);
        row.addEventListener('dblclick', () => {
            try {
                openGroomingDetailModal(reservation.id);
            } catch (openError) {
                console.error('開啟美容預約明細失敗：', openError);
                setBackendStatus(`開啟美容預約明細失敗：${openError.message}`, true);
            }
        });
        return row;
    });
    tbody.replaceChildren(...rows);
    setBackendStatus(`已載入 ${cachedReservations.length} 筆美容預約（最多顯示 500 筆）。`);
}

async function quickUpdateGroomingStatus(reservationId, newStatus, oldStatus) {
    if (newStatus === oldStatus) return;
    const label = GROOMING_STATUS_MAP[newStatus] || newStatus;
    if (!window.confirm(`確定將美容預約狀態更改為「${label}」？`)) {
        await loadGroomingReservations();
        return;
    }

    try {
        if (oldStatus === '已取消' && newStatus !== '已取消') {
            const reservation = cachedReservations.find(item => item.id === reservationId);
            if (!reservation) throw new Error('找不到欲重新啟用的預約資料。');
            const conflicts = await findReservationSlotConflicts(parseReservedSlots(reservation), reservationId);
            if (conflicts.length) {
                throw new Error(`無法重新啟用，美容師時段已被其他有效預約占用：${conflicts.join('、')}`);
            }
        }
        const { data, error } = await adminSupabase
            .from('grooming_reservations')
            .update({ status: newStatus })
            .eq('id', reservationId)
            .select('id')
            .maybeSingle();
        if (error || !data) {
            throw new Error(error?.message || '資料庫政策未允許此操作。');
        }
        setBackendStatus(`美容預約狀態已更新為「${label}」。`);
    } catch (error) {
        console.error('更新美容預約狀態失敗：', error);
        setBackendStatus(`更新美容預約狀態失敗：${error.message}`, true);
    }
    await loadGroomingReservations();
}

function openGroomingDetailModal(reservationId) {
    const reservation = cachedReservations.find(item => item.id === reservationId);
    if (!reservation) return;
    editorState.type = 'grooming';
    editorState.recordId = reservation.id;
    editorState.isUnlocked = false;
    editorState.workingSlots = parseReservedSlots(reservation);
    editorState.originalSnapshot = {
        contact_name: reservation.contact_name || '',
        contact_phone: reservation.contact_phone || '',
        address: reservation.address || '',
        pet_count: Number(reservation.pet_count) || 1,
        payment_last5: reservation.payment_last5 || '',
        status: reservation.status || '',
        reserved_slots: JSON.stringify(editorState.workingSlots),
        pet_health: cloneValue(parseJsonValue(reservation.pet_health || {}, '寵物健康資料')),
        env_assessment: cloneValue(parseJsonValue(reservation.env_assessment || {}, '居家環境資料')),
        community_parking: cloneValue(parseJsonValue(reservation.community_parking || {}, '社區與停車資料')),
        site_protection: cloneValue(parseJsonValue(reservation.site_protection || {}, '現場保護資料'))
    };

    document.getElementById('detail-modal-title').textContent = `美容預約詳細內容｜${formatDate(reservation.created_at)}`;
    const body = document.getElementById('detail-modal-body');
    body.replaceChildren();

    const contactSection = makeSection('聯絡與預約資料');
    const contactFields = makeGrid();
    contactFields.append(
        makeSelectField('預約狀態', 'ed-grooming-status', reservation.status, Object.entries(GROOMING_STATUS_MAP).map(([value, label]) => ({ value, label }))),
        makeInputField('聯絡人', 'ed-grooming-contact-name', 'text', reservation.contact_name || '', { required: true }),
        makeInputField('聯絡電話', 'ed-grooming-contact-phone', 'tel', reservation.contact_phone || '', { required: true }),
        makeInputField('寵物數量', 'ed-grooming-pet-count', 'number', reservation.pet_count || 1, { min: 1, step: 1 }),
        makeInputField('匯款末五碼', 'ed-grooming-payment-last5', 'text', reservation.payment_last5 || '', { maxLength: 5 })
    );
    contactSection.appendChild(contactFields);
    contactSection.appendChild(makeInputField('到府服務地址', 'ed-grooming-address', 'text', reservation.address || '', { required: true }));
    body.appendChild(contactSection);

    const slotsSection = makeSection('美容師與預約時段');
    const slotsToolbar = document.createElement('div');
    slotsToolbar.style.display = 'flex';
    slotsToolbar.style.justifyContent = 'flex-end';
    const addSlotButton = document.createElement('button');
    addSlotButton.type = 'button';
    addSlotButton.id = 'ed-add-slot-btn';
    addSlotButton.className = 'btn-outline';
    addSlotButton.textContent = '新增時段';
    slotsToolbar.appendChild(addSlotButton);
    const slotsBox = document.createElement('div');
    slotsBox.id = 'ed-grooming-slots-box';
    slotsSection.append(slotsToolbar, slotsBox);
    body.appendChild(slotsSection);

    const jsonSection = makeSection('健康與環境評估（JSON）');
    const jsonFields = makeGrid();
    jsonFields.append(
        makeTextareaField('寵物健康資料', 'ed-grooming-pet-health', JSON.stringify(editorState.originalSnapshot.pet_health, null, 2), 5),
        makeTextareaField('居家環境評估', 'ed-grooming-env-assessment', JSON.stringify(editorState.originalSnapshot.env_assessment, null, 2), 5),
        makeTextareaField('社區規範與停車', 'ed-grooming-community-parking', JSON.stringify(editorState.originalSnapshot.community_parking, null, 2), 5),
        makeTextareaField('現場環境保護', 'ed-grooming-site-protection', JSON.stringify(editorState.originalSnapshot.site_protection, null, 2), 5)
    );
    jsonSection.appendChild(jsonFields);
    body.appendChild(jsonSection);

    renderEditableGroomingSlots();
    addSlotButton.addEventListener('click', () => {
        editorState.workingSlots.push({ groomer_id: '', groomer_name: '', groomer_title: '', time: '', price: 0 });
        renderEditableGroomingSlots();
        syncEditorLockUI();
    });
    slotsBox.addEventListener('input', handleGroomingSlotInput);
    slotsBox.addEventListener('click', handleGroomingSlotClick);

    syncEditorLockUI();
    document.getElementById('detail-editor-modal').hidden = false;
}

function renderEditableGroomingSlots() {
    const box = document.getElementById('ed-grooming-slots-box');
    box.replaceChildren();
    editorState.workingSlots.forEach((slot, index) => {
        const section = document.createElement('div');
        section.className = 'form-grid-2';
        section.dataset.slotIndex = String(index);
        section.style.padding = '10px';
        section.style.marginBottom = '8px';
        section.style.background = '#f9fafb';
        section.style.borderRadius = '8px';
        [
            ['groomer_id', '美容師代碼', slot.groomer_id || ''],
            ['groomer_name', '美容師姓名', slot.groomer_name || ''],
            ['groomer_title', '美容師職稱', slot.groomer_title || ''],
            ['time', '預約時段（含日期）', slot.time || slot.reserved_time || ''],
            ['price', '服務單價（NT$）', Number(slot.price) || 0]
        ].forEach(([key, labelText, value]) => {
            const field = makeInputField(labelText, '', key === 'price' ? 'number' : 'text', value);
            const input = field.querySelector('input');
            input.dataset.slotField = key;
            if (key === 'price') {
                input.min = '0';
                input.step = '1';
            }
            section.appendChild(field);
        });
        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'btn-outline';
        removeButton.dataset.removeSlot = 'true';
        removeButton.textContent = '移除此時段';
        section.appendChild(removeButton);
        box.appendChild(section);
    });
}

function handleGroomingSlotInput(event) {
    const input = event.target.closest('[data-slot-field]');
    if (!input) return;
    const row = input.closest('[data-slot-index]');
    const slot = editorState.workingSlots[Number(row.dataset.slotIndex)];
    if (!slot) return;
    slot[input.dataset.slotField] = input.value;
}

function handleGroomingSlotClick(event) {
    const button = event.target.closest('[data-remove-slot]');
    if (!button) return;
    if (editorState.workingSlots.length <= 1) {
        window.alert('至少須保留一個預約時段；如要取消預約，請將狀態設為「已取消」。');
        return;
    }
    const row = button.closest('[data-slot-index]');
    editorState.workingSlots.splice(Number(row.dataset.slotIndex), 1);
    renderEditableGroomingSlots();
    syncEditorLockUI();
}

function validateGroomingEdits() {
    const contactName = document.getElementById('ed-grooming-contact-name').value.trim();
    const contactPhone = document.getElementById('ed-grooming-contact-phone').value.trim();
    const address = document.getElementById('ed-grooming-address').value.trim();
    const petCount = Number(document.getElementById('ed-grooming-pet-count').value);
    const paymentLast5 = document.getElementById('ed-grooming-payment-last5').value.trim();
    const status = document.getElementById('ed-grooming-status').value;

    if (!contactName || !contactPhone || !address) {
        throw new Error('聯絡人、電話與服務地址不可空白。');
    }
    if (!Number.isSafeInteger(petCount) || petCount < 1) {
        throw new Error('寵物數量必須是正整數。');
    }
    if (paymentLast5 && !/^\d{5}$/.test(paymentLast5)) {
        throw new Error('匯款末五碼必須為 5 位數字，或留空。');
    }
    if (!Object.prototype.hasOwnProperty.call(GROOMING_STATUS_MAP, status) && status !== editorState.originalSnapshot.status) {
        throw new Error('預約狀態無效。');
    }

    const slots = editorState.workingSlots.map((slot, index) => {
        const groomerId = String(slot.groomer_id || '').trim();
        const time = String(slot.time || slot.reserved_time || '').trim();
        const price = Number(slot.price);
        if (!groomerId || !time) {
            throw new Error(`第 ${index + 1} 個時段必須填寫美容師代碼與預約時段。`);
        }
        if (!Number.isSafeInteger(price) || price < 0) {
            throw new Error(`第 ${index + 1} 個時段的單價必須是大於或等於 0 的整數。`);
        }
        return {
            ...slot,
            groomer_id: groomerId,
            groomer_name: String(slot.groomer_name || '').trim(),
            groomer_title: String(slot.groomer_title || '').trim(),
            time,
            price
        };
    });

    const jsonFields = [
        ['pet_health', 'ed-grooming-pet-health'],
        ['env_assessment', 'ed-grooming-env-assessment'],
        ['community_parking', 'ed-grooming-community-parking'],
        ['site_protection', 'ed-grooming-site-protection']
    ];
    const parsedJson = {};
    for (const [field, id] of jsonFields) {
        try {
            parsedJson[field] = JSON.parse(document.getElementById(id).value);
        } catch (error) {
            throw new Error(`${field} JSON 格式錯誤：${error.message}`);
        }
    }

    return {
        contact_name: contactName,
        contact_phone: contactPhone,
        address,
        pet_count: petCount,
        payment_last5: paymentLast5 || null,
        status,
        reserved_slots: slots,
        groomer_id: slots[0]?.groomer_id || null,
        reserved_time: slots[0]?.time || null,
        ...parsedJson
    };
}

function getSlotIdentity(slot) {
    return `${String(slot.groomer_id || '').trim()}\u0000${String(slot.time || slot.reserved_time || '').trim()}`;
}

async function findReservationSlotConflicts(slots, reservationId) {
    const { data, error } = await adminSupabase
        .from('grooming_reservations')
        .select('id,reserved_slots,groomer_id,reserved_time,status')
        .neq('status', '已取消')
        .neq('id', reservationId);
    if (error) throw new Error(`檢查時段撞期失敗：${error.message}`);

    const conflicts = [];
    for (const slot of slots) {
        for (const other of data || []) {
            let otherSlots;
            try {
                otherSlots = parseReservedSlots(other);
            } catch (parseError) {
                console.error('解析其他預約時段失敗：', parseError);
                throw new Error(`無法確認預約 ${other.id} 是否撞期，請先檢查該筆預約資料。`);
            }
            if (otherSlots.some(otherSlot =>
                String(otherSlot.groomer_id || '').trim() === String(slot.groomer_id || '').trim() &&
                String(otherSlot.time || otherSlot.reserved_time || '').trim() === String(slot.time || slot.reserved_time || '').trim()
            )) {
                conflicts.push(`${slot.groomer_id} · ${slot.time || slot.reserved_time}`);
            }
        }
    }
    return [...new Set(conflicts)];
}

async function checkGroomingSlotConflicts(slots, reservationId, status) {
    if (status === '已取消') return;

    const originalSlots = editorState.originalSnapshot.reserved_slots
        ? JSON.parse(editorState.originalSnapshot.reserved_slots)
        : [];
    const originalIds = new Set(originalSlots.map(getSlotIdentity));
    const newSlots = slots.filter(slot => !originalIds.has(getSlotIdentity(slot)));
    if (!newSlots.length && editorState.originalSnapshot.status !== '已取消') return;

    const seen = new Set();
    for (const slot of slots) {
        const identity = getSlotIdentity(slot);
        if (seen.has(identity)) {
            throw new Error(`美容師 ${slot.groomer_id} 的時段 ${slot.time} 在此預約中重複。`);
        }
        seen.add(identity);
    }

    const conflicts = await findReservationSlotConflicts(newSlots.length ? newSlots : slots, reservationId);
    if (conflicts.length) {
        throw new Error(`時段已被其他有效預約占用：${conflicts.join('、')}`);
    }
}

async function saveGroomingEdits() {
    if (!editorState.isUnlocked) return;
    let updated;
    try {
        updated = validateGroomingEdits();
        await checkGroomingSlotConflicts(updated.reserved_slots, editorState.recordId, updated.status);
    } catch (error) {
        setBackendStatus(`美容預約驗證失敗：${error.message}`, true);
        window.alert(error.message);
        return;
    }

    const original = editorState.originalSnapshot;
    const changes = [
        ['聯絡人', original.contact_name, updated.contact_name],
        ['聯絡電話', original.contact_phone, updated.contact_phone],
        ['服務地址', original.address, updated.address],
        ['寵物數量', original.pet_count, updated.pet_count],
        ['匯款末五碼', original.payment_last5, updated.payment_last5 || ''],
        ['預約狀態', original.status, updated.status],
        ['美容師／時段／費用', original.reserved_slots, JSON.stringify(updated.reserved_slots)],
        ['寵物健康資料', JSON.stringify(original.pet_health), JSON.stringify(updated.pet_health)],
        ['居家環境評估', JSON.stringify(original.env_assessment), JSON.stringify(updated.env_assessment)],
        ['社區規範與停車', JSON.stringify(original.community_parking), JSON.stringify(updated.community_parking)],
        ['現場環境保護', JSON.stringify(original.site_protection), JSON.stringify(updated.site_protection)]
    ].filter(([, before, after]) => String(before ?? '') !== String(after ?? ''))
        .map(([label, before, after]) => `• ${label}：${before || '—'} → ${after || '—'}`);

    if (!changes.length) {
        setBackendStatus('未偵測到美容預約資料變更。');
        return;
    }
    if (!window.confirm(`請核對以下美容預約異動：\n\n${changes.join('\n')}\n\n確定寫入資料庫？`)) return;

    const saveButton = document.getElementById('detail-save-btn');
    saveButton.disabled = true;
    try {
        const { data, error } = await adminSupabase
            .from('grooming_reservations')
            .update({
                contact_name: updated.contact_name,
                contact_phone: updated.contact_phone,
                address: updated.address,
                pet_count: updated.pet_count,
                payment_last5: updated.payment_last5,
                status: updated.status,
                reserved_slots: updated.reserved_slots,
                groomer_id: updated.groomer_id,
                reserved_time: updated.reserved_time,
                pet_health: updated.pet_health,
                env_assessment: updated.env_assessment,
                community_parking: updated.community_parking,
                site_protection: updated.site_protection
            })
            .eq('id', editorState.recordId)
            .select('id')
            .maybeSingle();
        if (error || !data) {
            throw new Error(error?.message || '沒有更新資料，請確認管理員 RLS 政策。');
        }
        const reservationId = editorState.recordId;
        closeEditorModal(true);
        setBackendStatus(`美容預約 ${reservationId} 已更新。`);
        await loadGroomingReservations();
    } catch (error) {
        console.error('儲存美容預約異動失敗：', error);
        setBackendStatus(`儲存美容預約異動失敗：${error.message}`, true);
        window.alert(`儲存失敗：${error.message}`);
    } finally {
        saveButton.disabled = !editorState.isUnlocked;
    }
}

function syncEditorLockUI() {
    const isUnlocked = editorState.isUnlocked;
    const banner = document.getElementById('edit-guard-banner');
    banner.classList.toggle('is-locked', !isUnlocked);
    banner.classList.toggle('is-editing', isUnlocked);
    document.getElementById('guard-status-text').textContent = isUnlocked
        ? '⚠️ 編輯模式：完成檢查後仍須確認異動清單才會儲存。'
        : '🔒 檢視模式：欄位鎖定，避免誤改。';
    document.getElementById('unlock-edit-btn').hidden = isUnlocked;
    document.getElementById('detail-save-btn').disabled = !isUnlocked;
    document.getElementById('detail-modal-body')
        .querySelectorAll('input, select, textarea, button')
        .forEach(element => {
            if (element.readOnly) return;
            element.disabled = !isUnlocked;
        });
}

function closeEditorModal(force = false) {
    if (!force && editorState.isUnlocked && !window.confirm('目前處於編輯模式，確定放棄修改並關閉？')) return;
    document.getElementById('detail-editor-modal').hidden = true;
    editorState.type = null;
    editorState.recordId = null;
    editorState.isUnlocked = false;
    editorState.originalSnapshot = null;
    editorState.workingItems = [];
    editorState.workingSlots = [];
}

function initEditorGuardEvents() {
    document.getElementById('unlock-edit-btn').addEventListener('click', () => {
        if (editorState.isUnlocked) return;
        if (!window.confirm('確定解除唯讀鎖定並進入編輯模式？修改會直接影響訂單金額或美容師排程。')) return;
        editorState.isUnlocked = true;
        syncEditorLockUI();
    });

    document.getElementById('detail-save-btn').addEventListener('click', () => {
        if (editorState.type === 'order') saveOrderEdits();
        else if (editorState.type === 'grooming') saveGroomingEdits();
    });
    document.getElementById('detail-modal-close-btn').addEventListener('click', () => closeEditorModal());
    document.getElementById('detail-cancel-btn').addEventListener('click', () => closeEditorModal());
    document.getElementById('detail-editor-modal').addEventListener('click', event => {
        if (event.target === event.currentTarget) closeEditorModal();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !document.getElementById('detail-editor-modal').hidden) {
            closeEditorModal();
        }
    });
}

const loaders = {
    staff: loadStaffAccounts,
    orders: loadOrders,
    grooming: loadGroomingReservations
};

async function runLoader(key) {
    try {
        await loaders[key]();
    } catch (error) {
        console.error(`載入 ${key} 後台資料失敗：`, error);
        const containerId = key === 'staff'
            ? 'staff-list-container'
            : key === 'orders' ? 'orders-tbody' : 'grooming-tbody';
        const container = document.getElementById(containerId);
        if (container) container.textContent = `載入失敗：${error.message}`;
        setBackendStatus(`載入失敗：${error.message}`, true);
    }
}

function initTabs() {
    document.querySelectorAll('[data-tab]').forEach(button => {
        button.addEventListener('click', async () => {
            const target = button.dataset.tab;
            document.querySelectorAll('[data-tab]').forEach(tabButton => {
                const active = tabButton === button;
                tabButton.classList.toggle('is-active', active);
                tabButton.setAttribute('aria-selected', String(active));
            });
            document.querySelectorAll('.backend-panel').forEach(panel => {
                panel.hidden = panel.id !== `admin-panel-${target}`;
            });
            await runLoader(target);
        });
    });

    document.querySelectorAll('[data-refresh]').forEach(button => {
        button.addEventListener('click', () => runLoader(button.dataset.refresh));
    });
}

function initStaffActions() {
    document.getElementById('staff-list-container').addEventListener('click', async event => {
        const button = event.target.closest('[data-staff-id]');
        if (!button) return;
        const nextActive = button.dataset.nextActive === 'true';
        const action = nextActive ? '重新啟用' : '停用';
        if (!window.confirm(`確定要${action}此人員帳號嗎？`)) return;

        button.disabled = true;
        try {
            const { data, error } = await adminSupabase
                .from('staff_accounts')
                .update({ is_active: nextActive, updated_at: new Date().toISOString() })
                .eq('id', button.dataset.staffId)
                .select('id')
                .maybeSingle();
            if (error || !data) {
                throw new Error(error?.message || '資料庫政策未允許此操作。');
            }
        } catch (error) {
            console.error(`${action}人員帳號失敗：`, error);
            setBackendStatus(`${action}帳號失敗：${error.message}`, true);
            button.disabled = false;
            return;
        }
        await runLoader('staff');
    });
}

document.getElementById('backend-logout-btn').addEventListener('click', async () => {
    try {
        await ZeraAuthGuard.logout(adminSupabase);
    } catch (error) {
        setBackendStatus(`登出失敗：${error.message}`, true);
    }
});

document.addEventListener('DOMContentLoaded', async () => {
    try {
        const staff = await ZeraAuthGuard.protectPage(adminSupabase, 'admin');
        if (!staff) return;
        currentStaffId = staff.id;
        document.getElementById('staff-profile-badge').textContent =
            `${staff.display_name || staff.email || '管理員'} (${staff.role})`;

        initTabs();
        initStaffForm();
        initStaffActions();
        initEditorGuardEvents();
        await Promise.all([runLoader('staff'), runLoader('orders'), runLoader('grooming')]);
    } catch (error) {
        console.error('初始化管理後台失敗：', error);
        setBackendStatus(`初始化管理後台失敗：${error.message}`, true);
        document.body.classList.remove('auth-checking');
    }
});
