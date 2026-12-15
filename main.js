// ==========================================
    // 安全輔助函式 (Security Helpers)
    // ==========================================
    const DEFAULT_PRODUCT_IMAGE = 'https://pub-30ed009176fe4786a7b9646420668657.r2.dev/PicList2026/06/77f7cf62609ed76a6a33339c107ab693.webp';
    const PRODUCT_FALLBACK_IMAGE_DATA_URL = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 400 400%22%3E%3Crect width=%22400%22 height=%22400%22 fill=%22%23f3f4f6%22/%3E%3C/svg%3E';

    // 通用 HTML 跳脫（含單引號），用於任何插入 innerHTML 的外部資料
    function escapeHtmlSafe(value) {
        if (value === null || value === undefined) return '';
        return String(value).replace(/[&<>"']/g, char => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[char]);
    }

    // 僅允許 http(s) 圖片來源，避免 javascript: 等危險 URL
    function sanitizeImageUrl(url, fallback = '') {
        if (typeof url !== 'string') return fallback;
        const trimmed = url.trim();
        if (!trimmed) return fallback;
        try {
            const parsed = new URL(trimmed, window.location.href);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                return parsed.href;
            }
        } catch (error) {
            // 無效 URL 一律視為不安全
        }
        return fallback;
    }

// ==========================================
    // 0. 全域狀態管理 (State Management) 擴充
    // ==========================================
    
    // Auth 狀態
    let currentUser = null; 
    let currentMemberProfile = null;
    let isLoginMode = true; 

    // 購物車與 Modal 狀態
    let cartState = []; 
    let allProducts = []; 
    let currentModalProduct = null; 
    let currentModalSelections = {}; 
    let currentModalQty = 1;

    // 商品多維度篩選狀態
    let state = {
        petType: 'ALL',      // 'ALL' | 'DOG' | 'CAT' | 'BOTH'
        petSize: 'ALL',      // 'ALL' | 'S' | 'M' | 'L' | 'XL'
        subCode: 'ALL',      // 'ALL' | 'OUT' | 'HOME' | 'FEED' | 'CARE' | 'TOY' | 'HEALTH'
        searchQuery: '',
        sortOrder: 'default'
    };

    // 固定 6 大用途分類對照表
    const SUB_CODE_CATEGORIES = [
        { code: 'ALL', label: '全部用途', en: 'All Uses' },
        { code: 'OUT', label: '外出機能', en: 'Outdoor' },
        { code: 'HOME', label: '居家睡眠', en: 'Home & Bed' },
        { code: 'FEED', label: '飲食餐具', en: 'Dining' },
        { code: 'CARE', label: '清潔護理', en: 'Grooming & Care' },
        { code: 'TOY', label: '益智玩具', en: 'Toys' },
        { code: 'HEALTH', label: '營養保健', en: 'Wellness' }
    ];

    const PET_SIZE_LABELS = {
        ALL: '全體型',
        S: '小型犬 (<10kg)',
        M: '中型犬 (10–25kg)',
        L: '大型犬 (25–35kg)',
        XL: '特大型犬 (>35kg)'
    };

    let selectedModalFaction = null; // 當前 Modal 選定的消費累積派系 ('DOG' | 'CAT' | null)
    let currentRenderedItems = []; // 當前畫面上渲染的商品陣列
    let currentPaymentOrder = null; // 紀錄當前正在付款的訂單資訊
    let currentOrdersData = []; // 存放會員當前所有歷史訂單資料
    let currentGroomingReservations = [];

    // 顯示與隱藏 Loader 函數
    window.showLoader = () => document.getElementById('global-loader')?.classList.remove('hidden');
    window.hideLoader = () => document.getElementById('global-loader')?.classList.add('hidden');

    const pageScrollLocks = new Set();
    let savedPageScrollY = 0;
    let savedPageScrollStyles = null;

    function lockPageScroll(lockId) {
        if (!lockId || pageScrollLocks.has(lockId)) return;

        if (pageScrollLocks.size === 0) {
            savedPageScrollY = window.scrollY;
            savedPageScrollStyles = {
                bodyPosition: document.body.style.position,
                bodyTop: document.body.style.top,
                bodyLeft: document.body.style.left,
                bodyRight: document.body.style.right,
                bodyWidth: document.body.style.width,
                bodyOverflow: document.body.style.overflow,
                htmlOverflow: document.documentElement.style.overflow,
                htmlScrollBehavior: document.documentElement.style.scrollBehavior
            };
            document.body.style.position = 'fixed';
            document.body.style.top = `-${savedPageScrollY}px`;
            document.body.style.left = '0';
            document.body.style.right = '0';
            document.body.style.width = '100%';
            document.body.style.overflow = 'hidden';
            document.documentElement.style.overflow = 'hidden';
        }

        pageScrollLocks.add(lockId);
    }

    function unlockPageScroll(lockId) {
        if (lockId) {
            pageScrollLocks.delete(lockId);
        } else {
            pageScrollLocks.clear();
        }
        if (pageScrollLocks.size > 0 || !savedPageScrollStyles) return;

        const savedStyles = savedPageScrollStyles;
        document.body.style.position = savedStyles.bodyPosition;
        document.body.style.top = savedStyles.bodyTop;
        document.body.style.left = savedStyles.bodyLeft;
        document.body.style.right = savedStyles.bodyRight;
        document.body.style.width = savedStyles.bodyWidth;
        document.body.style.overflow = savedStyles.bodyOverflow;
        document.documentElement.style.overflow = savedStyles.htmlOverflow;
        document.documentElement.style.scrollBehavior = 'auto';
        savedPageScrollStyles = null;
        window.scrollTo(0, savedPageScrollY);
        document.documentElement.style.scrollBehavior = savedStyles.htmlScrollBehavior;
    }

    // ==========================================
    // 2. 購物車核心邏輯 (Cart Management)
    // ==========================================

    function getCartItemKey(item) {
        return `${item.sku}__${item.target_faction || 'DOG'}`;
    }

    function addToCart(productItem) {
        const targetFaction = productItem.target_faction || (productItem.pet_type === 'CAT' ? 'CAT' : 'DOG');
        const normalizedItem = { ...productItem, target_faction: targetFaction };
        const incomingKey = getCartItemKey(normalizedItem);

        const existingIndex = cartState.findIndex(item => getCartItemKey(item) === incomingKey);
        if (existingIndex > -1) {
            cartState[existingIndex].quantity += normalizedItem.quantity;
        } else {
            cartState.push(normalizedItem);
        }

        updateCartUI();
    }

    // 更改購物車內商品數量
    window.changeCartQuantity = function(cartKey, delta) {
        const itemIndex = cartState.findIndex(item => getCartItemKey(item) === cartKey);
        if (itemIndex === -1) return;
        cartState[itemIndex].quantity += delta;
        if (cartState[itemIndex].quantity <= 0) {
            cartState.splice(itemIndex, 1);
        }
        updateCartUI();
    };

    // 移除購物車商品
    window.removeCartItem = function(cartKey) {
        cartState = cartState.filter(item => getCartItemKey(item) !== cartKey);
        updateCartUI();
    };

    // 通用型商品在購物車內直接切換累積派系
    window.toggleCartItemFaction = function(cartKey) {
        const idx = cartState.findIndex(item => getCartItemKey(item) === cartKey);
        if (idx === -1 || cartState[idx].pet_type !== 'BOTH') return;

        const nextFaction = cartState[idx].target_faction === 'DOG' ? 'CAT' : 'DOG';
        const nextKey = `${cartState[idx].sku}__${nextFaction}`;
        const duplicateIdx = cartState.findIndex((item, index) => index !== idx && getCartItemKey(item) === nextKey);

        if (duplicateIdx > -1) {
            cartState[duplicateIdx].quantity += cartState[idx].quantity;
            cartState.splice(idx, 1);
        } else {
            cartState[idx].target_faction = nextFaction;
        }
        updateCartUI();
    };

    // 重新渲染購物車畫面與計算總額
    function updateCartUI() {
        const container = document.getElementById('cart-items-container');
        const cartCountBadges = [
            document.getElementById('cart-count'),
            document.getElementById('mobile-cart-count')
        ].filter(Boolean);
        const subtotalEl = document.getElementById('cart-subtotal');
        const totalEl = document.getElementById('cart-total');

        // 1. 更新導覽列購物車數量標籤
        const totalItems = cartState.reduce((sum, item) => sum + item.quantity, 0);
        cartCountBadges.forEach(cartCountBadge => {
            if (totalItems > 0) {
                cartCountBadge.textContent = totalItems;
                cartCountBadge.classList.remove('hidden');
            } else {
                cartCountBadge.classList.add('hidden');
            }
        });

        // 2. 計算商品總額 (PRD: items_amount 必須為整數)
        const itemsAmount = parseInt(cartState.reduce((sum, item) => sum + (item.price * item.quantity), 0));

        subtotalEl.textContent = `NT$ ${itemsAmount.toLocaleString()}`;
        totalEl.textContent = `NT$ ${itemsAmount.toLocaleString()}`; // 結帳前預設等於小計

        // 3. 渲染商品列表
        if (cartState.length === 0) {
            container.innerHTML = `<div class="text-center py-12 text-zera-black/50 text-sm italic">您的購物車目前沒有任何商品。</div>`;
            return;
        }

        container.innerHTML = cartState.map(item => {
            const key = getCartItemKey(item);
            const safeKey = escapeHtmlSafe(key);
            const safeName = escapeHtmlSafe(item.name);
            const safeVariant = escapeHtmlSafe(item.variant);
            const safeSku = escapeHtmlSafe(item.sku);
            const safeImg = escapeHtmlSafe(sanitizeImageUrl(item.img));
            const quantity = Number(item.quantity) || 0;
            const price = Number(item.price) || 0;
            const factionLabel = item.target_faction === 'CAT' ? '貓派尊榮' : '狗派尊榮';
            const factionBadgeHtml = item.pet_type === 'BOTH'
                ? `<button type="button" data-cart-action="toggle-faction" data-cart-key="${safeKey}" class="mt-1 inline-flex items-center gap-1 text-[11px] bg-zera-cream text-zera-tan hover:bg-zera-tan hover:text-white px-2.5 py-0.5 rounded-full transition-colors">累積至：${factionLabel} ⇄</button>`
                : `<span class="mt-1 inline-block text-[11px] text-zera-black/50">累積至：${factionLabel}</span>`;

            return `
            <div class="flex flex-col md:grid md:grid-cols-12 gap-4 items-start md:items-center py-4 border-b border-zera-tan/10 relative">
                <!-- 刪除按鈕 (手機版顯示於右上, 電腦版於左側) -->
                <button type="button" data-cart-action="remove" data-cart-key="${safeKey}" aria-label="移除商品" class="absolute top-4 right-0 md:relative md:top-auto md:right-auto md:col-span-1 text-zera-black/40 hover:text-red-800 transition-colors">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>

                <!-- 商品資訊 -->
                <div class="col-span-5 flex gap-4 w-full">
                    <div class="w-20 h-20 bg-white rounded-lg border border-zera-tan/10 overflow-hidden flex-shrink-0">
                        <img src="${safeImg}" class="w-full h-full object-contain p-1" alt="${safeName}">
                    </div>
                    <div class="flex flex-col justify-center pr-6">
                        <h4 class="text-sm font-bold text-zera-black line-clamp-1">${safeName}</h4>
                        <p class="text-xs text-zera-black/60 mt-1">規格: ${safeVariant}</p>
                        ${factionBadgeHtml}
                        <p class="text-[10px] font-serif text-zera-black/40 mt-1 tracking-widest">SKU: ${safeSku}</p>
                    </div>
                </div>

                <!-- 單價 (手機版隱藏) -->
                <div class="col-span-2 text-center hidden md:block font-serif text-sm">
                    NT$ ${price.toLocaleString()}
                </div>

                <!-- 數量控制 -->
                <div class="col-span-2 flex items-center justify-start md:justify-center w-full mt-2 md:mt-0">
                    <div class="flex items-center border border-zera-tan/30 rounded-full px-2 py-1">
                        <button type="button" data-cart-action="decrease" data-cart-key="${safeKey}" aria-label="減少數量" class="w-6 h-6 flex items-center justify-center text-zera-black hover:text-zera-tan focus:outline-none">-</button>
                        <span class="w-8 text-center text-xs font-serif">${quantity}</span>
                        <button type="button" data-cart-action="increase" data-cart-key="${safeKey}" aria-label="增加數量" class="w-6 h-6 flex items-center justify-center text-zera-black hover:text-zera-tan focus:outline-none">+</button>
                    </div>
                </div>

                <!-- 小計 (手機版顯示於右下) -->
                <div class="col-span-2 text-right font-serif text-sm font-bold text-zera-tan absolute bottom-4 right-0 md:relative md:bottom-auto md:right-auto md:mt-0">
                    NT$ ${(price * quantity).toLocaleString()}
                </div>
            </div>
        `}).join('');

        container.querySelectorAll('[data-cart-action]').forEach(button => {
            button.addEventListener('click', () => {
                const key = button.dataset.cartKey;
                switch (button.dataset.cartAction) {
                    case 'toggle-faction':
                        window.toggleCartItemFaction(key);
                        break;
                    case 'remove':
                        window.removeCartItem(key);
                        break;
                    case 'decrease':
                        window.changeCartQuantity(key, -1);
                        break;
                    case 'increase':
                        window.changeCartQuantity(key, 1);
                        break;
                }
            });
        });
    }

document.addEventListener('DOMContentLoaded', () => {
// ==========================================
    // 0. 多國語言字典 (i18n Dictionary) 與 切換邏輯
    // ==========================================
    const i18nDictionary = {
        'zh-TW': {
            'nav_member': '會員中心',
            'nav_brand': '品牌美學',
            'nav_news': '最新消息',
            'nav_products': '探索系列',
            'nav_delivery': '大型商品預約配送',
            'nav_training': '專業訓犬師預約',
            'nav_grooming': '到府寵物美容預約',
            'nav_contact': '聯絡我們',
            'hero_title': '為您的高貴夥伴<br><span class="text-zera-tan">打造極致生活</span>',
            'hero_desc': 'ZERA 融匯杜賓之堅毅與邊牧之靈動，以極致美學，為您的摯愛寫下溫潤生活的篇章。',
            'btn_checkout': '前往結帳 Checkout',
            'section_news_title': 'LATEST NEWS / 最新消息',
            'news_1_title': '四季通用機能外出系列全新上市',
            'news_1_desc': '專為四季設計的防風防暴雨寵物雨衣，使用科技防水複合布料及塗層，現已開放預訂。',
            'news_2_title': 'ZERA會籍權益全面升級公告',
            'news_2_desc': '即日起，所有會員將享有超商取貨『無條件免運』優惠。待會員系統全面上線，過去累積的消費紀錄，對應的會員福利回饋均會無損延續。',
            'news_3_title': 'ZERA 品牌寵物用品預訂網站上線',
            'news_3_desc': '結合各大品管優良工廠，產品經過多次質量實測。僅接受預訂訂單，需等待10~15日。',
            'section_products_title': '探索精品系列',
            'search_placeholder': '搜尋當前分類產品名稱或描述...',
            'sort_default': '預設順序',
            'sort_price_desc': '價格：由高至低',
            'sort_price_asc': '價格：由低至高',
            'no_products_found': '沒有找到符合當前條件的精品。',
            'btn_buy_now': '立即購買',
            'btn_add_to_cart': '加入購物車 Add to Cart',
            'modal_quantity': 'Quantity',
            'section_bespoke_title': '大型商品配送 / 預約服務',
            'bespoke_desc': '【大型特殊商品包裹】<br>ZERA 提供之部分商品，因體積重量超出一般快遞限制，或商品性質須經由冷鏈運輸、裝釘木架加強包裝等特殊服務，請聯繫客服為您安排專屬物流，為您爭取最划算運費。',
            'btn_bespoke_reserve': '前往諮詢預約',
            'footer_about_title': '關於 ZERA',
            'footer_about_desc': 'ZERA 之名，源於杜賓 Zeus 與邊牧 Vira 的靈魂共鳴。我們創立之初衷，乃是渴望將精緻細膩的照護哲學，化作平實優雅的可能，讓摯愛伴侶在每一刻陪伴中，皆能享有頂級生活之品質與尊榮。',
            'footer_contact_title': '聯絡我們',
            'footer_service_hours': '服務時間：週一至週五 8:00 - 18:00',
            'footer_service_note': '平日若遇國定假日或公休則彈性回覆',
            'footer_line': '官方 LINE: @117erntk'
        },
        'en-US': {
            'nav_member': 'Member Center',
            'nav_brand': 'Brand Story',
            'nav_news': 'Latest News',
            'nav_products': 'Collections',
            'nav_delivery': 'Bespoke Delivery',
            'nav_training': 'Dog Training',
            'nav_grooming': 'In-Home Grooming',
            'nav_contact': 'Contact Us',
            'hero_title': 'For Your Noble Companion<br><span class="text-zera-tan">The Ultimate Lifestyle</span>',
            'hero_desc': 'ZERA blends the resilience of a Doberman with the agility of a Border Collie, writing a chapter of elegant living for your beloved with ultimate aesthetics.',
            'btn_checkout': 'Proceed to Checkout',
            'section_news_title': 'LATEST NEWS',
            'news_1_title': 'All-Season Functional Outdoor Collection Now Available',
            'news_1_desc': 'Windproof and stormproof pet raincoats designed for all seasons, featuring high-tech waterproof composite fabrics and coatings. Now open for pre-order.',
            'news_2_title': 'ZERA Membership Benefits Upgrade Announcement',
            'news_2_desc': 'Effective immediately, all members enjoy unconditional free shipping for convenience store pickup. Once the membership system is fully launched, all past spending records and corresponding benefits will carry over seamlessly.',
            'news_3_title': 'ZERA Premium Pet Supplies Pre-Order Website is Live',
            'news_3_desc': 'Partnering with top-tier quality-controlled factories, our products undergo rigorous testing. Pre-orders only; estimated wait time is 10-15 days.',
            'section_products_title': 'EXPLORE PREMIUM COLLECTIONS',
            'search_placeholder': 'Search product names or descriptions...',
            'sort_default': 'Default Sorting',
            'sort_price_desc': 'Price: High to Low',
            'sort_price_asc': 'Price: Low to High',
            'no_products_found': 'No premium products found matching the current criteria.',
            'btn_buy_now': 'Buy Now',
            'btn_add_to_cart': 'Add to Cart',
            'modal_quantity': 'Quantity',
            'section_bespoke_title': 'Bespoke Delivery / Reservation Service',
            'bespoke_desc': '[Large/Special Parcels]<br>Due to size, weight, or special requirements (e.g., cold chain transit, wooden crating), certain ZERA products exceed standard shipping limits. Please contact customer service to arrange specialized logistics and secure the best shipping rates.',
            'btn_bespoke_reserve': 'Contact to Reserve',
            'footer_about_title': 'About ZERA',
            'footer_about_desc': 'The name ZERA originates from the soul resonance between Zeus the Doberman and Vira the Border Collie. Our founding mission is to transform the philosophy of exquisite and meticulous care into an elegant reality, ensuring your beloved companions enjoy top-tier quality and prestige in every moment shared.',
            'footer_contact_title': 'Contact Us',
            'footer_service_hours': 'Service Hours: Mon - Fri 8:00 AM - 6:00 PM',
            'footer_service_note': 'Flexible responses during national holidays or non-working days.',
            'footer_line': 'Official LINE: @117erntk'
        }
    };

    let currentLang = localStorage.getItem('zera_lang') || 'zh-TW';

    window.switchLanguage = function(lang, isInitialLoad = false) {
        currentLang = lang;
        localStorage.setItem('zera_lang', lang);
        
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (i18nDictionary[lang] && i18nDictionary[lang][key]) {
                el.innerHTML = i18nDictionary[lang][key]; 
            }
        });

        document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const key = el.getAttribute('data-i18n-placeholder');
            if (i18nDictionary[lang] && i18nDictionary[lang][key]) {
                el.placeholder = i18nDictionary[lang][key];
            }
        });

        // 防呆機制：如果是初次載入，不強制重繪產品列表 (交給 Google Sheets API 自己接手)
        if (!isInitialLoad && typeof renderProducts === 'function') {
            renderCategoryButtons();
            renderProducts();
        }
    };

    const languageLabels = {
        'zh-TW': { full: '繁體中文', short: '繁中' },
        'en-US': { full: 'English', short: 'EN' }
    };
    const langToggleButton = document.getElementById('lang-toggle-btn');
    function updateLangButtonUI(lang) {
        const labels = languageLabels[lang];
        if (!langToggleButton || !labels) return;
        langToggleButton.querySelector('.lang-full').textContent = labels.full;
        langToggleButton.querySelector('.lang-short').textContent = labels.short;
    }

    if (langToggleButton) {
        updateLangButtonUI(currentLang);
        langToggleButton.addEventListener('click', () => {
            const nextLanguage = currentLang === 'zh-TW' ? 'en-US' : 'zh-TW';
            switchLanguage(nextLanguage, false);
            updateLangButtonUI(nextLanguage);
        });
    }

    // 初次載入只翻譯靜態結構，不觸發 renderProducts 避免報錯
    switchLanguage(currentLang, true);

    // ==========================================
    // 0. 初始化 Supabase 客戶端
    // ==========================================
    const SUPABASE_URL = 'https://gmoumuxmbbagjgwnevss.supabase.co';
    const SUPABASE_ANON_KEY = 'sb_publishable_4_-jBNZHWDD7Imp6GKkXXg_6FxxtOyP';
    const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

    const ROLE_ROUTES = {
        admin: { url: 'admin-dashboard.html', label: '管理後台' },
        groomer: { url: 'groomer-portal.html', label: '美容師後台' },
        staff: { url: 'staff-ops.html', label: '員工後台' }
    };
    let backendEntryRequestId = 0;

    async function syncBackendEntryButton(session) {
        const requestId = ++backendEntryRequestId;
        const btn = document.getElementById('enter-backend-btn');
        if (!btn) return;

        btn.hidden = true;
        btn.style.display = 'none';
        btn.href = '#';

        if (!session?.user) return;

        try {
            const { data: staff, error } = await supabase
                .from('staff_accounts')
                .select('role, is_active')
                .eq('id', session.user.id)
                .maybeSingle();

            if (requestId !== backendEntryRequestId) return;
            if (error) {
                console.error('查詢後台帳號權限失敗：', error.message);
                return;
            }

            const normalizedRole = String(staff?.role || '').trim().toLowerCase();
            const route = staff?.is_active && Object.prototype.hasOwnProperty.call(ROLE_ROUTES, normalizedRole)
                ? ROLE_ROUTES[normalizedRole]
                : null;

            if (!route) return;

            btn.href = route.url;
            btn.textContent = route.label;
            btn.hidden = false;
            btn.style.display = 'inline-flex';
        } catch (error) {
            if (requestId === backendEntryRequestId) {
                console.error('同步後台入口失敗：', error);
            }
        }
    }

    async function checkSession() {
        try {
            const { data: { session }, error } = await supabase.auth.getSession();
            if (error) {
                console.error('讀取登入狀態失敗：', error);
                return;
            }

            await syncBackendEntryButton(session);
            if (session) {
                currentUser = session.user;
                await fetchAndRenderMemberData(currentUser.id, currentUser.email, { redirectIfIncomplete: true });
            }
        } catch (error) {
            console.error('檢查登入狀態時發生錯誤：', error);
        }
    }

    supabase.auth.onAuthStateChange((_event, session) => {
        window.setTimeout(() => {
            syncBackendEntryButton(session);
        }, 0);
    });

    checkSession();

    // ==========================================
    // 1. 全域視圖路由切換 (SPA Routing) 加上權限攔截
    // ==========================================
    const viewButtons = document.querySelectorAll('[data-view-target]');
    viewButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const targetId = btn.getAttribute('data-view-target');
            if (!targetId) return;

            // 切換視圖前，確保關閉開啟中的詳情彈窗並恢復頁面滾動
            if (typeof window.closeOrderDetails === 'function') {
                window.closeOrderDetails(true);
            }
            unlockPageScroll();

            if (targetId === 'grooming-view') {
                if (!currentUser) {
                    e.stopPropagation();

                    const promptModal = document.getElementById('auth-prompt-modal');
                    const promptContent = document.getElementById('auth-prompt-content');
                    if (promptModal && promptContent) {
                        promptModal.classList.remove('hidden');
                        void promptModal.offsetWidth;
                        promptModal.classList.remove('opacity-0');
                        promptContent.classList.remove('scale-95', 'opacity-0');
                        promptContent.classList.add('scale-100', 'opacity-100');
                        lockPageScroll('auth-prompt-modal');
                    }
                    return;
                }

                window.setGroomingStep(1);
            }

            let viewTargetId = targetId;
            if (targetId === 'member-view' && !currentUser) {
                viewTargetId = 'auth-view';
            } else if (targetId === 'member-view' && currentUser) {
                showLoader();
                setTimeout(() => hideLoader(), 600);
            }

            document.querySelectorAll('.view-section').forEach(sec => {
                sec.classList.remove('block');
                sec.classList.add('hidden');
            });

            const targetSection = document.getElementById(viewTargetId);
            if (targetSection) {
                targetSection.classList.remove('hidden');
                targetSection.classList.add('block');
            }

            const mobileMenu = document.getElementById('mobile-menu');
            if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
                mobileMenu.classList.add('hidden');
            }
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    });

    // ==========================================
    // 1.5 登入/註冊表單 UI 切換邏輯
    // ==========================================
    const toggleAuthBtn = document.querySelector('[data-action="toggle-auth-mode"]');
    if (toggleAuthBtn) {
        toggleAuthBtn.addEventListener('click', () => {
            isLoginMode = !isLoginMode;
            
            const title = document.getElementById('auth-title');
            const subtitle = document.getElementById('auth-subtitle');
            const submitBtn = document.getElementById('auth-submit-btn');
            const toggleText = document.getElementById('auth-toggle-text');
            const forgotPasswordWrap = document.getElementById('forgot-password-wrap');
            const registerFields = document.getElementById('register-fields');
            const phoneInput = document.getElementById('auth-phone');
            const petInput = document.getElementById('auth-pet-preference');

            if (isLoginMode) {
                title.textContent = 'Member Login';
                subtitle.textContent = '歡迎回到 ZERA，請登入您的專屬帳戶';
                submitBtn.textContent = 'Sign In';
                toggleText.textContent = '還沒有帳號嗎？';
                toggleAuthBtn.textContent = '立即註冊';
                forgotPasswordWrap.classList.remove('hidden');
                registerFields.classList.add('hidden');
                phoneInput.required = false;
                petInput.required = false;
            } else {
                title.textContent = 'Create Account';
                subtitle.textContent = '加入 ZERA，為您的高貴夥伴開啟極致生活';
                submitBtn.textContent = 'Register';
                toggleText.textContent = '已經擁有帳號？';
                toggleAuthBtn.textContent = '立即登入';
                forgotPasswordWrap.classList.add('hidden');
                registerFields.classList.remove('hidden');
                phoneInput.required = true;
                petInput.required = true;
            }
        });
    }

    // ==========================================
    // 密碼揭露按鈕邏輯
    // ==========================================
    const togglePwdBtn = document.getElementById('toggle-password-btn');
    const pwdInput = document.getElementById('auth-password');
    const eyeClosed = document.getElementById('eye-closed-icon');
    const eyeOpen = document.getElementById('eye-open-icon');

    if (togglePwdBtn && pwdInput) {
        togglePwdBtn.addEventListener('click', () => {
            if (pwdInput.type === 'password') {
                pwdInput.type = 'text';
                eyeClosed.classList.add('hidden');
                eyeClosed.classList.remove('block');
                eyeOpen.classList.remove('hidden');
                eyeOpen.classList.add('block');
            } else {
                pwdInput.type = 'password';
                eyeOpen.classList.add('hidden');
                eyeOpen.classList.remove('block');
                eyeClosed.classList.remove('hidden');
                eyeClosed.classList.add('block');
            }
        });
    }

    // ==========================================
    // 未登入攔截 Modal 邏輯
    // ==========================================
    const closePromptBtn = document.querySelector('[data-action="close-auth-prompt"]');
    const goToAuthBtn = document.getElementById('go-to-auth-btn');
    const authPromptModal = document.getElementById('auth-prompt-modal');
    const authPromptContent = document.getElementById('auth-prompt-content');

    function closeAuthPrompt() {
        authPromptModal.classList.add('opacity-0');
        authPromptContent.classList.remove('scale-100', 'opacity-100');
        authPromptContent.classList.add('scale-95', 'opacity-0');
        setTimeout(() => {
            authPromptModal.classList.add('hidden');
            unlockPageScroll('auth-prompt-modal');
        }, 300);
    }

    if (closePromptBtn) closePromptBtn.addEventListener('click', closeAuthPrompt);
    if (authPromptModal) {
        authPromptModal.addEventListener('click', (e) => {
            if (e.target === authPromptModal) closeAuthPrompt();
        });
    }

    if (goToAuthBtn) {
        goToAuthBtn.addEventListener('click', () => {
            closeAuthPrompt();
            
            // 隱藏所有視圖
            document.querySelectorAll('.view-section').forEach(section => {
                section.classList.remove('block');
                section.classList.add('hidden');
            });

            // 強制顯示登入視圖
            const authView = document.getElementById('auth-view');
            if (authView) {
                authView.classList.remove('hidden');
                authView.classList.add('block');
            }

            // 確保收合手機選單並滾動至頂部
            const mobileMenu = document.getElementById('mobile-menu');
            if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
                mobileMenu.classList.add('hidden');
            }
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }

    // ==========================================
    // 1.6 串接 Supabase Auth API
    // ==========================================
    const authForm = document.getElementById('auth-form');
    if (authForm) {
        authForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = document.getElementById('auth-submit-btn');
            const email = document.getElementById('auth-email').value;
            const password = document.getElementById('auth-password').value;

            submitBtn.disabled = true;
            const originalText = submitBtn.textContent;
            submitBtn.textContent = '處理中 Processing...';
            submitBtn.classList.add('opacity-70', 'cursor-not-allowed');

            try {
                if (isLoginMode) {
                    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
                    if (error) throw error;

                    currentUser = data.user;
                    sessionStorage.removeItem(`zera_profile_guided_${currentUser.id}`);
                    await syncBackendEntryButton(data.session);
                    document.querySelector('[data-view-target="member-view"]')?.click();
                    await fetchAndRenderMemberData(currentUser.id, currentUser.email, { redirectIfIncomplete: true });
                    alert('登入成功！歡迎回到 ZERA。');
                } else {
                    const phone = document.getElementById('auth-phone').value;
                    const petPref = document.getElementById('auth-pet-preference').value;
                    if (!phone || !petPref) {
                        throw new Error('請填寫手機號碼與寵物夥伴類型');
                    }

                    const { data: authData, error: authError } = await supabase.auth.signUp({
                        email,
                        password,
                        options: {
                            data: {
                                phone_number: phone,
                                pet_preference: petPref
                            }
                        }
                    });
                    if (authError) throw authError;

                    currentUser = authData.user;
                    if (currentUser) {
                        sessionStorage.removeItem(`zera_profile_guided_${currentUser.id}`);
                        document.querySelector('[data-view-target="member-view"]')?.click();
                        await fetchAndRenderMemberData(currentUser.id, currentUser.email, { redirectIfIncomplete: true });
                    } else {
                        document.querySelector('[data-view-target="member-view"]')?.click();
                    }
                    alert('註冊成功！已為您開啟專屬會員權益。');
                }

                authForm.reset();
            } catch (error) {
                let errorMsg = error.message;
                if (errorMsg.includes('Invalid login credentials')) errorMsg = '帳號或密碼錯誤。';
                if (errorMsg.includes('User already registered')) errorMsg = '此 Email 已經註冊過了。';
                if (errorMsg.includes('duplicate key value violates unique constraint "members_phone_number_key"')) {
                    errorMsg = '此手機號碼已被使用。';
                }
                alert(`發生錯誤：${errorMsg}`);
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = originalText;
                submitBtn.classList.remove('opacity-70', 'cursor-not-allowed');
            }
        });
    }

    // ==========================================
    // 輔助函數：計算 4 階段非線性進度條百分比
    // ==========================================
    function calculateProgressWidth(spent) {
        if (spent <= 0) return 0;
        if (spent >= 10000) return 100;

        if (spent <= 500) {
            return (spent / 500) * 25;
        } else if (spent <= 1000) {
            return 25 + ((spent - 500) / 500) * 25;
        } else if (spent <= 3000) {
            return 50 + ((spent - 1000) / 2000) * 25;
        }
        return 75 + ((spent - 3000) / 7000) * 25;
    }

    // ==========================================
    // 輔助函數：切換進度條的高亮與灰底白字狀態
    // ==========================================
    function applyProgressStyle(type, isActive) {
        const wrap = document.getElementById(`${type}-progress-wrap`);
        if (!wrap) return;

        const bar = document.getElementById(`${type}-progress-bar`);
        const title = wrap.querySelector(`.${type}-text-title`);
        const value = wrap.querySelector(`.${type}-text-value`);
        const nodes = wrap.querySelector(`.${type}-text-nodes`);
        const badge = document.getElementById(`${type}-tier-badge`);
        const track = wrap.querySelector('.progress-track');
        if (bar) bar.style.width = '0%';

        if (isActive) {
            wrap.className = 'transition-all duration-300 p-4 bg-zera-charcoal rounded-xl shadow-md border border-zera-tan/20 mt-2';
            if (title) title.className = `text-[10px] tracking-widest font-bold ${type}-text-title text-[#C6A87C] uppercase`;
            if (value) value.className = `text-[10px] font-serif ${type}-text-value text-zera-cream`;
            if (nodes) nodes.className = `flex justify-between text-[8.5px] mt-1.5 font-serif tracking-wider ${type}-text-nodes text-zera-cream/60`;
            if (bar) bar.className = 'absolute top-0 left-0 h-full rounded-full transition-all duration-1000 bg-[#C6A87C] shadow-[0_0_8px_rgba(198,168,124,0.4)] w-0';
            if (track) track.className = 'progress-track relative w-full h-1.5 bg-white/10 rounded-full overflow-hidden';
            if (badge) badge.className = 'bg-black text-[#C6A87C] border border-[#C6A87C]/30 text-[9px] px-2 py-0.5 rounded-full tracking-widest font-serif transition-colors whitespace-nowrap';
        } else {
            wrap.className = 'transition-all duration-300 p-4 bg-neutral-400 rounded-xl opacity-80 mt-2';
            if (title) title.className = `text-[10px] tracking-widest font-bold ${type}-text-title text-white uppercase`;
            if (value) value.className = `text-[10px] font-serif ${type}-text-value text-white`;
            if (nodes) nodes.className = `flex justify-between text-[8.5px] mt-1.5 font-serif tracking-wider ${type}-text-nodes text-white/80`;
            if (bar) bar.className = 'absolute top-0 left-0 h-full rounded-full transition-all duration-1000 bg-white/90 shadow-sm w-0';
            if (track) track.className = 'progress-track relative w-full h-1.5 bg-black/10 rounded-full overflow-hidden';
            if (badge) badge.className = 'bg-black/20 text-white text-[9px] px-2 py-0.5 rounded-full tracking-widest font-serif transition-colors whitespace-nowrap';
        }
    }

    function getTierTitle(type, spent) {
        const titles = type === 'dog'
            ? ['狗奴才', '吉娃娃', '哈士奇', '狼王']
            : ['貓奴才', '咪咪', '虎', '獅王'];
        const tierIndex = spent >= 3000 ? 3 : spent >= 1000 ? 2 : spent >= 500 ? 1 : 0;
        return titles[tierIndex];
    }

    // ==========================================
    // 獲取並渲染會員中心資料
    // ==========================================
    async function fetchAndRenderMemberData(userId, email, options = {}) {
        try {
            const { data, error } = await supabase
                .from('members')
                .select('full_name, phone_number, address, pets_info, profile_completed, tier, pet_preference, total_spent, reward_points')
                .eq('id', userId)
                .maybeSingle();

            if (error) throw error;

            currentMemberProfile = data || {};

            const displayName = (data?.full_name && data.full_name.trim())
                ? data.full_name.trim()
                : (email ? email.split('@')[0] : '貴賓');
            const memberNameDisplay = document.getElementById('member-name-display');
            if (memberNameDisplay) memberNameDisplay.textContent = displayName;

            populateProfileForm(data);

            const isProfileIncomplete = !data || !data.full_name?.trim() || !data.address?.trim();
            const onboardingBanner = document.getElementById('profile-onboarding-banner');
            if (onboardingBanner) {
                onboardingBanner.classList.toggle('hidden', !isProfileIncomplete);
            }

            if (isProfileIncomplete && options.redirectIfIncomplete) {
                const guideKey = `zera_profile_guided_${userId}`;
                if (!sessionStorage.getItem(guideKey)) {
                    sessionStorage.setItem(guideKey, '1');
                    redirectToProfileSettings();
                }
            }

            if (data) {
                const totalSpent = Number(data.total_spent) || 0;
                const rewardPoints = Number(data.reward_points) || 0;
                const totalSpentDisplay = document.getElementById('member-total-spent');
                const rewardPointsDisplay = document.getElementById('member-reward-points');
                if (totalSpentDisplay) totalSpentDisplay.textContent = `NT$ ${totalSpent.toLocaleString()}`;
                if (rewardPointsDisplay) rewardPointsDisplay.innerHTML = `${rewardPoints.toLocaleString()} <span class="text-xs sm:text-sm">pts</span>`;
                // 2. 嘗試獲取訂單來計算 D/C/E 並動態渲染歷史訂單
                // ★ 注意：這裡改成 select('*') 以獲取完整訂單欄位，並照建立時間倒序
                const { data: ordersData, error: ordersError } = await supabase
                    .from('orders')
                    .select('*')
                    .eq('member_id', userId)
                    .order('created_at', { ascending: false });

                if (ordersError) console.warn('讀取訂單發生權限錯誤:', ordersError.message);

                currentOrdersData = ordersData || [];

                const progressTotals = { dog: 0, cat: 0 };
                const pendingTotals = { dog: 0, cat: 0 };
                const EXCLUDED_PROGRESS_STATUSES = ['未結帳', '已取消'];
                const addFactionAmount = (item, lineTotal, totals) => {
                    if (item.target_faction === 'DOG') {
                        totals.dog += lineTotal;
                    } else if (item.target_faction === 'CAT') {
                        totals.cat += lineTotal;
                    } else {
                        const prefix = (item.product_id || item.sku || '').charAt(0).toUpperCase();
                        if (prefix === 'D') totals.dog += lineTotal;
                        else if (prefix === 'C') totals.cat += lineTotal;
                        else if (prefix === 'E') {
                            totals.dog += lineTotal / 2;
                            totals.cat += lineTotal / 2;
                        }
                    }
                };

                const ordersContainer = document.getElementById('member-orders-container');
                if (ordersContainer) {
                    if (!ordersData || ordersData.length === 0) {
                        ordersContainer.innerHTML = '<p class="text-center py-8 text-zera-black/50 text-sm italic">目前尚無歷史訂單。</p>';
                    } else {
                        let html = '';
                        ordersData.forEach(order => {
                            const items = typeof order.items === 'string' ? JSON.parse(order.items) : (order.items || []);
                            const orderStatus = String(order.status || '').trim();
                            const isCountableForProgress = !EXCLUDED_PROGRESS_STATUSES.includes(orderStatus);

                            items.forEach(item => {
                                const lineTotal = (Number(item.price) || 0) * (Number(item.quantity) || 0);
                                const totals = orderStatus === '未結帳' ? pendingTotals : progressTotals;
                                if (isCountableForProgress || orderStatus === '未結帳') {
                                    addFactionAmount(item, lineTotal, totals);
                                }
                            });

                            // 渲染歷史訂單列表
                            const itemNames = items.map(i => i.name).join('、');
                            const itemCount = items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
                            const safeOrderId = escapeHtmlSafe(order.order_id);
                            const safeStatus = escapeHtmlSafe(order.status);
                            const itemsAmount = Number(order.items_amount) || 0;

                            const isUnpaid = order.status === '未結帳';
                            const statusClass = isUnpaid ? 'bg-red-800 text-white' : (order.status === '已完成' ? 'bg-zera-cream text-zera-black/50' : 'bg-zera-tan text-zera-cream');

                            const dateObj = new Date(order.created_at);
                            const dateStr = isNaN(dateObj) ? '' : `${dateObj.getFullYear()}.${String(dateObj.getMonth()+1).padStart(2,'0')}.${String(dateObj.getDate()).padStart(2,'0')} ${String(dateObj.getHours()).padStart(2,'0')}:${String(dateObj.getMinutes()).padStart(2,'0')}`;

                            html += `
                                <div class="bg-white rounded-2xl border ${isUnpaid ? 'border-red-800/40 shadow-md' : 'border-zera-tan/10'} p-5 sm:p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 hover:shadow-md transition-all duration-300">
                                    <div class="flex-1 min-w-0 w-full">
                                        <div class="flex items-center gap-3 mb-2 flex-wrap">
                                            <span class="font-serif text-sm font-bold tracking-wider ${isUnpaid ? 'text-red-800' : 'text-zera-black'}">#${safeOrderId}</span>
                                            <span class="text-[10px] px-2 py-0.5 rounded-sm tracking-widest ${statusClass}">${safeStatus}</span>
                                            ${isUnpaid ? '<span class="text-xs text-red-800 font-bold animate-pulse inline-block">請盡速完成結帳</span>' : ''}
                                        </div>
                                        <p class="text-xs text-zera-black/50 mb-1">${dateStr} 成立</p>
                                        <p class="text-sm text-zera-black mt-2 truncate">${escapeHtmlSafe(itemNames)} 等 ${itemCount} 件商品</p>
                                    </div>
                                    <div class="w-full md:w-auto flex flex-row md:flex-col items-center justify-between md:items-end gap-3 border-t md:border-t-0 border-zera-cream pt-4 md:pt-0 shrink-0">
                                        <span class="font-serif text-lg ${isUnpaid ? 'text-red-800' : 'text-zera-black/80'}">NT$ ${itemsAmount.toLocaleString()}</span>
                                        ${isUnpaid
                                            ? `<button type="button" data-order-action="resume-payment" data-order-id="${safeOrderId}" data-order-amount="${itemsAmount}" class="text-xs border border-red-800 bg-red-800 text-white hover:bg-white hover:text-red-800 px-6 py-2 rounded-full transition-colors font-bold tracking-widest shadow-sm">前往結帳</button>
                                               <button type="button" data-order-action="open-details" data-order-id="${safeOrderId}" class="text-[10px] text-zera-black/50 hover:text-zera-black underline tracking-widest mt-1">查看詳情</button>`
                                            : `<button type="button" data-order-action="open-details" data-order-id="${safeOrderId}" class="text-xs border border-zera-tan/40 text-zera-black/60 hover:bg-zera-tan hover:text-zera-cream px-5 py-1.5 rounded-full transition-colors tracking-widest">查看詳情</button>`
                                        }
                                    </div>
                                </div>
                            `;
                        });
                        ordersContainer.innerHTML = html;
                        ordersContainer.querySelectorAll('[data-order-action]').forEach(button => {
                            button.addEventListener('click', () => {
                                const orderId = button.dataset.orderId;
                                if (button.dataset.orderAction === 'resume-payment') {
                                    window.resumePayment(orderId, Number(button.dataset.orderAmount) || 0);
                                } else if (button.dataset.orderAction === 'open-details') {
                                    window.openOrderDetails(orderId);
                                }
                            });
                        });
                    }
                }

                const dogSpent = progressTotals.dog;
                const catSpent = progressTotals.cat;
                const dogPending = pendingTotals.dog;
                const catPending = pendingTotals.cat;
                console.log(`[會員狀態] 總額: ${totalSpent}, 狗派貢獻: ${dogSpent}, 貓派貢獻: ${catSpent}`);

                const dogProgressValue = document.getElementById('dog-progress-value');
                const catProgressValue = document.getElementById('cat-progress-value');
                const dogTierBadge = document.getElementById('dog-tier-badge');
                const catTierBadge = document.getElementById('cat-tier-badge');
                const dogProgressBar = document.getElementById('dog-progress-bar');
                const catProgressBar = document.getElementById('cat-progress-bar');
                const dogVerifiedSpend = document.getElementById('dog-verified-spend');
                const catVerifiedSpend = document.getElementById('cat-verified-spend');
                const dogPendingSpend = document.getElementById('dog-pending-spend');
                const catPendingSpend = document.getElementById('cat-pending-spend');

                if (dogTierBadge) dogTierBadge.textContent = getTierTitle('dog', dogSpent);
                if (catTierBadge) catTierBadge.textContent = getTierTitle('cat', catSpent);
                if (dogVerifiedSpend) dogVerifiedSpend.textContent = `NT$ ${Math.floor(dogSpent).toLocaleString()}`;
                if (catVerifiedSpend) catVerifiedSpend.textContent = `NT$ ${Math.floor(catSpent).toLocaleString()}`;
                if (dogPendingSpend) dogPendingSpend.textContent = `NT$ ${Math.floor(dogPending).toLocaleString()}`;
                if (catPendingSpend) catPendingSpend.textContent = `NT$ ${Math.floor(catPending).toLocaleString()}`;

                if (dogProgressValue) dogProgressValue.textContent = `${Math.floor(dogSpent).toLocaleString()} / 10,000`;
                if (catProgressValue) catProgressValue.textContent = `${Math.floor(catSpent).toLocaleString()} / 10,000`;

                const dogProgressPercent = calculateProgressWidth(dogSpent);
                const catProgressPercent = calculateProgressWidth(catSpent);

                if (data.pet_preference === '狗派') {
                    applyProgressStyle('dog', true);
                    applyProgressStyle('cat', false);
                } else if (data.pet_preference === '貓派') {
                    applyProgressStyle('dog', false);
                    applyProgressStyle('cat', true);
                } else {
                    applyProgressStyle('dog', true);
                    applyProgressStyle('cat', true);
                }

                window.setTimeout(() => {
                    if (dogProgressBar) dogProgressBar.style.width = `${dogProgressPercent}%`;
                    if (catProgressBar) catProgressBar.style.width = `${catProgressPercent}%`;
                }, 100);
            }

            // 同步載入該會員的美容預約紀錄
            await fetchAndRenderGroomingHistory(userId);
        } catch (error) {
            console.error('無法獲取會員詳細資料:', error.message);
        }
    }

    async function fetchAndRenderGroomingHistory(userId) {
        const container = document.getElementById('member-grooming-container');
        if (!container) return;

        const { data, error } = await supabase
            .from('grooming_reservations')
            .select('*')
            .eq('member_id', userId)
            .order('created_at', { ascending: false });

        if (error) {
            container.textContent = '載入美容預約紀錄失敗，請稍後再試。';
            container.className = 'space-y-4 text-center py-8 text-red-800 text-sm';
            throw error;
        }

        currentGroomingReservations = data || [];
        container.className = 'space-y-4';
        container.replaceChildren();

        if (currentGroomingReservations.length === 0) {
            const emptyMessage = document.createElement('p');
            emptyMessage.className = 'text-center py-8 text-zera-black/50 text-sm italic';
            emptyMessage.textContent = '目前尚無美容預約紀錄。';
            container.appendChild(emptyMessage);
            return;
        }

        currentGroomingReservations.forEach((reservation, index) => {
            const slots = parseGroomingValue(reservation.reserved_slots);
            const firstSlot = Array.isArray(slots) ? slots[0] : null;
            const groomerName = firstSlot?.groomer_name || reservation.groomer_name || '美容師';
            const groomerTitle = firstSlot?.groomer_title || '';
            const reservedTime = firstSlot?.time || reservation.reserved_time || '時段未提供';
            const date = formatGroomingDate(reservation.created_at);

            const card = document.createElement('div');
            card.className = 'bg-white rounded-2xl border border-zera-tan/10 p-5 sm:p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 hover:shadow-md transition-all duration-300';

            const summary = document.createElement('div');
            summary.className = 'flex-1 min-w-0';
            const title = document.createElement('p');
            title.className = 'font-serif text-sm font-bold tracking-wider text-zera-black';
            title.textContent = `${groomerName}${groomerTitle ? `｜${groomerTitle}` : ''}`;
            const metadata = document.createElement('p');
            metadata.className = 'text-xs text-zera-black/50 mt-2';
            metadata.textContent = `${date}｜${reservedTime}`;
            const status = document.createElement('p');
            status.className = 'text-xs text-zera-tan mt-2';
            status.textContent = `狀態：${reservation.status || '未提供'}`;
            summary.append(title, metadata, status);

            const detailButton = document.createElement('button');
            detailButton.type = 'button';
            detailButton.className = 'text-xs border border-zera-tan/40 text-zera-black/60 hover:bg-zera-tan hover:text-zera-cream px-5 py-1.5 rounded-full transition-colors tracking-widest';
            detailButton.textContent = '查看詳情';
            detailButton.addEventListener('click', () => window.openGroomingDetails(index));

            card.append(summary, detailButton);
            container.appendChild(card);
        });
    }

    function parseGroomingValue(value) {
        if (typeof value !== 'string') return value;
        try {
            return JSON.parse(value);
        } catch (error) {
            console.warn('美容預約紀錄包含無法解析的 JSON 欄位:', error.message);
            return value;
        }
    }

    function formatGroomingDate(value) {
        if (!value) return '日期未提供';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '日期未提供';
        return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    }

    window.openGroomingDetails = function(index) {
        const reservation = currentGroomingReservations[index];
        const detailContent = document.getElementById('member-grooming-detail-content');
        const listView = document.getElementById('member-grooming-list-view');
        const detailView = document.getElementById('member-grooming-detail-view');
        if (!reservation || !detailContent || !listView || !detailView) return;

        detailContent.replaceChildren();

        const fieldLabels = {
            age: '年齡',
            gender: '性別',
            pregnant: '懷孕狀態',
            taking_meds: '目前用藥',
            meds_reason: '用藥原因',
            has_allergy: '是否有過敏',
            allergy_source: '過敏來源',
            shampoo_allergy: '洗劑過敏',
            conditions: '健康狀況',
            can_stand: '能否久站',
            dislike_touch: '不喜歡觸摸部位',
            other_diseases: '其他疾病',
            wash_space: '清洗空間',
            bathroom_type: '浴室類型',
            drain: '排水狀況',
            shelter: '遮蔽狀況',
            safety_net: '安全網',
            wash_other_text: '清洗空間補充',
            space_checks: '空間確認項目',
            dry_area: '吹乾區域',
            socket_distance_m: '插座距離（公尺）',
            dry_checks: '吹乾區域確認項目',
            safety_checks: '安全確認項目',
            balcony_gap: '陽台間隙',
            floor_slippery: '地板是否濕滑',
            other_pets: '家中其他寵物',
            owner_watch: '飼主是否在場',
            house_type: '住家型態',
            good_soundproof: '隔音狀況',
            noise_rule: '社區噪音規範',
            noise_hours: '噪音限制時段',
            parking: '停車方式',
            valuables: '高價／易碎物品',
            cleaning_scope_acknowledged: '已確認清潔範圍',
            groomer_id: '美容師編號',
            groomer_name: '美容師姓名',
            groomer_title: '美容師職稱',
            time: '預約時段',
            price: '單隻服務費'
        };

        const appendValue = (parent, label, value) => {
            const row = document.createElement('div');
            row.className = 'grid grid-cols-1 sm:grid-cols-[minmax(8rem,1fr)_2fr] gap-1 py-2 border-b border-zera-tan/10 last:border-b-0';
            const labelElement = document.createElement('dt');
            labelElement.className = 'text-xs text-zera-black/50';
            labelElement.textContent = label;
            const valueElement = document.createElement('dd');
            valueElement.className = 'text-sm text-zera-black/80 whitespace-pre-wrap break-words';

            if (value && typeof value === 'object') {
                if (Array.isArray(value) && value.every(item => typeof item !== 'object' || item === null)) {
                    valueElement.textContent = value.length ? value.join('、') : '無';
                } else {
                    const entries = Array.isArray(value)
                        ? value.map((item, itemIndex) => [String(itemIndex + 1), item])
                        : Object.entries(value);
                    if (entries.length === 0) {
                        valueElement.textContent = '無';
                    } else {
                        const nested = document.createElement('dl');
                        nested.className = 'pl-3 border-l border-zera-tan/20';
                        entries.forEach(([key, nestedValue]) => {
                            appendValue(nested, fieldLabels[key] || key, nestedValue);
                        });
                        valueElement.appendChild(nested);
                    }
                }
            } else if (typeof value === 'boolean') {
                valueElement.textContent = value ? '是' : '否';
            } else {
                valueElement.textContent = value === null || value === undefined || value === '' ? '未提供' : String(value);
            }

            row.append(labelElement, valueElement);
            parent.appendChild(row);
        };

        const addSection = (title, values) => {
            const section = document.createElement('section');
            section.className = 'bg-white rounded-2xl border border-zera-tan/10 p-5 sm:p-6';
            const heading = document.createElement('h4');
            heading.className = 'font-bold text-sm tracking-widest text-zera-black border-b border-zera-tan/10 pb-3 mb-2';
            heading.textContent = title;
            const fields = document.createElement('dl');
            const entries = values && typeof values === 'object' && !Array.isArray(values)
                ? Object.entries(values)
                : [];
            if (entries.length) {
                entries.forEach(([key, value]) => appendValue(fields, fieldLabels[key] || key, value));
            } else {
                appendValue(fields, '紀錄', values);
            }
            section.append(heading, fields);
            detailContent.appendChild(section);
        };

        addSection('預約與聯絡資訊', {
            '預約編號': reservation.id || '未提供',
            '預約日期': formatGroomingDate(reservation.created_at),
            '聯絡人': reservation.contact_name,
            '聯絡電話': reservation.contact_phone,
            '服務地址': reservation.address,
            '寵物數量': reservation.pet_count,
            '攝影機同意': reservation.camera_consent,
            '付款末五碼': reservation.payment_last5,
            '預約狀態': reservation.status
        });

        const reservedSlots = parseGroomingValue(reservation.reserved_slots);
        const slots = Array.isArray(reservedSlots) && reservedSlots.length
            ? reservedSlots
            : reservation.groomer_id || reservation.reserved_time
                ? [{ groomer_id: reservation.groomer_id, time: reservation.reserved_time }]
                : [];
        addSection('美容師與預約時段', slots.length ? slots : '未提供');
        addSection('寵物健康狀況', parseGroomingValue(reservation.pet_health) || {});
        addSection('居家環境評估', parseGroomingValue(reservation.env_assessment) || {});
        addSection('社區規範與停車', parseGroomingValue(reservation.community_parking) || {});
        addSection('現場環境保護', parseGroomingValue(reservation.site_protection) || {});

        listView.classList.add('hidden');
        detailView.classList.remove('hidden');
    };

    window.backToGroomingList = function() {
        document.getElementById('member-grooming-detail-view')?.classList.add('hidden');
        document.getElementById('member-grooming-list-view')?.classList.remove('hidden');
    };

    // ==========================================
    // 2. 登出邏輯 (Logout)
    // ==========================================
    const logoutBtn = document.querySelector('[data-action="logout"]');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            if (!confirm('確定要登出您的帳號嗎？')) return;

            const { error } = await supabase.auth.signOut();
            if (error) {
                alert(`登出失敗：${error.message}`);
                return;
            }

            currentUser = null;
            cartState = [];
            updateCartUI();
            alert('您已成功登出。');
            document.querySelector('[data-view-target="home-view"]').click();
        });
    }

    // ==========================================
    // 3. 商品資料獲取 (模擬 Google Sheets API)
    // ==========================================
    // 渲染第三層用途分類按鈕
    function renderCategoryButtons() {
        const container = document.getElementById('category-buttons-container');
        if (!container) return;

        container.innerHTML = SUB_CODE_CATEGORIES.map(cat => {
            const isActive = state.subCode === cat.code;
            const label = currentLang === 'en-US' ? cat.en : cat.label;
            return `
                <button type="button" data-sub-code="${cat.code}"
                    class="sub-code-btn shrink-0 px-4 py-1.5 rounded-full text-xs tracking-widest transition-all ${
                        isActive
                            ? 'bg-zera-tan text-zera-cream font-bold shadow-sm'
                            : 'bg-white border border-zera-tan/25 text-zera-black/70 hover:border-zera-tan'
                    }">
                    ${label}
                </button>
            `;
        }).join('');

        container.querySelectorAll('.sub-code-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                state.subCode = btn.dataset.subCode;
                renderCategoryButtons();
                renderProducts();
            });
        });
    }

    // 綁定第一層物種、第二層體型、搜尋框、排序與清除篩選
    let filterControlsBound = false;
    function bindFilterControls() {
        if (filterControlsBound) return;
        filterControlsBound = true;

        document.querySelectorAll('.pet-type-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                state.petType = btn.dataset.petType;

                document.querySelectorAll('.pet-type-btn').forEach(button => {
                    const active = button.dataset.petType === state.petType;
                    button.className = `pet-type-btn px-5 py-2 rounded-full text-xs sm:text-sm tracking-widest transition-all ${
                        active
                            ? 'font-bold bg-zera-tan text-zera-cream shadow-sm'
                            : 'border border-zera-tan/30 text-zera-black/70 hover:border-zera-tan'
                    }`;
                });

                const sizeWrap = document.getElementById('dog-size-filter-wrap');
                if (sizeWrap) {
                    if (state.petType === 'CAT') {
                        sizeWrap.classList.add('hidden');
                        state.petSize = 'ALL';
                        syncSizeButtonsUI();
                    } else {
                        sizeWrap.classList.remove('hidden');
                    }
                }

                renderProducts();
            });
        });

        function syncSizeButtonsUI() {
            document.querySelectorAll('.pet-size-btn').forEach(button => {
                const active = button.dataset.petSize === state.petSize;
                button.className = `pet-size-btn px-3.5 py-1 rounded-full text-xs transition-colors ${
                    active
                        ? 'bg-zera-charcoal text-zera-cream font-bold'
                        : 'bg-white border border-zera-tan/25 text-zera-black/70 hover:border-zera-tan'
                }`;
            });
        }

        document.querySelectorAll('.pet-size-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                state.petSize = btn.dataset.petSize;
                syncSizeButtonsUI();
                renderProducts();
            });
        });

        const searchInput = document.getElementById('searchInput');
        if (searchInput) {
            searchInput.addEventListener('input', event => {
                state.searchQuery = event.target.value.toLowerCase().trim();
                renderProducts();
            });
        }

        const sortSelect = document.getElementById('sortSelect');
        if (sortSelect) {
            sortSelect.addEventListener('change', event => {
                state.sortOrder = event.target.value;
                renderProducts();
            });
        }

        document.getElementById('reset-filters-btn')?.addEventListener('click', () => {
            state = { petType: 'ALL', petSize: 'ALL', subCode: 'ALL', searchQuery: '', sortOrder: 'default' };
            if (searchInput) searchInput.value = '';
            if (sortSelect) sortSelect.value = 'default';

            document.querySelectorAll('.pet-type-btn').forEach(button => {
                const active = button.dataset.petType === 'ALL';
                button.className = `pet-type-btn px-5 py-2 rounded-full text-xs sm:text-sm tracking-widest transition-all ${
                    active ? 'font-bold bg-zera-tan text-zera-cream shadow-sm' : 'border border-zera-tan/30 text-zera-black/70 hover:border-zera-tan'
                }`;
            });
            document.getElementById('dog-size-filter-wrap')?.classList.remove('hidden');
            syncSizeButtonsUI();
            renderCategoryButtons();
            renderProducts();
        });
    }

    // 多維交集過濾與渲染商品卡片
    function renderProducts() {
        const grid = document.getElementById('product-grid');
        if (!grid) return;

        let items = [...allProducts];

        if (state.petType === 'DOG') {
            items = items.filter(product => product.pet_type === 'DOG' || product.pet_type === 'BOTH');
        } else if (state.petType === 'CAT') {
            items = items.filter(product => product.pet_type === 'CAT' || product.pet_type === 'BOTH');
        } else if (state.petType === 'BOTH') {
            items = items.filter(product => product.pet_type === 'BOTH');
        }

        if (state.petType !== 'CAT' && state.petSize !== 'ALL') {
            items = items.filter(product => product.pet_sizes.includes('ALL') || product.pet_sizes.includes(state.petSize));
        }

        if (state.subCode !== 'ALL') {
            items = items.filter(product => product.sub_code === state.subCode);
        }

        if (state.searchQuery) {
            items = items.filter(product =>
                product.name.toLowerCase().includes(state.searchQuery) ||
                product.desc.toLowerCase().includes(state.searchQuery) ||
                product.id.toLowerCase().includes(state.searchQuery) ||
                product.tags.some(tag => tag.toLowerCase().includes(state.searchQuery))
            );
        }

        if (state.sortOrder === 'price-desc') {
            items.sort((a, b) => b.price - a.price);
        } else if (state.sortOrder === 'price-asc') {
            items.sort((a, b) => a.price - b.price);
        }

        currentRenderedItems = items;

        const countEl = document.getElementById('product-result-count');
        if (countEl) countEl.textContent = `共 ${items.length} 件商品`;

        const isFiltered = state.petType !== 'ALL' || state.petSize !== 'ALL' || state.subCode !== 'ALL' || state.searchQuery !== '';
        document.getElementById('reset-filters-btn')?.classList.toggle('hidden', !isFiltered);

        if (items.length === 0) {
            const emptyMsg = i18nDictionary[currentLang]?.no_products_found
                || '沒有找到符合當前篩選條件的商品，請嘗試放寬條件或清除篩選。';
            grid.innerHTML = `<div class="col-span-2 md:col-span-4 lg:col-span-5 text-center py-12 text-zera-black/50 text-sm">${escapeHtmlSafe(emptyMsg)}</div>`;
            return;
        }

        const buyText = i18nDictionary[currentLang]?.btn_buy_now || '立即購買';
        const petBadgeMap = {
            DOG: { text: '犬用', cls: 'bg-amber-900/80 text-white' },
            CAT: { text: '貓用', cls: 'bg-stone-700/85 text-white' },
            BOTH: { text: '犬貓通用', cls: 'bg-zera-tan/90 text-zera-cream' }
        };

        grid.innerHTML = items.map((product, itemIndex) => {
            const badge = petBadgeMap[product.pet_type] || petBadgeMap.BOTH;
            const safeName = escapeHtmlSafe(product.name);
            const safeDesc = escapeHtmlSafe(product.desc);
            const safeId = escapeHtmlSafe(product.id);
            const sizeBadges = product.pet_type !== 'CAT' && !product.pet_sizes.includes('ALL')
                ? product.pet_sizes.map(size => `<span class="text-[10px] px-1.5 py-0.5 rounded bg-zera-cream text-zera-black/70">${escapeHtmlSafe(PET_SIZE_LABELS[size] || size)}</span>`).join('')
                : '';
            const tagBadges = product.tags.slice(0, 2).map(tag => `<span class="kamehame-ha-badge"><span class="badge-text">#${escapeHtmlSafe(tag)}</span></span>`).join('');
            const safeImages = product.images.map(imgUrl => sanitizeImageUrl(imgUrl, DEFAULT_PRODUCT_IMAGE));

            const imageSlides = safeImages.map((imgUrl, imgIndex) => `
                <img src="${escapeHtmlSafe(imgUrl)}" alt="${safeName}" width="400" height="400" loading="lazy" decoding="async" data-lightbox-item="${itemIndex}" data-lightbox-img="${imgIndex}" class="flex-none w-full h-full object-cover snap-center bg-zera-cream/50 cursor-zoom-in hover:opacity-90 transition-opacity" />
            `).join('');

            return `
            <div class="bg-white p-4 sm:p-5 rounded-3xl border border-zera-tan/10 shadow-sm text-zera-black hover:shadow-md transition-shadow flex flex-col items-center">
                <div class="r2-img-box w-full aspect-square mb-4 overflow-hidden relative group">
                    <span class="absolute top-2.5 left-2.5 z-10 text-[10px] px-2.5 py-0.5 rounded-full tracking-wider ${badge.cls}">${badge.text}</span>
                    <div class="carousel-slide-box flex overflow-x-auto snap-x snap-mandatory h-full w-full hide-scrollbar">
                        ${imageSlides}
                    </div>
                    <div class="absolute bottom-2 left-0 w-full flex justify-center gap-1.5 pointer-events-none opacity-60">
                        ${safeImages.map(() => `<div class="w-1.5 h-1.5 rounded-full bg-zera-cream shadow-sm border border-zera-black/10"></div>`).join('')}
                    </div>
                </div>

                <div class="w-full text-left">
                    <div class="product-tags-container mb-1">${sizeBadges} ${tagBadges}</div>
                    <h3 class="text-sm font-bold mb-1 line-clamp-1">${safeName}</h3>
                    <p class="text-zera-black/60 text-[11px] mb-4 line-clamp-2 leading-relaxed">${safeDesc}</p>
                </div>

                <div class="mt-auto w-full flex items-center justify-between border-t border-zera-cream pt-3.5">
                    <div class="text-zera-tan font-semibold text-sm tracking-wide">NT$ ${product.displayPrice}</div>
                    <button type="button" data-product-id="${safeId}" class="product-buy-btn bg-[#C6A87C] hover:bg-[#B59567] text-white text-[11px] px-3.5 py-1.5 rounded-full transition-colors font-medium tracking-wider shadow-sm focus:outline-none">${buyText}</button>
                </div>
            </div>`;
        }).join('');

        grid.querySelectorAll('.product-buy-btn').forEach(button => {
            button.addEventListener('click', () => window.openProductModal(button.dataset.productId));
        });

        grid.querySelectorAll('img[data-lightbox-item]').forEach(img => {
            img.addEventListener('click', () => {
                window.openLightbox(Number(img.dataset.lightboxItem), Number(img.dataset.lightboxImg));
            });
            img.addEventListener('error', () => {
                img.src = PRODUCT_FALLBACK_IMAGE_DATA_URL;
            }, { once: true });
            if (img.complete && img.naturalWidth === 0) {
                img.src = PRODUCT_FALLBACK_IMAGE_DATA_URL;
            }
        });
    }

    // ==========================================
    // 3. 商品資料獲取 (連接 Google Sheets API)
    // ==========================================
    async function fetchProductsData(isInitialLoad = false) {
        const grid = document.getElementById('product-grid');
        if (grid) {
            grid.setAttribute('aria-busy', 'true');
            grid.innerHTML = '<div class="col-span-full py-12" role="status"><div class="product-data-skeleton"></div><div class="product-data-skeleton"></div><div class="product-data-skeleton"></div></div>';
        }

        try {
            // ★ 請將下方引號內的網址替換為您在 Apps Script 複製的 Web app URL
            const GOOGLE_SHEET_API_URL = 'https://script.google.com/macros/s/AKfycbzVSFUDfgg2bLukXF-rSHlnhg_jX3UkmejTnoFM3WsV_ETot6wuEFsWcpy9oFX9ggI3RQ/exec';

            const rawRows = await fetchJsonWithTimeout(GOOGLE_SHEET_API_URL, 8000);
            if (!Array.isArray(rawRows)) throw new Error('商品資料格式錯誤：預期取得資料列陣列。');

            // 正規化解析新版 11 欄資料：
            // 0:product_ID, 1:pet_type, 2:sku_id, 3:sub_code, 4:spec, 5:pet_size, 6:name, 7:desc, 8:price, 9:images, 10:tags
            allProducts = rawRows.map(row => {
                const isArr = Array.isArray(row);
                const getVal = (idx, ...keys) => {
                    if (isArr) return row[idx];
                    for (const key of keys) {
                        if (row[key] !== undefined && row[key] !== null) return row[key];
                    }
                    return '';
                };

                const productId = String(getVal(0, 'product_ID', 'product_id') ?? '').trim();
                const rawPetType = String(getVal(1, 'pet_type') ?? '').trim().toUpperCase();
                const inferredType = productId.startsWith('D') ? 'DOG' : (productId.startsWith('C') ? 'CAT' : 'BOTH');
                const petType = ['DOG', 'CAT', 'BOTH'].includes(rawPetType) ? rawPetType : inferredType;

                const skuRaw = String(getVal(2, 'sku_id', 'SKU_ID') ?? '').trim();
                const subCode = String(getVal(3, 'sub_code') ?? '').trim().toUpperCase() || 'OUT';
                const specRaw = String(getVal(4, 'spec', 'size_color') ?? '').trim();
                const petSizeRaw = String(getVal(5, 'pet_size') ?? '').trim().toUpperCase();
                const name = String(getVal(6, 'name') ?? '').trim();
                const desc = String(getVal(7, 'desc') ?? '').trim();
                const priceRaw = String(getVal(8, 'price') ?? '').trim();
                const imagesRaw = String(getVal(9, 'images') ?? '').trim();
                const tagsRaw = String(getVal(10, 'tags') ?? '').trim();

                const skus = skuRaw ? skuRaw.split(',').map(sku => sku.trim()).filter(Boolean) : [productId];
                const specs = specRaw ? specRaw.split(',').map(spec => spec.trim()).filter(Boolean) : ['標準款'];
                const prices = priceRaw
                    ? priceRaw.split(',').map(price => Number(price.replace(/[^\d.]/g, '')) || 0)
                    : [0];
                const parsedImages = imagesRaw
                    ? imagesRaw.split(',').map(url => sanitizeImageUrl(url)).filter(Boolean)
                    : [];
                const images = parsedImages.length > 0 ? parsedImages : [DEFAULT_PRODUCT_IMAGE];
                const petSizes = petSizeRaw
                    ? petSizeRaw.split(',').map(size => size.trim()).filter(Boolean)
                    : ['ALL'];
                const tags = tagsRaw
                    ? tagsRaw.split(',').map(tag => tag.trim()).filter(Boolean)
                    : [];

                const validPrices = prices.filter(price => price > 0);
                const minPrice = validPrices.length ? Math.min(...validPrices) : (prices[0] || 0);
                const maxPrice = validPrices.length ? Math.max(...validPrices) : minPrice;
                const displayPrice = minPrice === maxPrice
                    ? minPrice.toLocaleString()
                    : `${minPrice.toLocaleString()} ~ ${maxPrice.toLocaleString()}`;

                return {
                    id: productId,
                    pet_type: petType,
                    skus,
                    sub_code: subCode,
                    specs,
                    pet_sizes: petSizes,
                    name,
                    desc,
                    prices,
                    price: minPrice,
                    displayPrice,
                    images,
                    tags
                };
            }).filter(product => product.id && product.name);

            renderCategoryButtons();
            bindFilterControls();
            renderProducts();

        } catch (error) {
            console.error('商品資料載入失敗:', error);
            if (grid) {
                const errorMessage = error instanceof Error ? error.message : String(error);
                const retryBox = document.createElement('div');
                retryBox.className = 'network-retry-box col-span-full';
                retryBox.innerHTML = '<p></p><button type="button" class="retry-action-btn">重新載入商品</button>';
                retryBox.querySelector('p').textContent = errorMessage.includes('逾時')
                    ? errorMessage
                    : '無法載入商品資料，請檢查網路後重試。';
                retryBox.querySelector('button').addEventListener('click', () => fetchProductsData());
                grid.innerHTML = '';
                grid.appendChild(retryBox);
            }
        } finally {
            if (grid) grid.setAttribute('aria-busy', 'false');
            if (isInitialLoad) hideLoader();
        }
    }

    async function fetchJsonWithTimeout(url, timeoutMs) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) throw new Error(`商品資料載入失敗：HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            if (controller.signal.aborted) {
                throw new Error('商品資料載入逾時，請檢查網路後重試。');
            }
            throw error;
        } finally {
            window.clearTimeout(timeoutId);
        }
    }

    fetchProductsData(true);

    // ==========================================
    // 4. Product Modal (規格選擇器) 邏輯
    // ==========================================
    const modalEl = document.getElementById('product-modal');
    const modalContent = document.getElementById('product-modal-content');
    const closeProductModalButton = document.querySelector('[data-action="close-product-modal"]');
    const modalVariantsContainer = document.getElementById('modal-variants-container');
    const modalQtyValue = document.getElementById('modal-qty-value');
    const modalAddToCartButton = document.getElementById('modal-add-to-cart-btn');

    function renderModalFactionSelector(product) {
        const container = document.getElementById('modal-faction-container');
        if (!container) return;

        if (product.pet_type === 'DOG') {
            selectedModalFaction = 'DOG';
            container.innerHTML = `
                <div class="flex items-center justify-between text-xs bg-zera-cream/40 px-4 py-2.5 rounded-xl">
                    <span class="text-zera-black/60 tracking-wider">會員消費累積歸屬</span>
                    <span class="font-bold text-zera-tan tracking-widest">自動累積至：狗派尊榮</span>
                </div>`;
            return;
        }

        if (product.pet_type === 'CAT') {
            selectedModalFaction = 'CAT';
            container.innerHTML = `
                <div class="flex items-center justify-between text-xs bg-zera-cream/40 px-4 py-2.5 rounded-xl">
                    <span class="text-zera-black/60 tracking-wider">會員消費累積歸屬</span>
                    <span class="font-bold text-zera-tan tracking-widest">自動累積至：貓派尊榮</span>
                </div>`;
            return;
        }

        const preference = currentMemberProfile?.pet_preference || '';
        selectedModalFaction = preference === '狗派' ? 'DOG' : (preference === '貓派' ? 'CAT' : null);

        const renderToggle = () => {
            container.innerHTML = `
                <div class="space-y-2">
                    <div class="flex justify-between items-center">
                        <span class="text-xs font-bold tracking-widest text-zera-black/70">選擇此筆消費累積派系 *</span>
                        <span class="text-[11px] text-zera-tan">犬貓通用商品</span>
                    </div>
                    <div class="grid grid-cols-2 gap-2.5">
                        <button type="button" data-faction="DOG" class="modal-faction-btn py-2.5 rounded-xl text-xs tracking-widest font-bold border transition-all ${
                            selectedModalFaction === 'DOG'
                                ? 'bg-zera-tan text-zera-cream border-zera-tan shadow-sm'
                                : 'bg-white text-zera-black/70 border-zera-tan/30 hover:border-zera-tan'
                        }">累積至狗派</button>
                        <button type="button" data-faction="CAT" class="modal-faction-btn py-2.5 rounded-xl text-xs tracking-widest font-bold border transition-all ${
                            selectedModalFaction === 'CAT'
                                ? 'bg-zera-tan text-zera-cream border-zera-tan shadow-sm'
                                : 'bg-white text-zera-black/70 border-zera-tan/30 hover:border-zera-tan'
                        }">累積至貓派</button>
                    </div>
                </div>`;

            container.querySelectorAll('.modal-faction-btn').forEach(button => {
                button.addEventListener('click', () => {
                    selectedModalFaction = button.dataset.faction;
                    renderToggle();
                });
            });
        };
        renderToggle();
    }

    window.openProductModal = function(productId) {
        // 攔截：未登入時跳出提示 Modal，終止後續開啟商品規格的動作
        if (!currentUser) {
            const promptModal = document.getElementById('auth-prompt-modal');
            const promptContent = document.getElementById('auth-prompt-content');
            promptModal.classList.remove('hidden');
            void promptModal.offsetWidth;
            promptModal.classList.remove('opacity-0');
            promptContent.classList.remove('scale-95', 'opacity-0');
            promptContent.classList.add('scale-100', 'opacity-100');
            lockPageScroll('auth-prompt-modal');
            return;
        }

        currentModalProduct = allProducts.find(product => product.id === productId);
        if (!currentModalProduct || !modalEl || !modalContent) return;

        currentModalSelections = {};
        currentModalQty = 1;
        if (modalQtyValue) modalQtyValue.textContent = currentModalQty;

        if (currentModalProduct.specs.length > 0) currentModalSelections['規格'] = currentModalProduct.specs[0];

        renderModalUI();
        renderModalFactionSelector(currentModalProduct);
        modalEl.classList.remove('hidden');
        void modalEl.offsetWidth;
        modalEl.classList.remove('opacity-0');
        modalContent.classList.remove('translate-y-full', 'md:translate-y-8', 'opacity-0');
        modalContent.classList.add('translate-y-0', 'opacity-100');
        lockPageScroll('product-modal');
    };

    window.closeProductModal = function() {
        if (!modalEl || !modalContent) return;

        modalEl.classList.add('opacity-0');
        modalContent.classList.remove('translate-y-0', 'opacity-100');
        modalContent.classList.add('translate-y-full', 'md:translate-y-8', 'opacity-0');
        window.setTimeout(() => {
            modalEl.classList.add('hidden');
            unlockPageScroll('product-modal');
        }, 300);
    };

    if (closeProductModalButton) {
        closeProductModalButton.addEventListener('click', window.closeProductModal);
    }
    if (modalEl) {
        modalEl.addEventListener('click', event => {
            if (event.target === modalEl) window.closeProductModal();
        });
    }

    function renderModalUI() {
        if (!currentModalProduct) return;

        const modalImage = document.getElementById('modal-img');
        const modalTitle = document.getElementById('modal-title');
        const modalPrice = document.getElementById('modal-price');
        if (modalImage) modalImage.src = currentModalProduct.images[0] || '';
        if (modalTitle) modalTitle.textContent = currentModalProduct.name;

        const prices = currentModalProduct.prices || [currentModalProduct.price];
        const specs = currentModalProduct.specs || [];
        let currentPrice = prices[0] ?? currentModalProduct.price;
        const selectedSpecIndex = specs.indexOf(currentModalSelections['規格']);
        if (selectedSpecIndex > -1 && prices[selectedSpecIndex] !== undefined) {
            currentPrice = prices[selectedSpecIndex];
        }

        currentModalProduct.activePrice = currentPrice;
        if (modalPrice) modalPrice.textContent = `NT$ ${currentPrice.toLocaleString()}`;
        if (!modalVariantsContainer) return;

        modalVariantsContainer.replaceChildren();
        if (specs.length === 0) return;

        const group = document.createElement('div');
        const label = document.createElement('span');
        label.className = 'text-xs font-bold tracking-widest text-zera-black/70 mb-3 block';
        label.textContent = '規格';

        const optionsContainer = document.createElement('div');
        optionsContainer.className = 'spec-selector-group';

        specs.forEach(spec => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'spec-option-btn';
            button.textContent = spec;
            const selected = currentModalSelections['規格'] === spec;
            if (selected) button.classList.add('is-active');
            button.addEventListener('click', () => {
                currentModalSelections['規格'] = spec;
                renderModalUI();
            });
            optionsContainer.append(button);
        });

        group.append(label, optionsContainer);
        modalVariantsContainer.append(group);
    }

    const modalQtyMinus = document.getElementById('modal-qty-minus');
    const modalQtyPlus = document.getElementById('modal-qty-plus');
    if (modalQtyMinus) {
        modalQtyMinus.addEventListener('click', () => {
            if (currentModalQty > 1) {
                currentModalQty--;
                if (modalQtyValue) modalQtyValue.textContent = currentModalQty;
            }
        });
    }
    if (modalQtyPlus) {
        modalQtyPlus.addEventListener('click', () => {
            currentModalQty++;
            if (modalQtyValue) modalQtyValue.textContent = currentModalQty;
        });
    }

    if (modalAddToCartButton) {
        modalAddToCartButton.addEventListener('click', () => {
            if (!currentModalProduct) return;
            if (!selectedModalFaction) {
                alert('此為犬貓通用商品，請先選擇欲累積的會員派系（狗派或貓派）。');
                return;
            }

            const button = modalAddToCartButton;
            button.disabled = true;
            button.textContent = '處理中...';

            const variantValues = Object.values(currentModalSelections);
            const selectedSpecIndex = (currentModalProduct.specs || []).indexOf(currentModalSelections['規格']);
            const selectedSku = currentModalProduct.skus[selectedSpecIndex] || currentModalProduct.skus[0] || currentModalProduct.id;

            const cartItem = {
                sku: selectedSku,
                product_id: currentModalProduct.id,
                name: currentModalProduct.name,
                variant: variantValues.join(' / ') || '無規格',
                price: currentModalProduct.activePrice,
                quantity: currentModalQty,
                img: currentModalProduct.images[0] || '',
                pet_type: currentModalProduct.pet_type,
                target_faction: selectedModalFaction
            };

            addToCart(cartItem);
            window.setTimeout(() => {
                button.disabled = false;
                button.textContent = '加入購物車 Add to Cart';
                window.closeProductModal();
            }, 500);
        });
    }
    
    // ==========================================
    // 5. 會員中心內部標籤切換 (Member Tabs)
    // ==========================================
    const tabButtons = document.querySelectorAll('[data-action="switch-member-tab"]');
    const tabContents = document.querySelectorAll('.member-tab-content');

    tabButtons.forEach(button => {
        button.addEventListener('click', () => {
            const targetId = button.getAttribute('data-target');

            // 步驟 A: 重置所有側邊欄按鈕為「未選中」樣式
            tabButtons.forEach(btn => {
                btn.classList.remove('bg-zera-cream/50', 'text-zera-tan', 'border-zera-tan', 'font-bold');
                btn.classList.add('text-zera-black/60', 'border-transparent');
            });

            // 步驟 B: 將當前點擊的按鈕設為「已選中」樣式 (左側粗框線 + 品牌色文字)
            button.classList.remove('text-zera-black/60', 'border-transparent');
            button.classList.add('bg-zera-cream/50', 'text-zera-tan', 'border-zera-tan', 'font-bold');

            // 步驟 C: 隱藏所有標籤內容區塊
            tabContents.forEach(content => {
                content.classList.remove('block');
                content.classList.add('hidden');
            });

            // 步驟 D: 顯示對應的目標內容區塊
            const targetContent = document.getElementById(targetId);
            if (targetContent) {
                targetContent.classList.remove('hidden');
                targetContent.classList.add('block');
            }
        });
    });

    // ==========================================
    // 6. 結帳視圖切換與物流設定 (Checkout & Logistics)
    // ==========================================
    const checkoutBtn = document.getElementById('checkout-btn');
    const logisticsSelect = document.getElementById('logistics-select');
    const shippingModeButtons = document.querySelectorAll('[data-shipping-mode]');
    const cvsSearchArea = document.getElementById('cvs-search-area');
    const homeDeliveryArea = document.getElementById('home-delivery-area');
    const shipAddressInput = document.getElementById('ship-address');

    function syncShippingModeButtons() {
        if (!logisticsSelect) return;
        const selectedMode = logisticsSelect.value === '7-11' || logisticsSelect.value === 'FamilyMart'
            ? 'cvs'
            : logisticsSelect.value === 'BlackCat' || logisticsSelect.value === 'HCT'
                ? 'home'
                : '';
        shippingModeButtons.forEach(button => {
            const active = button.dataset.shippingMode === selectedMode;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        });
    }
    
    // 儲存用戶最終選定的物流與門市資料
    let selectedShippingMeta = null;

    // A. 購物車點擊「前往結帳」：進行防呆並切換視圖
    if (checkoutBtn) {
        checkoutBtn.addEventListener('click', () => {
            if (!currentUser) {
                const promptModal = document.getElementById('auth-prompt-modal');
                const promptContent = document.getElementById('auth-prompt-content');
                promptModal.classList.remove('hidden');
                void promptModal.offsetWidth;
                promptModal.classList.remove('opacity-0');
                promptContent.classList.remove('scale-95', 'opacity-0');
                promptContent.classList.add('scale-100', 'opacity-100');
                lockPageScroll('auth-prompt-modal');
                return;
            }
            if (cartState.length === 0) {
                alert('您的購物車目前沒有商品，請先去逛逛吧！');
                return;
            }

            showLoader();
            setTimeout(() => {
                // 跳轉至物流填寫視圖 (checkout-view)
                document.querySelectorAll('.view-section').forEach(sec => {
                    sec.classList.remove('block');
                    sec.classList.add('hidden');
                });
                document.getElementById('checkout-view').classList.remove('hidden');
                document.getElementById('checkout-view').classList.add('block');
                window.scrollTo({ top: 0, behavior: 'smooth' });
                hideLoader();
            }, 600);
        });
    }

    // B. 物流下拉選單切換邏輯
    if (logisticsSelect) {
        logisticsSelect.addEventListener('change', (e) => {
            const method = e.target.value;
            selectedShippingMeta = null; // 重置已選資料
            document.getElementById('cvs-selected-display')?.classList.add('hidden');
            
            if (method === '7-11' || method === 'FamilyMart') {
                cvsSearchArea?.classList.remove('hidden');
                homeDeliveryArea?.classList.add('hidden');
                if (shipAddressInput) shipAddressInput.required = false;
            } else if (method === 'BlackCat' || method === 'HCT') {
                cvsSearchArea?.classList.add('hidden');
                homeDeliveryArea?.classList.remove('hidden');
                if (shipAddressInput) shipAddressInput.required = true;
            }

            syncShippingModeButtons();
            const activePanel = method === '7-11' || method === 'FamilyMart' ? cvsSearchArea : homeDeliveryArea;
            if (activePanel && !activePanel.classList.contains('hidden')) {
                window.requestAnimationFrame(() => activePanel.scrollIntoView({ behavior: 'smooth', block: 'center' }));
            }
        });
    }

    shippingModeButtons.forEach(button => {
        button.addEventListener('click', () => {
            if (!logisticsSelect) return;
            const mode = button.dataset.shippingMode;
            const isCvsSelected = logisticsSelect.value === '7-11' || logisticsSelect.value === 'FamilyMart';
            const isHomeSelected = logisticsSelect.value === 'BlackCat' || logisticsSelect.value === 'HCT';
            if (mode === 'cvs' && !isCvsSelected) logisticsSelect.value = '7-11';
            if (mode === 'home' && !isHomeSelected) logisticsSelect.value = 'BlackCat';
            logisticsSelect.dispatchEvent(new Event('change', { bubbles: true }));
        });
    });

    // C. 超商門市 JSON 搜尋邏輯
    const cvsSearchBtn = document.getElementById('cvs-search-btn');
    if (cvsSearchBtn) {
        cvsSearchBtn.addEventListener('click', async () => {
            const keyword = document.getElementById('cvs-keyword').value.trim();
            const method = logisticsSelect.value;
            if (!keyword) {
                alert('請輸入地址、路名或店名關鍵字');
                return;
            }

            cvsSearchBtn.disabled = true;
            cvsSearchBtn.textContent = '搜尋中...';
            
            try {
                // 依據選擇的超商載入對應的新版 JSON 檔案
                const jsonFile = method === '7-11' ? 's_data.json' : 'f_data.json';
                const response = await fetch(jsonFile);
                
                if (!response.ok) throw new Error(`無法讀取門市資料，請確認 ${jsonFile} 檔案是否放置於正確路徑。`);
                const storeList = await response.json();

                // 依據地址、路名或店名過濾
                const results = storeList.filter(store => 
                    (store.address && store.address.includes(keyword)) || 
                    (store.road && store.road.includes(keyword)) ||
                    (store.name && store.name.includes(keyword))
                );

                const container = document.getElementById('cvs-results-container');
                if (results.length === 0) {
                    container.innerHTML = '<p class="text-xs text-red-800 p-2">找不到符合的門市，請嘗試其他關鍵字。</p>';
                } else {
                    container.innerHTML = results.map(store => `
                        <div class="bg-white p-3 rounded-lg border border-zera-tan/20 hover:border-zera-tan cursor-pointer flex justify-between items-center transition-colors cvs-store-item" 
                             data-id="${store.id}" data-name="${store.name}" data-address="${store.address}">
                            <div>
                                <p class="text-sm font-bold text-zera-black">${store.name} <span class="text-[10px] text-zera-black/50 ml-2">ID: ${store.id}</span></p>
                                <p class="text-xs text-zera-black/60 mt-1">${store.address}</p>
                            </div>
                            <button type="button" class="text-xs bg-zera-cream text-zera-tan px-3 py-1 rounded-md shrink-0">選擇</button>
                        </div>
                    `).join('');

                    // 綁定選擇門市事件
                    document.querySelectorAll('.cvs-store-item').forEach(item => {
                        item.addEventListener('click', function() {
                            selectedShippingMeta = {
                                type: method,
                                store_id: this.dataset.id,
                                store_name: this.dataset.name,
                                store_address: this.dataset.address
                            };
                            
                            // 顯示選中的門市並清空列表
                            document.getElementById('cvs-store-name').textContent = `${this.dataset.name} (${this.dataset.id})`;
                            document.getElementById('cvs-store-address').textContent = this.dataset.address;
                            document.getElementById('cvs-selected-display').classList.remove('hidden');
                            container.innerHTML = '';
                        });
                    });
                }
            } catch (error) {
                alert(error.message);
                console.error(error);
            } finally {
                cvsSearchBtn.disabled = false;
                cvsSearchBtn.textContent = '搜尋門市';
            }
        });
    }

    // ==========================================
    // 7. 最終寫入 Supabase 訂單 (Final Submit)
    // ==========================================
    const checkoutForm = document.getElementById('checkout-form');
    if (checkoutForm) {
        checkoutForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            
            const method = logisticsSelect.value;
            const shipName = document.getElementById('ship-name').value;
            const shipPhone = document.getElementById('ship-phone').value;

            // 驗證是否已確實選擇門市或填寫地址
            if ((method === '7-11' || method === 'FamilyMart') && !selectedShippingMeta) {
                alert('請先搜尋並選擇您要取貨的超商門市。');
                return;
            }

            const submitBtn = document.getElementById('final-submit-btn');
            submitBtn.disabled = true;
            submitBtn.textContent = '訂單處理中 Processing...';
            submitBtn.classList.add('opacity-70', 'cursor-not-allowed');

            showLoader();
            try {
                const itemsAmount = parseInt(cartState.reduce((sum, item) => sum + (item.price * item.quantity), 0));
                
                const today = new Date();
                const dateStr = today.getFullYear().toString() + 
                               (today.getMonth() + 1).toString().padStart(2, '0') + 
                               today.getDate().toString().padStart(2, '0');
                const randomCode = Math.floor(1000 + Math.random() * 9000); 
                const orderId = `ZR-${dateStr}-${randomCode}`;

                const orderData = {
                    order_id: orderId,
                    member_id: currentUser.id,
                    items_amount: itemsAmount,
                    shipping_fee: 0, 
                    status: '未結帳',
                    items: cartState,
                    recipient_name: shipName,
                    recipient_phone: shipPhone,
                    shipping_method: method,
                    shipping_address: (method === 'BlackCat' || method === 'HCT') ? shipAddressInput.value : selectedShippingMeta.store_address,
                    store_id: selectedShippingMeta ? selectedShippingMeta.store_id : null,
                    store_name: selectedShippingMeta ? selectedShippingMeta.store_name : null,
                    tax_info: { type: "二聯式", status: "pending" }
                };

                const { error: orderError } = await supabase
                    .from('orders')
                    .insert([orderData]);

                if (orderError) throw orderError;

                await fetchAndRenderMemberData(currentUser.id, currentUser.email);
                currentPaymentOrder = { id: orderId, amount: itemsAmount };
                document.getElementById('payment-order-id').textContent = orderId;
                document.getElementById('payment-amount').textContent = `NT$ ${itemsAmount.toLocaleString()}`;

                cartState = [];
                updateCartUI();
                checkoutForm.reset();
                selectedShippingMeta = null;
                const cvsSelectedDisplay = document.getElementById('cvs-selected-display');
                if (cvsSelectedDisplay) cvsSelectedDisplay.classList.add('hidden');

                document.querySelectorAll('.view-section').forEach(sec => {
                    sec.classList.remove('block');
                    sec.classList.add('hidden');
                });
                
                const paymentView = document.getElementById('payment-view');
                if (paymentView) {
                    paymentView.classList.remove('hidden');
                    paymentView.classList.add('block');
                }
                window.scrollTo({ top: 0, behavior: 'smooth' });

            } catch (error) {
                console.error('訂單建立失敗:', error);
                alert(`結帳時發生錯誤：${error.message}`);
            } finally {
                hideLoader();
                submitBtn.disabled = false;
                submitBtn.textContent = '確認送出訂單 Submit Order';
                submitBtn.classList.remove('opacity-70', 'cursor-not-allowed');
            }
        });
    }

// ==========================================
    // 8. 訂單付款邏輯 (Payment Gateway)
    // ==========================================
    const processPaymentBtn = document.getElementById('process-payment-btn');
    const cancelPaymentBtn = document.getElementById('cancel-payment-btn');
    const paymentMethodSelect = document.getElementById('payment-method-select');
    const bankTransferArea = document.getElementById('bank-transfer-area');
    const copyBankAccBtn = document.getElementById('copy-bank-acc-btn');

    // A. 付款方式切換邏輯
    if (paymentMethodSelect && bankTransferArea) {
        paymentMethodSelect.addEventListener('change', (e) => {
            if (e.target.value === '網銀轉帳') {
                bankTransferArea.classList.remove('hidden');
            } else {
                bankTransferArea.classList.add('hidden');
                document.getElementById('bank-last-5').value = ''; // 切換時清空輸入框
            }
        });
    }

    // B. 一鍵複製帳號邏輯
    if (copyBankAccBtn) {
        copyBankAccBtn.addEventListener('click', () => {
            const accText = document.getElementById('bank-account-text').innerText.replace(/-/g, '');
            navigator.clipboard.writeText(accText).then(() => {
                const originalText = copyBankAccBtn.innerText;
                copyBankAccBtn.innerText = '已複製';
                copyBankAccBtn.classList.add('bg-zera-tan', 'text-white');
                setTimeout(() => {
                    copyBankAccBtn.innerText = originalText;
                    copyBankAccBtn.classList.remove('bg-zera-tan', 'text-white');
                }, 2000);
            }).catch(err => {
                alert('複製失敗，請手動選取複製');
            });
        });
    }

    // C. 確認付款與狀態寫入
    if (processPaymentBtn) {
        processPaymentBtn.addEventListener('click', async () => {
            if (!currentPaymentOrder) return;
            
            const method = paymentMethodSelect.value;
            let last5 = null;

            // 網銀轉帳防呆驗證
            if (method === '網銀轉帳') {
                last5 = document.getElementById('bank-last-5').value.trim();
                if (!/^\d{5}$/.test(last5)) {
                    alert('請輸入正確的匯款帳號末 5 碼（需為 5 位數字）');
                    return;
                }
            }

            const btn = processPaymentBtn;
            btn.disabled = true;
            btn.textContent = '金流處理中 Processing...';
            btn.classList.add('opacity-70', 'cursor-not-allowed');

            showLoader();
            try {
                // 模擬與金流閘道連線時間
                await new Promise(resolve => setTimeout(resolve, 1500));
                
                // 準備要更新的資料 (將狀態改為處理中，並寫入末5碼)
                const updatePayload = { status: '處理中' };
                if (method === '網銀轉帳') {
                    updatePayload.payment_last5 = last5;
                }
                
                const { error } = await supabase
                    .from('orders')
                    .update(updatePayload)
                    .eq('order_id', currentPaymentOrder.id);
                
                if (error) throw error;

                alert(`付款成功！使用方式：${method}\n我們將盡速為您安排出貨。`);
                
                // 刷新會員中心歷史訂單並跳轉
                await fetchAndRenderMemberData(currentUser.id, currentUser.email);
                
                document.querySelectorAll('.view-section').forEach(sec => {
                    sec.classList.remove('block');
                    sec.classList.add('hidden');
                });
                document.getElementById('member-view').classList.remove('hidden');
                document.getElementById('member-view').classList.add('block');
                const ordersTabBtn = document.querySelector('[data-target="tab-orders"]');
                if (ordersTabBtn) ordersTabBtn.click();
                
            } catch (err) {
                alert(`付款失敗: ${err.message}`);
            } finally {
                hideLoader();
                btn.disabled = false;
                btn.textContent = '確認付款 Pay Now';
                btn.classList.remove('opacity-70', 'cursor-not-allowed');
            }
        });
    }

    // D. 放棄當下結帳，保留為未結帳狀態
    if (cancelPaymentBtn) {
        cancelPaymentBtn.addEventListener('click', async () => {
            alert('訂單已為您保留，您可隨時至會員中心「歷史訂單」中完成結帳手續。');
            await fetchAndRenderMemberData(currentUser.id, currentUser.email);
            
            document.querySelectorAll('.view-section').forEach(sec => {
                sec.classList.remove('block');
                sec.classList.add('hidden');
            });
            document.getElementById('member-view').classList.remove('hidden');
            document.getElementById('member-view').classList.add('block');
            const ordersTabBtn = document.querySelector('[data-target="tab-orders"]');
            if (ordersTabBtn) ordersTabBtn.click();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }

    // 提供給歷史訂單清單按鈕呼叫的函數 (由未結帳按鈕觸發)
    window.resumePayment = function(orderId, amount) {
        currentPaymentOrder = { id: orderId, amount: amount };
        document.getElementById('payment-order-id').textContent = orderId;
        document.getElementById('payment-amount').textContent = `NT$ ${amount.toLocaleString()}`;
        document.getElementById('bank-last-5').value = ''; // 重置輸入框
        
        document.querySelectorAll('.view-section').forEach(sec => {
            sec.classList.remove('block');
            sec.classList.add('hidden');
        });
        const paymentView = document.getElementById('payment-view');
        if (paymentView) {
            paymentView.classList.remove('hidden');
            paymentView.classList.add('block');
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    // ==========================================
    // 3. 手機版選單開關控制
    // ==========================================
    const mobileMenuToggleBtn = document.querySelector('[data-action="toggle-mobile-menu"]');
    if (mobileMenuToggleBtn) {
        mobileMenuToggleBtn.addEventListener('click', () => {
            if (typeof window.closeOrderDetails === 'function') {
                window.closeOrderDetails(true);
            }
            unlockPageScroll();
            document.getElementById('mobile-menu').classList.toggle('hidden');
        });
    }

    // CSP 相容：以事件監聽取代 inline onclick
    document.querySelector('[data-action="back-grooming-list"]')?.addEventListener('click', () => window.backToGroomingList());
    document.querySelectorAll('[data-action="grooming-step"]').forEach(button => {
        button.addEventListener('click', () => window.setGroomingStep(Number(button.dataset.step)));
    });
    document.querySelector('[data-action="copy-groom-bank-account"]')?.addEventListener('click', () => {
        navigator.clipboard.writeText('1234567890123')
            .then(() => alert('複製成功'))
            .catch(() => alert('複製失敗，請手動選取複製'));
    });


    // ==========================================
    // 8. 導覽列錨點點擊自動返回首頁邏輯
    // ==========================================
    // 僅監聽長度大於 1 的錨點 (例如 #brand-story)，排除 "#"
    const navAnchorLinks = document.querySelectorAll('nav a[href^="#"]:not([href="#"]), #mobile-menu a[href^="#"]:not([href="#"])');    
    
    navAnchorLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault(); // 阻擋預設跳轉，由 JS 接管
            if (typeof window.closeOrderDetails === 'function') {
                window.closeOrderDetails(true);
            }
            unlockPageScroll();
            
            // 1. 強制顯示首頁視圖 (home-view)，隱藏其他視圖
            document.querySelectorAll('.view-section').forEach(sec => {
                sec.classList.remove('block');
                sec.classList.add('hidden');
            });
            const homeView = document.getElementById('home-view');
            if (homeView) {
                homeView.classList.remove('hidden');
                homeView.classList.add('block');
            }

            // 2. 如果是手機版，點擊後自動收合選單
            const mobileMenu = document.getElementById('mobile-menu');
            if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
                mobileMenu.classList.add('hidden');
            }

            // 3. 抓取目標區塊並平滑滾動 (給予 50ms 延遲讓視圖先渲染完成)
            const targetId = link.getAttribute('href').substring(1);
            const targetElement = document.getElementById(targetId);
            if (targetElement) {
                setTimeout(() => {
                    targetElement.scrollIntoView({ behavior: 'smooth' });
                }, 50);
            }
        });
    });

    // ==========================================
    // 9. 產品圖片放大鏡 (Lightbox) 邏輯
    // ==========================================
    let lightboxState = {
        images: [],
        currentIndex: 0
    };

    // 暴露給 HTML onClick 呼叫的函數
    window.openLightbox = function(itemIndex, imgIndex) {
        // currentRenderedItems 存放了當前畫面上的商品列表
        const product = currentRenderedItems[itemIndex];
        if (!product || !product.images) return;

        lightboxState.images = product.images;
        lightboxState.currentIndex = imgIndex;
        updateLightboxView();

        const lb = document.getElementById('lightbox');
        lb.classList.remove('hidden');
        lb.classList.add('flex');
        void lb.offsetWidth; // 觸發瀏覽器重繪
        lb.classList.remove('opacity-0');
        lockPageScroll('lightbox');
    };

    window.closeLightbox = function() {
        const lb = document.getElementById('lightbox');
        lb.classList.add('opacity-0');
        setTimeout(() => {
            lb.classList.add('hidden');
            lb.classList.remove('flex');
            unlockPageScroll('lightbox');
        }, 300);
    };

    window.changeLightboxImage = function(direction) {
        lightboxState.currentIndex += direction;
        // 循環播放邏輯
        if (lightboxState.currentIndex < 0) {
            lightboxState.currentIndex = lightboxState.images.length - 1;
        } else if (lightboxState.currentIndex >= lightboxState.images.length) {
            lightboxState.currentIndex = 0;
        }
        updateLightboxView();
    };

    function updateLightboxView() {
        const imgEl = document.getElementById('lightbox-img');
        if (imgEl) {
            imgEl.src = lightboxState.images[lightboxState.currentIndex];
        }
        
        const indicatorsContainer = document.getElementById('lightbox-indicators');
        if (indicatorsContainer) {
            indicatorsContainer.innerHTML = lightboxState.images.map((_, idx) => `
                <div class="w-2 h-2 rounded-full transition-colors duration-300 ${idx === lightboxState.currentIndex ? 'bg-zera-cream' : 'bg-zera-cream/30'}"></div>
            `).join('');
        }
    }

    // 綁定 Lightbox UI 按鈕事件
    const lbCloseBtn = document.querySelector('[data-action="close-lightbox"]');
    const lbPrevBtn = document.querySelector('[data-action="prev-lightbox-image"]');
    const lbNextBtn = document.querySelector('[data-action="next-lightbox-image"]');
    const lightboxEl = document.getElementById('lightbox');

    if (lbCloseBtn) lbCloseBtn.addEventListener('click', closeLightbox);
    if (lbPrevBtn) lbPrevBtn.addEventListener('click', () => changeLightboxImage(-1));
    if (lbNextBtn) lbNextBtn.addEventListener('click', () => changeLightboxImage(1));
    
    // 點擊圖片外部灰色遮罩時關閉
    if (lightboxEl) {
        lightboxEl.addEventListener('click', (e) => {
            if (e.target.id === 'lightbox' || e.target.id === 'lightbox-touch-area') {
                closeLightbox();
            }
        });
    }
    // ==========================================
    // 9. 訂單詳情卡片 (Order Details Modal) 邏輯
    // ==========================================
    let activeDetailOrderId = null;

    window.openOrderDetails = function(orderId) {
        const order = currentOrdersData.find(o => o.order_id === orderId);
        if (!order) return;

        activeDetailOrderId = orderId;
        
        // 填入基本資訊
        const dateObj = new Date(order.created_at);
        const dateStr = isNaN(dateObj)
            ? '-'
            : `${dateObj.getFullYear()}/${dateObj.getMonth() + 1}/${dateObj.getDate()} ${String(dateObj.getHours()).padStart(2, '0')}:${String(dateObj.getMinutes()).padStart(2, '0')}`;
        document.getElementById('modal-detail-id').textContent = `Order ID: ${order.order_id}`;
        document.getElementById('modal-detail-date').textContent = `Date: ${dateStr}`;
        
        // 判斷付款與訂單狀態
        let statusText = order.status || '';
        if (order.status === '未結帳') statusText += ' (Pending Payment)';
        if (order.status === '處理中') statusText += ' (Paid & Processing)';
        if (order.status === '已取消') statusText += ' (Cancelled)';
        const statusEl = document.getElementById('modal-detail-status');
        statusEl.textContent = 'Status: ';
        const statusSpan = document.createElement('span');
        if (order.status === '未結帳') statusSpan.className = 'text-red-600';
        statusSpan.textContent = statusText;
        statusEl.appendChild(statusSpan);

        // 渲染商品細項（允許品名自動換行，避免撐寬手機彈窗）
        const parsedItems = typeof order.items === 'string' ? JSON.parse(order.items) : (order.items || []);
        const items = Array.isArray(parsedItems) ? parsedItems : [];
        const itemsContainer = document.getElementById('modal-detail-items');
        itemsContainer.innerHTML = items.map(item => {
            const quantity = Number(item.quantity) || 0;
            const price = Number(item.price) || 0;
            return `
            <div class="flex justify-between items-start gap-3 text-[11px] font-bold text-black border-b border-[rgba(16,86,82,0.1)] pb-1.5">
                <span class="flex-1 min-w-0 break-words leading-relaxed">${escapeHtmlSafe(item.name)} <span class="text-black/50 font-normal">x${quantity}</span></span>
                <span class="shrink-0">NT$ ${(price * quantity).toLocaleString()}</span>
            </div>
        `;
        }).join('');

        // 金額總計
        const itemsAmount = Number(order.items_amount) || 0;
        const shippingFee = Number(order.shipping_fee) || 0;
        document.getElementById('modal-detail-subtotal').textContent = `NT$ ${itemsAmount.toLocaleString()}`;
        const shippingEl = document.getElementById('modal-detail-shipping');
        if (shippingEl) shippingEl.textContent = `NT$ ${shippingFee.toLocaleString()}`;
        document.getElementById('modal-detail-total').textContent = `NT$ ${(itemsAmount + shippingFee).toLocaleString()}`;

        // 隱藏/顯示取消訂單按鈕
        const cancelBtn = document.getElementById('modal-cancel-btn');
        if (cancelBtn) {
            if (order.status === '已取消' || order.status === '已完成') {
                cancelBtn.classList.add('hidden');
            } else {
                cancelBtn.classList.remove('hidden');
            }
        }

        // 開啟 Modal 動畫
        const modal = document.getElementById('order-details-modal');
        const content = document.getElementById('order-details-content');
        if (!modal || !content) return;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        void modal.offsetWidth;
        modal.classList.remove('opacity-0');
        content.classList.remove('scale-95');
        content.classList.add('scale-100');
        lockPageScroll('order-details-modal');
    };

    window.closeOrderDetails = function(immediate = false) {
        const modal = document.getElementById('order-details-modal');
        const content = document.getElementById('order-details-content');
        unlockPageScroll('order-details-modal');
        if (!modal || !content) return;

        modal.classList.add('opacity-0');
        content.classList.remove('scale-100');
        content.classList.add('scale-95');

        if (immediate) {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            return;
        }
        window.setTimeout(() => {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }, 300);
    };

    // 綁定所有關閉按鈕（含右上角 X 與底部 Close）
    document.querySelectorAll('[data-action="close-order-details"]').forEach(btn => {
        btn.addEventListener('click', () => window.closeOrderDetails());
    });

    // 綁定背景遮罩點擊關閉
    const orderModalEl = document.getElementById('order-details-modal');
    if (orderModalEl) {
        orderModalEl.addEventListener('click', event => {
            if (event.target === orderModalEl) window.closeOrderDetails();
        });
    }

    // 綁定取消訂單按鈕
    const cancelOrderBtn = document.getElementById('modal-cancel-btn');
    if (cancelOrderBtn) {
        cancelOrderBtn.addEventListener('click', async () => {
            if (!activeDetailOrderId) return;
            if (!confirm(`確定要取消訂單 #${activeDetailOrderId} 嗎？此操作無法還原。`)) return;

            cancelOrderBtn.textContent = '處理中...';
            try {
                const { error } = await supabase
                    .from('orders')
                    .update({ status: '已取消' })
                    .eq('order_id', activeDetailOrderId);
                
                if (error) throw error;
                alert('訂單已成功取消。');
                
                window.closeOrderDetails();
                // 刷新會員中心資料
                if (currentUser) {
                    await fetchAndRenderMemberData(currentUser.id, currentUser.email);
                }
            } catch (err) {
                alert(`取消失敗: ${err.message}`);
            } finally {
                cancelOrderBtn.textContent = '取消訂單 Cancel';
            }
        });
    }

    // ==========================================
    // 10. 到府寵物美容預約邏輯 (Grooming System)
    // ==========================================
    let groomingState = {
        petCount: 1,
        envData: {},
        selectedGroomer: null,
        selectedTime: null,
        amount: 0,
        groomersData: [],
        bookedSlots: [] // 存放從 Supabase 抓取的所有已被預約的時段
    };

    let groomingData = {
        name: '', phone: '', address: '', petCount: 1,
        cameraConsent: false,
        petHealth: {},
        envAssessment: {},
        communityParking: {},
        siteProtection: {},
        selectedSlots: []
    };

    const getRadioVal = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value || '';
    const setRadioVal = (name, val) => {
        if (val === undefined || val === null) return;
        const target = document.querySelector(`input[name="${name}"][value="${val}"]`);
        if (target) target.checked = true;
    };
    const getCheckVals = (name) => Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map(cb => cb.value);
    const setCheckVals = (name, arr) => {
        const list = Array.isArray(arr) ? arr : [];
        document.querySelectorAll(`input[name="${name}"]`).forEach(cb => {
            cb.checked = list.includes(cb.value);
        });
    };

    // Step 1: 一鍵帶入歷史評估資料
    const autofillBtn = document.getElementById('grooming-autofill-btn');
    if (autofillBtn) {
        autofillBtn.addEventListener('click', async () => {
            if (!currentUser) return;
            autofillBtn.textContent = '載入中...';
            try {
                const { data, error } = await supabase
                    .from('grooming_reservations')
                    .select('*')
                    .eq('member_id', currentUser.id)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (error) throw error;
                if (!data) {
                    alert('查無歷史預約資料');
                    return;
                }

                document.getElementById('grooming-name').value = data.contact_name || '';
                document.getElementById('grooming-phone').value = data.contact_phone || '';
                document.getElementById('grooming-address').value = data.address || '';
                document.getElementById('grooming-pet-count').value = data.pet_count || 1;
                setRadioVal('grooming-camera-consent', String(Boolean(data.camera_consent)));

                const ph = data.pet_health || {};
                document.getElementById('pet-age').value = ph.age || '';
                setRadioVal('pet-gender', ph.gender);
                setRadioVal('pet-pregnant', ph.pregnant || '不適用');
                document.getElementById('pet-taking-meds').checked = Boolean(ph.taking_meds);
                document.getElementById('pet-meds-reason').value = ph.meds_reason || '';
                document.getElementById('pet-has-allergy').checked = Boolean(ph.has_allergy);
                document.getElementById('pet-allergy-source').value = ph.allergy_source || '';
                document.getElementById('pet-shampoo-allergy').value = ph.shampoo_allergy || '';
                setCheckVals('pet-conditions', ph.conditions);
                setRadioVal('pet-can-stand', ph.can_stand);
                document.getElementById('pet-dislike-touch').value = ph.dislike_touch || '';
                document.getElementById('pet-other-diseases').value = ph.other_diseases || '';

                const env = data.env_assessment || {};
                if (!Array.isArray(env)) {
                    setCheckVals('env-wash-space', env.wash_space);
                    setCheckVals('env-bathroom-type', env.bathroom_type);
                    setRadioVal('env-balcony-drain', env.balcony?.drain);
                    setRadioVal('env-balcony-shelter', env.balcony?.shelter);
                    setRadioVal('env-balcony-net', env.balcony?.safety_net);
                    document.getElementById('env-wash-other-text').value = env.wash_other_text || '';
                    setCheckVals('env-space-checks', env.space_checks);
                    setCheckVals('env-dry-area', env.dry_area);
                    document.getElementById('env-socket-distance').value = env.socket_distance_m || '';
                    setCheckVals('env-dry-checks', env.dry_checks);
                    setCheckVals('env-safety-checks', env.safety_checks);
                    setRadioVal('env-balcony-gap', env.balcony_gap || '非陽台(跳過)');
                    setRadioVal('env-floor-slippery', env.floor_slippery);
                    setRadioVal('env-other-pets', env.other_pets);
                    setRadioVal('env-owner-watch', env.owner_watch);
                }

                const cp = data.community_parking || {};
                setRadioVal('comm-house-type', cp.house_type);
                document.getElementById('comm-good-soundproof').checked = Boolean(cp.good_soundproof);
                setRadioVal('comm-noise-rule', cp.noise_rule);
                document.getElementById('comm-noise-hours').value = cp.noise_hours || '';
                setCheckVals('comm-parking', cp.parking);

                const sp = data.site_protection || {};
                setRadioVal('prot-valuables', sp.valuables);
                document.getElementById('prot-cleaning-ack').checked = Boolean(sp.cleaning_scope_acknowledged);

                alert('已成功帶入上次預約與環境評估資料，請確認無誤後點選下一步。');
            } catch (e) {
                console.error(e);
                alert(`讀取歷史資料失敗: ${e.message}`);
            } finally {
                autofillBtn.textContent = '帶入上次預約資料';
            }
        });
    }

    // 控制三個步驟的切換與 UI 狀態
    window.setGroomingStep = function(step) {
        document.getElementById('grooming-step-1').classList.add('hidden');
        document.getElementById('groom-step-2').classList.add('hidden');
        document.getElementById('groom-step-3').classList.add('hidden');
        const stepElement = document.getElementById(step === 1 ? 'grooming-step-1' : `groom-step-${step}`);
        if (!stepElement) return;
        stepElement.classList.remove('hidden');
        const progressFill = document.getElementById('grooming-progress-fill');
        if (progressFill) progressFill.style.width = `${(step / 3) * 100}%`;

        // 更新進度條樣式
        for (let i = 1; i <= 3; i++) {
            const indicator = document.getElementById(`groom-step-${i}-indicator`);
            if (!indicator) continue;
            const circle = indicator.querySelector('div');
            indicator.setAttribute('aria-current', i === step ? 'step' : 'false');
            if (i === step) {
                indicator.classList.remove('opacity-40');
                circle.className = 'w-8 h-8 mx-auto bg-zera-tan text-white rounded-full flex items-center justify-center font-serif text-sm transition-colors shadow-md';
            } else if (i < step) {
                indicator.classList.remove('opacity-40');
                circle.className = 'w-8 h-8 mx-auto bg-zera-charcoal text-white rounded-full flex items-center justify-center font-serif text-sm transition-colors';
            } else {
                indicator.classList.add('opacity-40');
                circle.className = 'w-8 h-8 mx-auto bg-zera-cream text-zera-black rounded-full flex items-center justify-center font-serif text-sm transition-colors border border-zera-tan/30';
            }
        }
    };

    // Step 1 -> Step 2：驗證完整評估資料並載入美容師
    document.getElementById('grooming-to-step2-btn')?.addEventListener('click', async () => {
        const name = document.getElementById('grooming-name').value.trim();
        const phone = document.getElementById('grooming-phone').value.trim();
        const address = document.getElementById('grooming-address').value.trim();
        const petCount = parseInt(document.getElementById('grooming-pet-count').value, 10);
        const cameraVal = getRadioVal('grooming-camera-consent');

        if (!name || !phone || !address) return alert('請填寫完整的聯絡人、電話與服務地址。');
        if (!cameraVal) return alert('請勾選是否同意美容全程配戴攝影機。');
        if (cameraVal === 'false' && !confirm('未同意全程配戴攝影機可能導致美容師到場拒單，確定仍要繼續預約嗎？')) return;

        const petAge = document.getElementById('pet-age').value.trim();
        const petGender = getRadioVal('pet-gender');
        const petCanStand = getRadioVal('pet-can-stand');
        const washSpace = getCheckVals('env-wash-space');
        const dryArea = getCheckVals('env-dry-area');
        const socketDist = document.getElementById('env-socket-distance').value.trim();
        const floorSlippery = getRadioVal('env-floor-slippery');
        const otherPets = getRadioVal('env-other-pets');
        const ownerWatch = getRadioVal('env-owner-watch');
        const houseType = getRadioVal('comm-house-type');
        const noiseRule = getRadioVal('comm-noise-rule');
        const parking = getCheckVals('comm-parking');
        const valuables = getRadioVal('prot-valuables');
        const cleaningAck = document.getElementById('prot-cleaning-ack').checked;

        if (!petAge || !petGender || !petCanStand) return alert('請完整填寫【一、寶貝身體狀況】的年齡、性別與能否久站。');
        if (washSpace.length === 0 || dryArea.length === 0 || !socketDist) return alert('請完整填寫【二、環境調查】的預計清洗空間、吹乾區域與最近插座距離。');
        if (!floorSlippery || !otherPets || !ownerWatch) return alert('請完整勾選【居家安全與防逃脫評估】之必填項目。');
        if (!houseType || !noiseRule || parking.length === 0) return alert('請完整填寫【三、社區規範與交通停車】之住家型態、噪音規範與停車位。');
        if (!valuables) return alert('請勾選【四、現場環境保護】之吹整區高價/易碎物品調查。');
        if (!cleaningAck) return alert('請先勾選確認已詳閱並同意各項聲明與清潔範圍歸屬。');

        groomingData.name = name;
        groomingData.phone = phone;
        groomingData.address = address;
        groomingData.petCount = petCount;
        groomingData.cameraConsent = cameraVal === 'true';
        groomingData.petHealth = {
            age: petAge,
            gender: petGender,
            pregnant: petGender === '母' ? getRadioVal('pet-pregnant') : '不適用',
            taking_meds: document.getElementById('pet-taking-meds').checked,
            meds_reason: document.getElementById('pet-meds-reason').value.trim(),
            has_allergy: document.getElementById('pet-has-allergy').checked,
            allergy_source: document.getElementById('pet-allergy-source').value.trim(),
            shampoo_allergy: document.getElementById('pet-shampoo-allergy').value.trim(),
            conditions: getCheckVals('pet-conditions'),
            can_stand: petCanStand,
            dislike_touch: document.getElementById('pet-dislike-touch').value.trim(),
            other_diseases: document.getElementById('pet-other-diseases').value.trim()
        };
        groomingData.envAssessment = {
            wash_space: washSpace,
            bathroom_type: getCheckVals('env-bathroom-type'),
            balcony: {
                drain: getRadioVal('env-balcony-drain'),
                shelter: getRadioVal('env-balcony-shelter'),
                safety_net: getRadioVal('env-balcony-net')
            },
            wash_other_text: document.getElementById('env-wash-other-text').value.trim(),
            space_checks: getCheckVals('env-space-checks'),
            dry_area: dryArea,
            socket_distance_m: socketDist,
            dry_checks: getCheckVals('env-dry-checks'),
            safety_checks: getCheckVals('env-safety-checks'),
            balcony_gap: getRadioVal('env-balcony-gap'),
            floor_slippery: floorSlippery,
            other_pets: otherPets,
            owner_watch: ownerWatch
        };
        groomingData.communityParking = {
            house_type: houseType,
            good_soundproof: document.getElementById('comm-good-soundproof').checked,
            noise_rule: noiseRule,
            noise_hours: document.getElementById('comm-noise-hours').value.trim(),
            parking
        };
        groomingData.siteProtection = {
            valuables,
            cleaning_scope_acknowledged: cleaningAck
        };

        groomingState.petCount = petCount;
        groomingState.envData = { address, options: washSpace };
        groomingData.selectedSlots = [];
        groomingState.selectedGroomer = null;
        groomingState.selectedTime = null;
        groomingState.amount = 0;
        if (toCheckoutBtn) {
            toCheckoutBtn.disabled = true;
            toCheckoutBtn.textContent = '確認時段，前往結帳 Checkout';
        }

        if (typeof showLoader === 'function') showLoader();
        try {
            await fetchGroomersDataAndRender();
            window.setGroomingStep(2);
        } catch (error) {
            console.error(error);
            alert(`載入美容師資料失敗：${error.message}`);
        } finally {
            if (typeof hideLoader === 'function') hideLoader();
        }
    });

    // 取得資料並渲染美容師卡片
    async function fetchGroomersDataAndRender() {
        groomingState.bookedSlots = await fetchBookedGroomingSlots();

        // 目前美容師檔案由頁面內的既有資料提供。
        const groomers = [
            { id: 'GR-01', name: 'Mika 林', title: '首席星級匠人', desc: '擁有 8 年頂級寵物沙龍經驗，專精於長毛犬種修剪與貓咪零壓力誘導洗浴。', price: 2500, slots: '11/6 21:00,11/7 16:30,11/8 14:00' },
            { id: 'GR-02', name: 'Sato 佐藤', title: '日系造型總監', desc: '赴日進修獲雙料認證，擅長日系立體造型，極度注重寵物膚質調理。', price: 2800, slots: '11/6 21:00,11/7 10:00,11/9 13:00' }
        ];

        groomingState.groomersData = groomers;
        renderGroomers();
    }

    async function fetchBookedGroomingSlots() {
        const { data, error } = await supabase
            .from('grooming_reservations')
            .select('*')
            .neq('status', '已取消');
        if (error) throw error;

        return (data || []).flatMap(row => {
            let slots = row.reserved_slots;
            if (typeof slots === 'string') {
                try {
                    slots = JSON.parse(slots);
                } catch {
                    throw new Error('美容預約時段資料格式錯誤，請稍後再試。');
                }
            }
            const currentSlots = Array.isArray(slots) ? slots : [];
            const legacySlots = row.groomer_id && row.reserved_time
                ? [{ groomer_id: row.groomer_id, time: row.reserved_time }]
                : [];
            return [...currentSlots, ...legacySlots].map(slot => ({
                groomer_id: slot.groomer_id,
                reserved_time: slot.time || slot.reserved_time
            }));
        });
    }

    function renderGroomers() {
        const container = document.getElementById('groomers-container');
        if (!container) return;

        container.innerHTML = groomingState.groomersData.map((g, idx) => {
            // 處理時段字串，並比對 Supabase 判斷是否已被預約
            const slotArray = g.slots.split(',').map(s => s.trim());
            const slotBtns = slotArray.map(slot => {
                // 檢查此美容師的這個時段是否已存在於 Supabase 訂單中
                const isBooked = groomingState.bookedSlots.some(b => b.groomer_id === g.id && b.reserved_time === slot);
                
                if (isBooked) {
                    return `<button type="button" disabled class="px-2 py-1 text-[10px] rounded border border-gray-300 bg-gray-100 text-gray-400 cursor-not-allowed line-through">${escapeHtmlSafe(slot)} (已約滿)</button>`;
                } else {
                    return `<button type="button" data-gid="${escapeHtmlSafe(g.id)}" data-gname="${escapeHtmlSafe(g.name)}" data-gtitle="${escapeHtmlSafe(g.title)}" data-time="${escapeHtmlSafe(slot)}" data-price="${escapeHtmlSafe(g.price)}" class="groom-slot-btn px-2 py-1 text-[10px] rounded border border-zera-tan/40 text-zera-black/70 hover:bg-zera-tan hover:text-white transition-colors tracking-wider">${escapeHtmlSafe(slot)}</button>`;
                }
            }).join('');

            return `
                <div class="groomer-card bg-zera-cream/10 border border-zera-tan/20 rounded-2xl p-5 flex flex-col justify-between">
                    <div>
                        <div class="flex items-center justify-between mb-3">
                            <h4 class="font-bold text-zera-black text-sm">${escapeHtmlSafe(g.name)}</h4>
                            <span class="bg-zera-charcoal text-white text-[9px] px-2 py-0.5 rounded-full tracking-widest">${escapeHtmlSafe(g.title)}</span>
                        </div>
                        <p class="text-xs text-zera-black/60 leading-relaxed mb-4">${escapeHtmlSafe(g.desc)}</p>
                    </div>
                    <div class="border-t border-zera-tan/10 pt-3">
                        <p class="text-xs font-bold text-zera-tan mb-2 tracking-widest">單隻服務費: NT$ ${(Number(g.price) || 0).toLocaleString()}</p>
                        <p class="text-[10px] text-zera-black/50 mb-1">可預約時段 (實時更新)：</p>
                        <div class="groomer-slot-list">
                            ${slotBtns}
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        container.querySelectorAll('.groom-slot-btn').forEach(button => {
            button.addEventListener('click', () => {
                window.selectGroomerSlot(button.dataset.gid, button.dataset.time, Number(button.dataset.price) || 0, button);
            });
        });
    }

    // 選取美容師與時段的互動邏輯
    window.selectGroomerSlot = function(groomerId, slot, price, selectedButton) {
        document.querySelectorAll('.groom-slot-btn').forEach(btn => {
            btn.classList.remove('bg-zera-tan', 'text-white');
            btn.classList.add('text-zera-black/70');
        });

        const activeBtn = selectedButton;
        activeBtn.classList.remove('text-zera-black/70');
        activeBtn.classList.add('bg-zera-tan', 'text-white');

        const groomer = groomingState.groomersData.find(g => g.id === groomerId);
        groomingState.selectedGroomer = groomer;
        groomingState.selectedTime = slot;
        groomingState.amount = price * groomingState.petCount;
        groomingData.selectedSlots = [];
        groomingData.selectedSlots.push({
            groomer_id: groomerId,
            groomer_name: selectedButton.dataset.gname || '',
            groomer_title: selectedButton.dataset.gtitle || '',
            time: slot,
            price: price
        });

        const toCheckoutBtn = document.getElementById('groom-to-checkout-btn');
        toCheckoutBtn.disabled = false;
        toCheckoutBtn.textContent = `預約 ${groomer.name} 於 ${slot}，前往結帳`;
    };

    // Step 2 前往 Step 3 (帶入結帳摘要)
    const toCheckoutBtn = document.getElementById('groom-to-checkout-btn');
    if (toCheckoutBtn) {
        toCheckoutBtn.addEventListener('click', () => {
            document.getElementById('summary-groomer').textContent = groomingState.selectedGroomer.name;
            document.getElementById('summary-time').textContent = groomingState.selectedTime;
            document.getElementById('summary-pets').textContent = `${groomingState.petCount} 隻`;
            document.getElementById('summary-amount').textContent = `NT$ ${groomingState.amount.toLocaleString()}`;
            
            window.setGroomingStep(3);
        });
    }

    // Step 3 結帳寫入 Supabase
    const groomSubmitBtn = document.getElementById('groom-submit-btn');
    if (groomSubmitBtn) {
        groomSubmitBtn.addEventListener('click', async () => {
            const last5 = document.getElementById('groom-bank-last-5').value.trim();
            if (!/^\d{5}$/.test(last5)) {
                alert('請輸入正確的匯款帳號末 5 碼（需為 5 位數字）');
                return;
            }

            groomSubmitBtn.disabled = true;
            groomSubmitBtn.textContent = '預約資料寫入中...';
            if (typeof showLoader === 'function') showLoader();

            try {
                const selectedSlot = groomingData.selectedSlots[0];
                if (!selectedSlot) {
                    alert('請先重新選擇美容師與預約時段。');
                    window.setGroomingStep(2);
                    return;
                }

                const latestBookedSlots = await fetchBookedGroomingSlots();
                const slotHasBeenTaken = latestBookedSlots.some(slot =>
                    slot.groomer_id === selectedSlot.groomer_id && slot.reserved_time === selectedSlot.time
                );
                if (slotHasBeenTaken) {
                    groomingState.bookedSlots = latestBookedSlots;
                    groomingState.selectedGroomer = null;
                    groomingState.selectedTime = null;
                    groomingState.amount = 0;
                    groomingData.selectedSlots = [];
                    renderGroomers();
                    toCheckoutBtn.disabled = true;
                    toCheckoutBtn.textContent = '確認時段，前往結帳 Checkout';
                    window.setGroomingStep(2);
                    alert('這個時段剛被其他顧客預約，請重新選擇時段。');
                    return;
                }

                const { error } = await supabase.from('grooming_reservations').insert([{
                    member_id: currentUser.id,
                    contact_name: groomingData.name,
                    contact_phone: groomingData.phone,
                    address: groomingData.address,
                    pet_count: groomingState.petCount,
                    camera_consent: groomingData.cameraConsent,
                    pet_health: groomingData.petHealth,
                    env_assessment: groomingData.envAssessment,
                    community_parking: groomingData.communityParking,
                    site_protection: groomingData.siteProtection,
                    reserved_slots: groomingData.selectedSlots,
                    payment_last5: last5,
                    status: '已付款處理中'
                }]);
                if (error) {
                    const isSlotConflict = error.code === '23505' || /duplicate|conflict/i.test(error.message || '');
                    if (isSlotConflict) {
                        groomingState.bookedSlots = await fetchBookedGroomingSlots();
                        groomingState.selectedGroomer = null;
                        groomingState.selectedTime = null;
                        groomingState.amount = 0;
                        groomingData.selectedSlots = [];
                        renderGroomers();
                        toCheckoutBtn.disabled = true;
                        toCheckoutBtn.textContent = '確認時段，前往結帳 Checkout';
                        window.setGroomingStep(2);
                        alert('這個時段剛被其他顧客預約，請重新選擇時段。');
                        return;
                    }
                    throw error;
                }

                let historyRefreshError = null;
                try {
                    await fetchAndRenderGroomingHistory(currentUser.id);
                } catch (historyError) {
                    historyRefreshError = historyError;
                    console.error('預約已成功寫入，但無法重新載入美容預約紀錄:', historyError);
                }
                window.backToGroomingList();
                document.getElementById('groom-bank-last-5').value = '';
                document.querySelector('[data-view-target="member-view"]')?.click();
                document.querySelector('[data-action="switch-member-tab"][data-target="tab-grooming"]')?.click();

                alert(historyRefreshError
                    ? `預約已成功送出，但美容預約紀錄載入失敗：${historyRefreshError.message}`
                    : `已成功為您預約 ${groomingState.selectedGroomer.name} 匠人的專屬到府服務，並確認收到您的付款資訊！\n我們將在 24 小時內與您聯繫確認細節。`);
                
                // 重置預約表單
                document.querySelectorAll('#grooming-step-1 input').forEach(input => {
                    if (input.type === 'checkbox' || input.type === 'radio') {
                        input.checked = input.defaultChecked;
                    } else {
                        input.value = '';
                    }
                });
                document.getElementById('grooming-pet-count').value = '1';
                document.getElementById('groom-bank-last-5').value = '';
                groomingData = {
                    name: '', phone: '', address: '', petCount: 1,
                    cameraConsent: false,
                    petHealth: {},
                    envAssessment: {},
                    communityParking: {},
                    siteProtection: {},
                    selectedSlots: []
                };
                groomingState = { petCount: 1, envData: {}, selectedGroomer: null, selectedTime: null, amount: 0, groomersData: [], bookedSlots: [] };
                toCheckoutBtn.disabled = true;
                toCheckoutBtn.textContent = '確認時段，前往結帳 Checkout';
                
            } catch (err) {
                alert('預約失敗：' + err.message);
            } finally {
                if (typeof hideLoader === 'function') hideLoader();
                groomSubmitBtn.disabled = false;
                groomSubmitBtn.textContent = '確認送出預約 Submit';
            }
        });
    }

    // ==========================================
    // 12. 會員中心：帳戶設定 (Profile Settings) 與新戶引導
    // ==========================================

    function redirectToProfileSettings() {
        document.querySelectorAll('.view-section').forEach(sec => {
            sec.classList.remove('block');
            sec.classList.add('hidden');
        });
        const memberView = document.getElementById('member-view');
        if (memberView) {
            memberView.classList.remove('hidden');
            memberView.classList.add('block');
        }

        const profileTabBtn = document.querySelector('[data-action="switch-member-tab"][data-target="tab-profile"]');
        if (profileTabBtn) profileTabBtn.click();

        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function createPetCardHtml(pet = {}, index = 0) {
        const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[char]);
        const typeVal = pet.type || '犬';
        const genderVal = pet.gender || '公';

        return `
            <div class="pet-profile-card p-4 sm:p-5 rounded-xl bg-zera-cream/20 border border-zera-tan/20 space-y-4 relative">
                <div class="flex justify-between items-center">
                    <span class="text-xs font-bold tracking-widest text-zera-tan pet-card-label">愛寵 #${index + 1}</span>
                    <button type="button" class="remove-pet-btn text-[11px] text-zera-black/40 hover:text-red-700 transition-colors underline">移除</button>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-sm">
                    <div>
                        <label class="block text-[11px] text-zera-black/60 mb-1">愛寵名字</label>
                        <input type="text" data-pet-field="name" value="${safe(pet.name)}" placeholder="例：Zeus" class="w-full bg-white border border-zera-tan/30 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zera-tan">
                    </div>
                    <div>
                        <label class="block text-[11px] text-zera-black/60 mb-1">種類</label>
                        <select data-pet-field="type" class="w-full bg-white border border-zera-tan/30 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zera-tan">
                            <option value="犬" ${typeVal === '犬' ? 'selected' : ''}>犬</option>
                            <option value="貓" ${typeVal === '貓' ? 'selected' : ''}>貓</option>
                            <option value="其他" ${typeVal === '其他' ? 'selected' : ''}>其他</option>
                        </select>
                    </div>
                    <div>
                        <label class="block text-[11px] text-zera-black/60 mb-1">品種</label>
                        <input type="text" data-pet-field="breed" value="${safe(pet.breed)}" placeholder="例：杜賓、邊境牧羊犬" class="w-full bg-white border border-zera-tan/30 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zera-tan">
                    </div>
                    <div>
                        <label class="block text-[11px] text-zera-black/60 mb-1">性別</label>
                        <select data-pet-field="gender" class="w-full bg-white border border-zera-tan/30 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zera-tan">
                            <option value="公" ${genderVal === '公' ? 'selected' : ''}>公</option>
                            <option value="母" ${genderVal === '母' ? 'selected' : ''}>母</option>
                        </select>
                    </div>
                    <div>
                        <label class="block text-[11px] text-zera-black/60 mb-1">年齡 / 生日</label>
                        <input type="text" data-pet-field="age" value="${safe(pet.age)}" placeholder="例：3歲 / 2023.05" class="w-full bg-white border border-zera-tan/30 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zera-tan">
                    </div>
                    <div>
                        <label class="block text-[11px] text-zera-black/60 mb-1">體重 (kg)</label>
                        <input type="text" data-pet-field="weight" value="${safe(pet.weight)}" placeholder="例：18.5" class="w-full bg-white border border-zera-tan/30 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zera-tan">
                    </div>
                    <div class="sm:col-span-3">
                        <label class="block text-[11px] text-zera-black/60 mb-1">愛寵備註（過敏源、個性、飲食習慣等）</label>
                        <input type="text" data-pet-field="notes" value="${safe(pet.notes)}" placeholder="例：對雞肉過敏、怕吹風機聲音" class="w-full bg-white border border-zera-tan/30 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zera-tan">
                    </div>
                </div>
            </div>
        `;
    }

    function refreshPetCardsUI() {
        const cards = document.querySelectorAll('#profile-pets-container .pet-profile-card');
        cards.forEach((card, index) => {
            const label = card.querySelector('.pet-card-label');
            if (label) label.textContent = `愛寵 #${index + 1}`;
            const removeBtn = card.querySelector('.remove-pet-btn');
            if (removeBtn) {
                removeBtn.classList.toggle('hidden', cards.length <= 1);
                removeBtn.onclick = () => {
                    card.remove();
                    refreshPetCardsUI();
                };
            }
        });
    }

    function populateProfileForm(memberData) {
        const nameInput = document.getElementById('profile-name');
        const phoneInput = document.getElementById('profile-phone');
        const addressInput = document.getElementById('profile-address');
        const petsContainer = document.getElementById('profile-pets-container');
        if (!nameInput || !phoneInput || !addressInput || !petsContainer) return;

        nameInput.value = memberData?.full_name || '';
        phoneInput.value = memberData?.phone_number || '';
        addressInput.value = memberData?.address || '';

        let pets = [];
        if (memberData?.pets_info) {
            try {
                pets = typeof memberData.pets_info === 'string'
                    ? JSON.parse(memberData.pets_info)
                    : memberData.pets_info;
            } catch (error) {
                console.error('無法解析會員愛寵資料:', error);
            }
        }
        if (!Array.isArray(pets) || pets.length === 0) {
            pets = [{}];
        }

        petsContainer.innerHTML = pets.map((pet, index) => createPetCardHtml(pet || {}, index)).join('');
        refreshPetCardsUI();
    }

    document.getElementById('add-pet-profile-btn')?.addEventListener('click', () => {
        const petsContainer = document.getElementById('profile-pets-container');
        if (!petsContainer) return;
        const count = petsContainer.querySelectorAll('.pet-profile-card').length;
        petsContainer.insertAdjacentHTML('beforeend', createPetCardHtml({}, count));
        refreshPetCardsUI();
    });

    const profileForm = document.getElementById('profile-form');
    if (profileForm) {
        profileForm.addEventListener('submit', async event => {
            event.preventDefault();
            if (!currentUser) {
                alert('請先登入會員帳號');
                return;
            }

            const fullName = document.getElementById('profile-name').value.trim();
            const phone = document.getElementById('profile-phone').value.trim();
            const address = document.getElementById('profile-address').value.trim();
            if (!fullName || !phone || !address) {
                alert('請完整填寫姓名、聯絡電話與常用地址。');
                return;
            }

            const petsInfo = [];
            document.querySelectorAll('#profile-pets-container .pet-profile-card').forEach(card => {
                const pet = {
                    name: card.querySelector('[data-pet-field="name"]')?.value.trim() || '',
                    type: card.querySelector('[data-pet-field="type"]')?.value || '犬',
                    breed: card.querySelector('[data-pet-field="breed"]')?.value.trim() || '',
                    gender: card.querySelector('[data-pet-field="gender"]')?.value || '公',
                    age: card.querySelector('[data-pet-field="age"]')?.value.trim() || '',
                    weight: card.querySelector('[data-pet-field="weight"]')?.value.trim() || '',
                    notes: card.querySelector('[data-pet-field="notes"]')?.value.trim() || ''
                };
                if (pet.name || pet.breed || pet.age || pet.weight || pet.notes) {
                    petsInfo.push(pet);
                }
            });

            const saveBtn = document.getElementById('save-profile-btn');
            saveBtn.disabled = true;
            saveBtn.textContent = '儲存中 Saving...';
            if (typeof showLoader === 'function') showLoader();

            try {
                const payload = {
                    id: currentUser.id,
                    full_name: fullName,
                    phone_number: phone,
                    address,
                    pets_info: petsInfo,
                    profile_completed: true
                };
                const { error } = await supabase
                    .from('members')
                    .upsert(payload, { onConflict: 'id' });

                if (error) throw error;

                currentMemberProfile = { ...(currentMemberProfile || {}), ...payload };
                const memberNameDisplay = document.getElementById('member-name-display');
                if (memberNameDisplay) memberNameDisplay.textContent = fullName;
                document.getElementById('profile-onboarding-banner')?.classList.add('hidden');

                alert('會員與愛寵資料已成功儲存！');
            } catch (error) {
                console.error('儲存帳戶設定失敗:', error);
                alert(`儲存失敗：${error.message}`);
            } finally {
                if (typeof hideLoader === 'function') hideLoader();
                saveBtn.disabled = false;
                saveBtn.textContent = '儲存設定 Save Profile';
            }
        });
    }
});

// ==========================================
    // 11. 會員中心：美容預約紀錄與完整詳情頁
    // ==========================================
    let currentGroomingRecords = [];

    // 簡易防 XSS 跳脫，避免使用者填寫特殊字元破壞排版
    function escapeHtml(str) {
        if (str === null || str === undefined || str === '') return '未填寫';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // 依 groomer_id 補齊美容師姓名與職稱 (相容舊資料)
    function resolveGroomerInfo(slot) {
        const matched = (typeof mockGroomersFromSheet !== 'undefined' ? mockGroomersFromSheet : [])
            .find(g => g.id === slot.groomer_id);
        return {
            id: slot.groomer_id || '-',
            name: slot.groomer_name || matched?.name || `美容師 (${slot.groomer_id || '未指定'})`,
            title: slot.groomer_title || matched?.title || '專業到府美容師',
            time: slot.time || '-',
            price: Number(slot.price) || Number(matched?.price) || 0
        };
    }

    // 格式化時間
    function formatDateTime(isoStr) {
        const d = new Date(isoStr);
        if (isNaN(d)) return '-';
        return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }

    // 讀取會員歷史美容預約紀錄
    async function fetchAndRenderGroomingHistory(userId) {
        const container = document.getElementById('member-grooming-container');
        if (!container || !userId) return;

        try {
            const { data, error } = await supabase
                .from('grooming_reservations')
                .select('*')
                .eq('member_id', userId)
                .order('created_at', { ascending: false });

            if (error) throw error;
            currentGroomingRecords = data || [];

            if (currentGroomingRecords.length === 0) {
                container.innerHTML = '<p class="text-center py-8 text-zera-black/50 text-sm italic">目前尚無到府美容預約紀錄。</p>';
                return;
            }

            container.innerHTML = currentGroomingRecords.map(rec => {
                const rawSlots = typeof rec.reserved_slots === 'string' ? JSON.parse(rec.reserved_slots) : (rec.reserved_slots || []);
                const resolvedSlots = Array.isArray(rawSlots) ? rawSlots.map(resolveGroomerInfo) : [];
                const totalAmount = resolvedSlots.reduce((sum, s) => sum + s.price, 0);

                const slotSummaryHtml = resolvedSlots.map(s => `
                    <span class="inline-block bg-zera-cream/60 text-zera-black text-xs px-2.5 py-1 rounded-md mr-1.5 mb-1">
                        ${escapeHtml(s.name)}｜${escapeHtml(s.time)}
                    </span>
                `).join('') || '<span class="text-xs text-zera-black/40">無時段紀錄</span>';

                const isCancelled = rec.status === '已取消';
                const statusClass = isCancelled
                    ? 'bg-gray-200 text-gray-600'
                    : (rec.status === '已完成' ? 'bg-zera-cream text-zera-black/60' : 'bg-zera-tan text-zera-cream');

                const shortId = String(rec.id || '').slice(0, 8).toUpperCase();

                return `
                    <div class="bg-white rounded-2xl border border-zera-tan/15 p-5 sm:p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 hover:shadow-md transition-all duration-300">
                        <div class="flex-1 min-w-0 w-full">
                            <div class="flex items-center gap-3 mb-2 flex-wrap">
                                <span class="font-serif text-sm font-bold tracking-wider text-zera-black">#GR-${shortId}</span>
                                <span class="text-[10px] px-2.5 py-0.5 rounded-sm tracking-widest ${statusClass}">${escapeHtml(rec.status || '處理中')}</span>
                                <span class="text-xs text-zera-black/50">服務寵物：${escapeHtmlSafe(rec.pet_count || 1)} 隻</span>
                            </div>
                            <p class="text-xs text-zera-black/50 mb-2">預約建立時間：${formatDateTime(rec.created_at)}</p>
                            <div class="mt-2">${slotSummaryHtml}</div>
                            <p class="text-xs text-zera-black/60 mt-2 truncate">服務地址：${escapeHtml(rec.address)}</p>
                        </div>
                        <div class="w-full md:w-auto flex flex-row md:flex-col items-center justify-between md:items-end gap-3 border-t md:border-t-0 border-zera-cream pt-4 md:pt-0 shrink-0">
                            <span class="font-serif text-lg text-zera-tan font-bold">NT$ ${totalAmount.toLocaleString()}</span>
                            <button type="button" data-grooming-detail-id="${escapeHtmlSafe(rec.id)}" class="grooming-detail-btn text-xs border border-zera-tan/50 text-zera-tan hover:bg-zera-tan hover:text-zera-cream px-5 py-2 rounded-full transition-colors tracking-widest font-bold">
                                查看詳情
                            </button>
                        </div>
                    </div>
                `;
            }).join('');

            container.querySelectorAll('.grooming-detail-btn').forEach(button => {
                button.addEventListener('click', () => window.openGroomingDetail(button.dataset.groomingDetailId));
            });
        } catch (err) {
            console.error('讀取美容預約紀錄失敗:', err);
            container.innerHTML = `<p class="text-center py-8 text-red-700 text-sm">載入預約紀錄失敗：${escapeHtml(err.message)}</p>`;
        }
    }

    // 點擊「查看詳情」跳轉至單筆完整資訊頁
    window.openGroomingDetail = function(reservationId) {
        const rec = currentGroomingRecords.find(r => String(r.id) === String(reservationId));
        if (!rec) return;

        const rawSlots = typeof rec.reserved_slots === 'string' ? JSON.parse(rec.reserved_slots) : (rec.reserved_slots || []);
        const resolvedSlots = Array.isArray(rawSlots) ? rawSlots.map(resolveGroomerInfo) : [];
        const totalAmount = resolvedSlots.reduce((sum, s) => sum + s.price, 0);

        const ph = typeof rec.pet_health === 'string' ? JSON.parse(rec.pet_health) : (rec.pet_health || {});
        const env = typeof rec.env_assessment === 'string' ? JSON.parse(rec.env_assessment) : (rec.env_assessment || {});
        const cp = typeof rec.community_parking === 'string' ? JSON.parse(rec.community_parking) : (rec.community_parking || {});
        const sp = typeof rec.site_protection === 'string' ? JSON.parse(rec.site_protection) : (rec.site_protection || {});

        const fmtArr = (arr) => (Array.isArray(arr) && arr.length > 0) ? arr.map(escapeHtml).join('、') : '無 / 未勾選';
        const shortId = String(rec.id || '').slice(0, 8).toUpperCase();

        // 相容舊版純陣列 env_assessment
        const envHtml = Array.isArray(env)
            ? `<p class="text-sm text-zera-black/80">${fmtArr(env)}</p>`
            : `
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                    <div class="bg-zera-cream/20 p-4 rounded-xl space-y-1.5">
                        <p class="text-xs font-bold text-zera-tan mb-2">清洗與動線空間</p>
                        <p><span class="text-zera-black/50">預計清洗空間：</span>${fmtArr(env.wash_space)}</p>
                        <p><span class="text-zera-black/50">浴室類型：</span>${fmtArr(env.bathroom_type)}</p>
                        ${env.wash_other_text ? `<p><span class="text-zera-black/50">其他清洗區域：</span>${escapeHtml(env.wash_other_text)}</p>` : ''}
                        <p><span class="text-zera-black/50">陽台條件：</span>排水(${escapeHtml(env.balcony?.drain || '不適用')}) / 遮蔽(${escapeHtml(env.balcony?.shelter || '不適用')}) / 安全網(${escapeHtml(env.balcony?.safety_net || '不適用')})</p>
                        <p><span class="text-zera-black/50">空間動線符合項目：</span>${fmtArr(env.space_checks)}</p>
                    </div>
                    <div class="bg-zera-cream/20 p-4 rounded-xl space-y-1.5">
                        <p class="text-xs font-bold text-zera-tan mb-2">吹整、電力與防逃脫安全</p>
                        <p><span class="text-zera-black/50">吹乾區域：</span>${fmtArr(env.dry_area)}</p>
                        <p><span class="text-zera-black/50">距離最近插座：</span>${escapeHtml(env.socket_distance_m)} 公尺</p>
                        <p><span class="text-zera-black/50">吹整環境確認：</span>${fmtArr(env.dry_checks)}</p>
                        <p><span class="text-zera-black/50">安全與防逃脫：</span>${fmtArr(env.safety_checks)}</p>
                        <p><span class="text-zera-black/50">陽台欄杆間隙過大：</span>${escapeHtml(env.balcony_gap)}</p>
                        <p><span class="text-zera-black/50">地板容易打滑：</span>${escapeHtml(env.floor_slippery)}</p>
                        <p><span class="text-zera-black/50">家中其他寵物：</span>${escapeHtml(env.other_pets)}</p>
                        <p><span class="text-zera-black/50">飼主在旁觀看：</span>${escapeHtml(env.owner_watch)}</p>
                    </div>
                </div>
            `;

        const detailEl = document.getElementById('member-grooming-detail-content');
        detailEl.innerHTML = `
            <!-- 區塊 0：預約摘要與受理美容師 / 時段 -->
            <div class="bg-white rounded-2xl border border-zera-tan/20 p-6 space-y-5 shadow-sm">
                <div class="flex flex-wrap justify-between items-start gap-4 border-b border-zera-tan/10 pb-4">
                    <div>
                        <div class="flex items-center gap-3">
                            <h4 class="font-serif text-lg font-bold text-zera-black">#GR-${shortId}</h4>
                            <span class="text-xs px-2.5 py-0.5 rounded bg-zera-tan text-zera-cream tracking-widest">${escapeHtml(rec.status || '處理中')}</span>
                        </div>
                        <p class="text-xs text-zera-black/50 mt-1">建立時間：${formatDateTime(rec.created_at)}</p>
                    </div>
                    <div class="text-left sm:text-right">
                        <p class="text-xs text-zera-black/50">網銀轉帳末 5 碼：${escapeHtml(rec.payment_last5)}</p>
                        <p class="font-serif text-xl font-bold text-zera-tan mt-0.5">NT$ ${totalAmount.toLocaleString()}</p>
                    </div>
                </div>

                <!-- 預約時段與受理美容師 -->
                <div>
                    <h5 class="text-xs font-bold tracking-widest text-zera-tan uppercase mb-3">受理美容師與預約服務時間</h5>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        ${resolvedSlots.map(s => `
                            <div class="flex justify-between items-center p-4 rounded-xl bg-zera-cream/30 border border-zera-tan/20">
                                <div>
                                    <p class="font-bold text-sm text-zera-black">${escapeHtml(s.name)} <span class="text-[11px] font-normal text-zera-tan ml-1">${escapeHtml(s.title)}</span></p>
                                    <p class="text-xs text-zera-black/70 mt-1">預約時段：<span class="font-bold">${escapeHtml(s.time)}</span></p>
                                    <p class="text-[11px] text-zera-black/40 mt-0.5">美容師編號：${escapeHtml(s.id)}</p>
                                </div>
                                <div class="font-serif text-sm font-bold text-zera-tan shrink-0">NT$ ${s.price.toLocaleString()}</div>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <!-- 聯絡與基本服務資訊 -->
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm pt-2 border-t border-zera-tan/10">
                    <p><span class="text-zera-black/50">聯絡人：</span>${escapeHtml(rec.contact_name)}</p>
                    <p><span class="text-zera-black/50">聯絡電話：</span>${escapeHtml(rec.contact_phone)}</p>
                    <p class="sm:col-span-2"><span class="text-zera-black/50">服務地址：</span>${escapeHtml(rec.address)}</p>
                    <p><span class="text-zera-black/50">服務寵物數量：</span>${rec.pet_count || 1} 隻</p>
                    <p><span class="text-zera-black/50">全程配戴攝影機同意：</span>
                        <span class="font-bold ${rec.camera_consent ? 'text-emerald-700' : 'text-red-600'}">${rec.camera_consent ? '是，已同意' : '否'}</span>
                    </p>
                </div>
            </div>

            <!-- 區塊 1：一、寶貝身體狀況 -->
            <div class="bg-white rounded-2xl border border-zera-tan/20 p-6 space-y-3 shadow-sm text-sm">
                <h5 class="font-serif text-base font-bold text-zera-tan border-b border-zera-tan/10 pb-2">一、寶貝身體狀況</h5>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <p><span class="text-zera-black/50">年齡：</span>${escapeHtml(ph.age)}</p>
                    <p><span class="text-zera-black/50">性別：</span>${escapeHtml(ph.gender)}</p>
                    <p><span class="text-zera-black/50">是否懷孕：</span>${escapeHtml(ph.pregnant || '不適用')}</p>
                    <p><span class="text-zera-black/50">能否久站：</span>${escapeHtml(ph.can_stand)}</p>
                    <p class="sm:col-span-2"><span class="text-zera-black/50">正在服用藥物：</span>${ph.taking_meds ? `是（原因：${escapeHtml(ph.meds_reason)}）` : '否'}</p>
                    <p class="sm:col-span-3"><span class="text-zera-black/50">過敏體質：</span>${ph.has_allergy ? `是（過敏原：${escapeHtml(ph.allergy_source)}／洗毛精過敏原：${escapeHtml(ph.shampoo_allergy)}）` : '否'}</p>
                    <p class="sm:col-span-3"><span class="text-zera-black/50">行為與健康狀況勾選：</span>${fmtArr(ph.conditions)}</p>
                    <p class="sm:col-span-3"><span class="text-zera-black/50">討厭被觸摸的部位：</span>${escapeHtml(ph.dislike_touch)}</p>
                    <p class="sm:col-span-3"><span class="text-zera-black/50">其餘疾病說明：</span>${escapeHtml(ph.other_diseases)}</p>
                </div>
            </div>

            <!-- 區塊 2：二、環境調查 -->
            <div class="bg-white rounded-2xl border border-zera-tan/20 p-6 space-y-4 shadow-sm">
                <h5 class="font-serif text-base font-bold text-zera-tan border-b border-zera-tan/10 pb-2">二、環境調查</h5>
                ${envHtml}
            </div>

            <!-- 區塊 3：三、社區規範與交通停車 -->
            <div class="bg-white rounded-2xl border border-zera-tan/20 p-6 space-y-3 shadow-sm text-sm">
                <h5 class="font-serif text-base font-bold text-zera-tan border-b border-zera-tan/10 pb-2">三、社區規範與交通停車</h5>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <p><span class="text-zera-black/50">住家型態：</span>${escapeHtml(cp.house_type)}</p>
                    <p><span class="text-zera-black/50">公寓隔音良好：</span>${cp.good_soundproof ? '是' : '否 / 未勾選'}</p>
                    <p class="sm:col-span-2"><span class="text-zera-black/50">社區午休/晚間噪音管制：</span>${escapeHtml(cp.noise_rule)}${cp.noise_rule === '是' ? `（管制時間：${escapeHtml(cp.noise_hours)}）` : ''}</p>
                    <p class="sm:col-span-2"><span class="text-zera-black/50">住家附近停車位：</span>${fmtArr(cp.parking)}</p>
                </div>
            </div>

            <!-- 區塊 4：四、現場環境保護與清潔歸屬 -->
            <div class="bg-white rounded-2xl border border-zera-tan/20 p-6 space-y-3 shadow-sm text-sm">
                <h5 class="font-serif text-base font-bold text-zera-tan border-b border-zera-tan/10 pb-2">四、現場環境保護與清潔歸屬</h5>
                <p><span class="text-zera-black/50">吹整區高價/易碎品調查：</span>${escapeHtml(sp.valuables)}</p>
                <p><span class="text-zera-black/50">事前評估與清潔歸屬聲明：</span>
                    <span class="font-bold text-emerald-700">${sp.cleaning_scope_acknowledged ? '已詳閱並同意（僅限操作區地面落毛與排水孔毛髮）' : '未確認'}</span>
                </p>
            </div>
        `;

        // 切換至詳情視圖
        document.getElementById('member-grooming-list-view')?.classList.add('hidden');
        document.getElementById('member-grooming-detail-view')?.classList.remove('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    // 返回列表視圖
    window.backToGroomingList = function() {
        document.getElementById('member-grooming-detail-view')?.classList.add('hidden');
        document.getElementById('member-grooming-list-view')?.classList.remove('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    // 每次點選 Sidebar 的「美容預約紀錄」時，確保回到列表頁並刷新最新資料
    document.querySelector('[data-action="switch-member-tab"][data-target="tab-grooming"]')?.addEventListener('click', () => {
        window.backToGroomingList();
        if (currentUser) fetchAndRenderGroomingHistory(currentUser.id);
    });