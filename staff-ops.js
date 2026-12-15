const staffSupabase = ZeraAuthGuard.createClient();
const staffStatus = document.getElementById('backend-status');

document.getElementById('backend-logout-btn').addEventListener('click', async () => {
    try {
        await ZeraAuthGuard.logout(staffSupabase);
    } catch (error) {
        staffStatus.textContent = `登出失敗：${error.message}`;
        staffStatus.classList.add('is-error');
    }
});

document.addEventListener('DOMContentLoaded', async () => {
    try {
        const staff = await ZeraAuthGuard.protectPage(staffSupabase, 'staff');
        if (!staff) return;
        document.getElementById('staff-profile-badge').textContent =
            `${staff.display_name || staff.email || '員工'} (${staff.role})`;
        staffStatus.textContent = '帳號權限已確認。此員工角色尚未配置可操作的資料模組。';
    } catch (error) {
        console.error('初始化員工後台失敗：', error);
        staffStatus.textContent = `初始化員工後台失敗：${error.message}`;
        staffStatus.classList.add('is-error');
        document.body.classList.remove('auth-checking');
    }
});
