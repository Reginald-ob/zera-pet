const ZeraAuthGuard = (() => {
    const ROLE_HOME = Object.freeze({
        admin: 'admin-dashboard.html',
        groomer: 'groomer-portal.html',
        staff: 'staff-ops.html'
    });
    const SUPABASE_URL = 'https://gmoumuxmbbagjgwnevss.supabase.co';
    const SUPABASE_ANON_KEY = 'sb_publishable_4_-jBNZHWDD7Imp6GKkXXg_6FxxtOyP';

    function createClient() {
        if (!window.supabase?.createClient) {
            throw new Error('Supabase SDK 尚未載入。');
        }
        return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }

    function redirectTo(path) {
        window.location.replace(new URL(path, window.location.href).href);
    }

    async function protectPage(supabaseClient, allowedRole) {
        if (!Object.prototype.hasOwnProperty.call(ROLE_HOME, allowedRole)) {
            throw new Error(`不支援的後台角色：${allowedRole}`);
        }

        let session;
        try {
            const { data, error } = await supabaseClient.auth.getSession();
            if (error) throw error;
            session = data.session;
        } catch (error) {
            console.error('確認後台登入狀態失敗：', error);
            redirectTo('index.html');
            return null;
        }

        if (!session?.user) {
            redirectTo('index.html');
            return null;
        }

        let staff;
        try {
            const { data, error } = await supabaseClient
                .from('staff_accounts')
                .select('id, email, display_name, role, groomer_code, is_active')
                .eq('id', session.user.id)
                .maybeSingle();
            if (error) throw error;
            staff = data;
        } catch (error) {
            console.error('驗證後台帳號權限失敗：', error);
            redirectTo('index.html');
            return null;
        }

        if (!staff || !staff.is_active || !Object.prototype.hasOwnProperty.call(ROLE_HOME, staff.role)) {
            try {
                const { error } = await supabaseClient.auth.signOut();
                if (error) console.error('停用後台帳號登出失敗：', error);
            } catch (error) {
                console.error('停用後台帳號登出時發生錯誤：', error);
            }
            redirectTo('index.html');
            return null;
        }

        if (staff.role !== allowedRole && staff.role !== 'admin') {
            redirectTo(ROLE_HOME[staff.role]);
            return null;
        }

        document.body.classList.remove('auth-checking');
        return staff;
    }

    async function logout(supabaseClient) {
        const { error } = await supabaseClient.auth.signOut();
        if (error) throw error;
        redirectTo('index.html');
    }

    return Object.freeze({ createClient, protectPage, logout });
})();
