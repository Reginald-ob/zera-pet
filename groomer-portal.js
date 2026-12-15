const groomerSupabase = ZeraAuthGuard.createClient();
const groomingContainer = document.getElementById('grooming-list-container');
const groomingStatus = document.getElementById('backend-status');
let currentGroomer = null;

function setGroomingStatus(message, isError = false) {
    groomingStatus.textContent = message;
    groomingStatus.classList.toggle('is-error', isError);
}

function appendGroomingCell(row, value) {
    const cell = document.createElement('td');
    cell.textContent = value === null || value === undefined || value === '' ? '—' : String(value);
    row.appendChild(cell);
}

async function loadAssignedGroomingReservations() {
    groomingContainer.textContent = '載入預約資料中...';
    setGroomingStatus('');

    if (!currentGroomer?.groomer_code) {
        groomingContainer.textContent = '此帳號尚未設定美容師代碼，請聯絡管理員。';
        setGroomingStatus('缺少 groomer_code，無法查詢指派預約。', true);
        return;
    }

    let result;
    try {
        result = await groomerSupabase
            .from('grooming_reservations')
            .select('reserved_slots,contact_name,contact_phone,address,pet_count,status,created_at')
            .contains('reserved_slots', [{ groomer_id: currentGroomer.groomer_code }])
            .neq('status', '已取消')
            .order('created_at', { ascending: false })
            .limit(200);
    } catch (error) {
        console.error('讀取美容師預約資料失敗：', error);
        groomingContainer.textContent = `讀取美容預約失敗：${error.message}`;
        setGroomingStatus('讀取失敗，請確認美容師預約資料的 RLS 政策與 groomer_code 設定。', true);
        return;
    }

    const { data, error } = result;
    if (error) {
        groomingContainer.textContent = `讀取美容預約失敗：${error.message}`;
        setGroomingStatus('讀取失敗，請確認美容師預約資料的 RLS 政策與 groomer_code 設定。', true);
        return;
    }

    const rows = (data || []).map(reservation => {
        let slots = reservation.reserved_slots;
        if (typeof slots === 'string') {
            try {
                slots = JSON.parse(slots);
            } catch {
                slots = [];
            }
        }
        const assignedSlots = (Array.isArray(slots) ? slots : [])
            .filter(slot => slot.groomer_id === currentGroomer.groomer_code)
            .map(slot => slot.time || slot.reserved_time || '未指定時段')
            .join('、');

        const row = document.createElement('tr');
        appendGroomingCell(row, reservation.contact_name);
        appendGroomingCell(row, reservation.contact_phone);
        appendGroomingCell(row, reservation.address);
        appendGroomingCell(row, reservation.pet_count);
        appendGroomingCell(row, assignedSlots);
        appendGroomingCell(row, reservation.status);
        const createdAt = new Date(reservation.created_at);
        appendGroomingCell(row, Number.isNaN(createdAt.getTime()) ? '—' : createdAt.toLocaleString('zh-TW'));
        return row;
    });

    groomingContainer.replaceChildren();
    if (!rows.length) {
        groomingContainer.textContent = '目前沒有指派給您的有效預約。';
        setGroomingStatus('');
        return;
    }

    const table = document.createElement('table');
    table.className = 'backend-table';
    const headerRow = document.createElement('tr');
    ['聯絡人', '電話', '服務地址', '寵物數', '預約時段', '狀態', '建立時間'].forEach(label => {
        const header = document.createElement('th');
        header.scope = 'col';
        header.textContent = label;
        headerRow.appendChild(header);
    });
    const thead = document.createElement('thead');
    thead.appendChild(headerRow);
    const tbody = document.createElement('tbody');
    rows.forEach(row => tbody.appendChild(row));
    table.append(thead, tbody);
    groomingContainer.appendChild(table);
    setGroomingStatus(`已載入 ${rows.length} 筆指派預約（最多顯示 200 筆）。`);
}

document.getElementById('refresh-grooming-btn').addEventListener('click', loadAssignedGroomingReservations);

document.getElementById('backend-logout-btn').addEventListener('click', async () => {
    try {
        await ZeraAuthGuard.logout(groomerSupabase);
    } catch (error) {
        setGroomingStatus(`登出失敗：${error.message}`, true);
    }
});

document.addEventListener('DOMContentLoaded', async () => {
    try {
        currentGroomer = await ZeraAuthGuard.protectPage(groomerSupabase, 'groomer');
        if (!currentGroomer) return;
        document.getElementById('staff-profile-badge').textContent =
            `${currentGroomer.display_name || currentGroomer.email || '美容師'} (${currentGroomer.groomer_code || '未設定代碼'})`;
        await loadAssignedGroomingReservations();
    } catch (error) {
        console.error('初始化美容師後台失敗：', error);
        setGroomingStatus(`初始化美容師後台失敗：${error.message}`, true);
        document.body.classList.remove('auth-checking');
    }
});
