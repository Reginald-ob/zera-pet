const adminSupabase = ZeraAuthGuard.createClient();
const backendStatus = document.getElementById('backend-status');
let currentStaffId = null;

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

async function loadStaffAccounts() {
    const container = document.getElementById('staff-list-container');
    container.textContent = '載入人員名單中...';
    setBackendStatus('');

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

const roleSelect = document.getElementById('staff-role-select');
const groomerCodeInput = document.getElementById('groomer-code-input');

roleSelect?.addEventListener('change', () => {
    const isGroomer = roleSelect.value === 'groomer';
    groomerCodeInput.style.display = isGroomer ? 'block' : 'none';
    groomerCodeInput.required = isGroomer;
    if (!isGroomer) groomerCodeInput.value = '';
});
roleSelect?.dispatchEvent(new Event('change'));

document.getElementById('assign-staff-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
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

async function loadRemittanceOrders() {
    const container = document.getElementById('finance-list-container');
    container.textContent = '載入匯款資料中...';
    setBackendStatus('');

    const { data, error } = await adminSupabase
        .from('orders')
        .select('order_id, recipient_name, recipient_phone, shipping_method, items_amount, shipping_fee, payment_last5, status, created_at')
        .not('payment_last5', 'is', null)
        .order('created_at', { ascending: false })
        .limit(200);
    if (error) {
        container.textContent = `讀取匯款資料失敗：${error.message}`;
        setBackendStatus('讀取匯款資料失敗，請確認資料庫 RLS 政策與網路連線。', true);
        return;
    }

    const rows = (data || []).map(order => {
        const row = document.createElement('tr');
        const amount = (Number(order.items_amount) || 0) + (Number(order.shipping_fee) || 0);
        row.append(
            makeCell(order.order_id),
            makeCell(formatDate(order.created_at)),
            makeCell(order.recipient_name),
            makeCell(order.recipient_phone),
            makeCell(order.shipping_method),
            makeCell(`NT$ ${amount.toLocaleString()}`),
            makeCell(order.payment_last5),
            makeCell(order.status)
        );
        return row;
    });
    renderTable(container, ['訂單編號', '成立時間', '收件人', '電話', '配送方式', '應付金額', '匯款末五碼', '訂單狀態'], rows);
    setBackendStatus(`已載入 ${(data || []).length} 筆匯款資料（最多顯示 200 筆）。`);
}

function parseReservedSlots(value) {
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return [];
        }
    }
    return Array.isArray(value) ? value : [];
}

async function loadGroomingReservations() {
    const container = document.getElementById('grooming-list-container');
    container.textContent = '載入預約資料中...';
    setBackendStatus('');

    const { data, error } = await adminSupabase
        .from('grooming_reservations')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
    if (error) {
        container.textContent = `讀取美容預約失敗：${error.message}`;
        setBackendStatus('讀取美容預約失敗，請確認資料庫 RLS 政策與網路連線。', true);
        return;
    }

    const rows = (data || []).map(reservation => {
        const slots = parseReservedSlots(reservation.reserved_slots)
            .map(slot => `${slot.groomer_name || slot.groomer_id || '未指定'} · ${slot.time || slot.reserved_time || '未指定時段'}`)
            .join('、');
        const row = document.createElement('tr');
        row.append(
            makeCell(formatDate(reservation.created_at)),
            makeCell(reservation.contact_name),
            makeCell(reservation.contact_phone),
            makeCell(reservation.address),
            makeCell(reservation.pet_count),
            makeCell(slots || reservation.reserved_time),
            makeCell(reservation.payment_last5),
            makeCell(reservation.status)
        );
        return row;
    });
    renderTable(container, ['建立時間', '聯絡人', '電話', '服務地址', '寵物數', '美容師與時段', '匯款末五碼', '狀態'], rows);
    setBackendStatus(`已載入 ${(data || []).length} 筆預約（最多顯示 200 筆）。`);
}

const loaders = {
    staff: loadStaffAccounts,
    finance: loadRemittanceOrders,
    grooming: loadGroomingReservations
};

async function runLoader(key) {
    try {
        await loaders[key]();
    } catch (error) {
        console.error(`載入 ${key} 後台資料失敗：`, error);
        const container = document.getElementById(
            key === 'staff' ? 'staff-list-container' :
                key === 'finance' ? 'finance-list-container' : 'grooming-list-container'
        );
        container.textContent = `載入失敗：${error.message}`;
        setBackendStatus(`載入失敗：${error.message}`, true);
    }
}

document.querySelectorAll('[data-tab]').forEach(button => {
    button.addEventListener('click', async () => {
        const tab = button.dataset.tab;
        document.querySelectorAll('[data-tab]').forEach(tabButton => {
            const active = tabButton === button;
            tabButton.classList.toggle('is-active', active);
            tabButton.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.backend-panel').forEach(panel => {
            panel.hidden = panel.id !== `admin-panel-${tab}`;
        });
        await runLoader(tab);
    });
});

document.querySelectorAll('[data-refresh]').forEach(button => {
    button.addEventListener('click', () => runLoader(button.dataset.refresh));
});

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
            setBackendStatus(`${action}帳號失敗：${error?.message || '資料庫政策未允許此操作。'}`, true);
            button.disabled = false;
            return;
        }
    } catch (error) {
        console.error(`${action}人員帳號失敗：`, error);
        setBackendStatus(`${action}帳號失敗：${error.message}`, true);
        button.disabled = false;
        return;
    }
    await runLoader('staff');
});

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
        await runLoader('staff');
    } catch (error) {
        console.error('初始化管理後台失敗：', error);
        setBackendStatus(`初始化管理後台失敗：${error.message}`, true);
        document.body.classList.remove('auth-checking');
    }
});
