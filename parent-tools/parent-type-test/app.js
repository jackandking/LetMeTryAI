/**
 * 测测你是哪种家长类型 - 家长爱支付测试
 */

const API_BASE = 'https://letmetry.cn';
const PRODUCT_ID = 'parent-type-test';
const PRODUCT_NAME = '测测你是哪种家长类型';
const AMOUNT = 1; // 1分（用户要求降到1分，后端金额单位为分）
const PRICE_LABEL = '¥' + (AMOUNT / 100).toFixed(2); // 展示与下单金额单一数据源

// === 转化漏斗埋点（复用后端现成的 /api/track，带渠道归因）===
// 从 URL 解析 utm/source 归因：快手视频挂卡進来的链接可带 ?channel=-video&utm_source=ks
const _urlParams = new URLSearchParams(window.location.search);
const TRACK_BASE = {
    appId: 'pl.01.parent-type-test',
    channel: _urlParams.get('channel') || _urlParams.get('utm_source') || null,
    utm_source: _urlParams.get('utm_source') || null,
    utm_campaign: _urlParams.get('utm_campaign') || null,
    landing_path: window.location.pathname
};
function track(event, data) {
    try {
        fetch(API_BASE + '/api/track', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign({}, TRACK_BASE, { event: event }, data || {})),
            keepalive: true
        }).catch(function () {});
    } catch (e) {}
}

// 测试题目
const QUESTIONS = [
    {
        id: 1,
        text: '孩子考试成绩不理想，你会怎么做？',
        options: [
            { key: 'A', text: '一起分析原因，找到改进方法', type: 'guide' },
            { key: 'B', text: '告诉他已经很棒了，下次会更好', type: 'encourage' },
            { key: 'C', text: '制定详细的学习提升计划', type: 'plan' },
            { key: 'D', text: '让他自己总结，相信他能处理好', type: 'free' }
        ]
    },
    {
        id: 2,
        text: '周末你会怎么安排亲子时间？',
        options: [
            { key: 'A', text: '去博物馆、图书馆或户外探索', type: 'guide' },
            { key: 'B', text: '去游乐园、吃好吃的，尽情玩', type: 'encourage' },
            { key: 'C', text: '按计划上兴趣班和阅读时间', type: 'plan' },
            { key: 'D', text: '孩子想干嘛就干嘛，自由安排', type: 'free' }
        ]
    },
    {
        id: 3,
        text: '孩子沉迷手机游戏，你会？',
        options: [
            { key: 'A', text: '和他约定规则，一起找替代活动', type: 'guide' },
            { key: 'B', text: '买新玩具或带他出去玩转移注意力', type: 'encourage' },
            { key: 'C', text: '严格规定每天只能玩30分钟', type: 'plan' },
            { key: 'D', text: '相信他能自己控制，不过度干预', type: 'free' }
        ]
    },
    {
        id: 4,
        text: '选择兴趣班时，你会？',
        options: [
            { key: 'A', text: '观察孩子兴趣，引导他选择', type: 'guide' },
            { key: 'B', text: '多报几个，让孩子都试试', type: 'encourage' },
            { key: 'C', text: '根据长期发展系统规划', type: 'plan' },
            { key: 'D', text: '完全尊重孩子自己的决定', type: 'free' }
        ]
    },
    {
        id: 5,
        text: '孩子遇到困难哭泣时，你会？',
        options: [
            { key: 'A', text: '引导他思考解决办法', type: 'guide' },
            { key: 'B', text: '先抱抱他，给予情感支持', type: 'encourage' },
            { key: 'C', text: '直接教他具体的解决方法', type: 'plan' },
            { key: 'D', text: '让他自己冷静一下', type: 'free' }
        ]
    }
];

// 结果定义
const RESULTS = {
    guide: {
        name: '引导型家长',
        emoji: '💡',
        brief: '你像一盏明灯，善于引导孩子自己找到答案。',
        detail: '你重视孩子的思考能力培养，倾向于通过提问和讨论帮助孩子独立解决问题，而不是直接给出答案。你相信\"授人以鱼不如授人以渔\"。',
        tips: [
            '继续保持，但偶尔也可以直接给些提示，避免孩子挫败感太强',
            '多带孩子参加需要团队协作的活动，锻炼社交引导能力',
            '注意倾听孩子的情绪，引导不等于总是说道理'
        ],
        recs: [
            { name: '家长爱 亲子沟通小测试', url: '/parent-tools/' },
            { name: '家长爱 学习兴趣投票', url: '/parent-tools/' }
        ]
    },
    encourage: {
        name: '鼓励型家长',
        emoji: '💝',
        brief: '你是孩子最温暖的港湾，善于用爱和鼓励激发自信。',
        detail: '你相信好孩子是夸出来的，总是能看到孩子的闪光点。你的温暖让孩子充满安全感，敢于尝试和表达自己。',
        tips: [
            '鼓励的同时也要设立边界，避免孩子形成依赖性',
            '尝试让孩子独立完成一些小任务，培养自主性',
            '关注孩子的真实需求，不只是情绪安抚'
        ],
        recs: [
            { name: '家长爱 孩子自信心投票', url: '/parent-tools/' },
            { name: '家长爱 表扬方式投票', url: '/parent-tools/' }
        ]
    },
    plan: {
        name: '规划型家长',
        emoji: '📋',
        brief: '你是孩子人生的总设计师，善于制定计划和目标。',
        detail: '你相信凡事预则立，不预则废。你为孩子规划清晰的发展路径，注重效率和结果，希望孩子能赢在起跑线。',
        tips: [
            '给孩子留一些自由探索的空间，过度规划可能压抑创造力',
            '计划执行中多听听孩子的想法，让他有参与感',
            '适当降低完美主义标准，允许犯错和试错'
        ],
        recs: [
            { name: '家长爱 时间管理投票', url: '/parent-tools/' },
            { name: '家长爱 学习计划投票', url: '/parent-tools/' }
        ]
    },
    free: {
        name: '放手型家长',
        emoji: '🌱',
        brief: '你给予孩子最大的信任和自由，相信他有自我成长的能力。',
        detail: '你像园丁，只提供土壤和阳光，让孩子按照自己的节奏成长。你尊重孩子的独立性，相信经历是最好的老师。',
        tips: [
            '在关键节点给予适当引导，完全放手可能让孩子缺乏安全感',
            '建立基本规则和底线，自由不等于放任',
            '多关注孩子的情绪变化，及时给予支持'
        ],
        recs: [
            { name: '家长爱 独立性培养投票', url: '/parent-tools/' },
            { name: '家长爱 自由与规则投票', url: '/parent-tools/' }
        ]
    }
};

// 状态
let currentQuestion = 0;
let answers = [];
let openid = '';

// 初始化
document.addEventListener('DOMContentLoaded', () => {
    const urlParams = new URLSearchParams(window.location.search);
    openid = urlParams.get('openid') || 'unknown_' + Date.now();
    track('page_load', { openid: openid });

    // 看完激励视频免费解锁返回（rewardedWebview 带 finishedAd=true & type=<resultType>）
    // 兼容 showRewardedVideoAd 页回跳产生的畸形 query："?id=x?finishedAd=true"，用 includes 判定
    const finishedAd = location.search.indexOf('finishedAd=true') !== -1;
    const adSkipped = location.search.indexOf('finishedAd=false') !== -1;
    if (finishedAd || adSkipped) {
        const forcedType = urlParams.get('type') || (function () {
            try { return sessionStorage.getItem('parent_type_test_result'); } catch (e) { return null; }
        })();
        if (finishedAd) {
            track('ad_unlock_success', { openid: openid, resultType: forcedType || calculateResult() });
            showFullReport(null, forcedType || undefined);
        } else {
            track('ad_unlock_skip', { openid: openid, resultType: forcedType || undefined });
            showBriefResult(forcedType || undefined);
        }
        return;
    }

    // 支付成功返回（returnUrl 带 paid=1&type=<resultType>）
    // 校验后端确实已付费后再展示完整报告，防止手动拼 URL 白嫖
    if (urlParams.get('paid') === '1') {
        track('pay_success', { openid: openid });
        verifyPaidAndShowReport(urlParams.get('type'));
        return;
    }

    // 已付费兜底：支付后返回小程序的链路可能失败（跳微信支付后快手冷启动回首页），
    // 用户重新点链接进入时不带 paid=1，此时只要 openid 是真实获取的，
    // 进页就查一次付费状态，已付费直接展示完整报告，避免重做问卷、二次扣费
    if (openid && !openid.startsWith('unknown_')) {
        verifyPaidAndShowReport();
        return;
    }

    renderQuestion();
    updateProgress();
});

// 支付成功返回或进页兜底：校验已付费 → 直接展示完整报告
// resultType 优先级：returnUrl 参数 > 后端订单记录（下单时存入）> 本地 answers 计算
async function verifyPaidAndShowReport(forcedType) {
    try {
        const res = await fetch(`${API_BASE}/api/pay/has-paid?openid=${encodeURIComponent(openid)}&productId=${encodeURIComponent(PRODUCT_ID)}`);
        const data = await res.json();
        if (data.success && data.paid) {
            const quiz = document.getElementById('quiz-section');
            if (quiz) quiz.classList.add('hidden');
            showFullReport(null, forcedType || data.resultType || undefined);
            return;
        }
        console.log('[paid-return] has-paid check: not paid, fallback to quiz');
    } catch (err) {
        console.error('[paid-return] has-paid check failed, fallback to quiz', err);
    }
    // 未付费或校验失败 → 正常做题流程
    renderQuestion();
    updateProgress();
}

function updateProgress() {
    const progress = document.getElementById('progress');
    if (progress) {
        const pct = ((currentQuestion) / QUESTIONS.length) * 100;
        progress.style.width = pct + '%';
    }
}

function renderQuestion() {
    const container = document.getElementById('question-container');
    if (!container) return;

    if (currentQuestion >= QUESTIONS.length) {
        showBriefResult();
        return;
    }

    const q = QUESTIONS[currentQuestion];
    container.innerHTML = `
        <div class="question-number">问题 ${currentQuestion + 1} / ${QUESTIONS.length}</div>
        <div class="question-text">${q.text}</div>
        <div class="options">
            ${q.options.map(opt => `
                <div class="option" onclick="selectOption('${opt.type}')">
                    <strong>${opt.key}.</strong> ${opt.text}
                </div>
            `).join('')}
        </div>
    `;

    // 动画效果
    container.style.opacity = '0';
    container.style.transform = 'translateX(20px)';
    setTimeout(() => {
        container.style.transition = 'all 0.4s ease';
        container.style.opacity = '1';
        container.style.transform = 'translateX(0)';
    }, 50);
}

function selectOption(type) {
    if (currentQuestion === 0) track('quiz_start', { openid: openid });
    answers.push(type);
    currentQuestion++;
    updateProgress();
    renderQuestion();
}

function calculateResult() {
    const counts = { guide: 0, encourage: 0, plan: 0, free: 0 };
    answers.forEach(a => counts[a]++);

    let maxType = 'guide';
    let maxCount = 0;
    for (const [type, count] of Object.entries(counts)) {
        if (count > maxCount) {
            maxCount = count;
            maxType = type;
        }
    }
    return maxType;
}

function getResultType() {
    if (answers.length >= QUESTIONS.length) {
        const t = calculateResult();
        try { sessionStorage.setItem('parent_type_test_result', t); } catch (e) {}
        return t;
    }
    try { return sessionStorage.getItem('parent_type_test_result') || calculateResult(); }
    catch (e) { return calculateResult(); }
}

function showBriefResult(forcedType) {
    const resultType = forcedType || getResultType();
    const result = RESULTS[resultType];
    if (!forcedType) track('quiz_complete', { openid: openid, resultType: resultType });

    document.getElementById('quiz-section').classList.add('hidden');
    document.getElementById('brief-result').classList.remove('hidden');

    document.getElementById('brief-result').innerHTML = `
        <div class="result-type">
            <div class="emoji">${result.emoji}</div>
            <h2>你是【${result.name}】！</h2>
            <p class="brief">${result.brief}</p>
        </div>
        <div class="price-tag">
            <div class="price">免费</div>
            <div class="unit">看一段广告，或 ¥${(AMOUNT / 100).toFixed(2)} 免广告解锁完整报告</div>
        </div>
        <button class="btn btn-pay" onclick="unlockByAd()">🎬 看广告免费解锁完整报告
        </button>
        <button id="btn-paid" class="btn btn-primary" style="margin-top:12px;" onclick="unlockReport()">🔓 付费 ¥${(AMOUNT / 100).toFixed(2)} 免广告解锁
        </button>
        <p style="text-align:center;color:#999;font-size:0.85em;margin-top:15px;">已有 <strong>2,847</strong> 位家长解锁报告</p>
    `;
}

// 用户主动点击「看广告免费解锁」→ 跳家长爱原生激励视频页（合规：用户显式点击后弹广告）
// 看完广告由 rewardedWebview 带 finishedAd=true & openid & type 回跳本页，DOMContentLoaded 直接展示报告
function unlockByAd() {
    const resultType = getResultType();
    track('ad_unlock_click', { openid: openid, resultType: resultType });
    if (typeof ks === 'undefined' || typeof ks.navigateTo !== 'function') {
        alert('请在快手小程序内观看广告解锁完整报告');
        return;
    }
    const target = 'parent-tools/parent-type-test/?type=' + encodeURIComponent(resultType);
    ks.navigateTo({
        url: '/pages/rewardedWebview/rewardedWebview?target=' + encodeURIComponent(target) + '&flow=rewarded'
    });
}

async function unlockReport() {
    const resultType = getResultType();
    track('pay_click', { openid: openid, resultType: resultType });
    const btn = document.getElementById('btn-paid');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="loading"></span> 正在创建订单...';
    }

    try {
        // 1. 创建订单（带 resultType，后端存储，供重新进入时兜底展示正确报告类型）
        const res = await fetch(`${API_BASE}/api/pay/create-order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                openid: openid,
                productId: PRODUCT_ID,
                productName: PRODUCT_NAME,
                amount: AMOUNT,
                resultType: resultType
            })
        });
        const data = await res.json();

        if (!data.success) {
            throw new Error(data.error || '创建订单失败');
        }

        const order = data.data;
        console.log('[pay] Order created:', order.orderId);

        // 2. 检测支付环境
        const hasKs = typeof ks !== 'undefined';
        const hasKsPay = hasKs && typeof ks.pay === 'function';
        const hasNavigateTo = hasKs && typeof ks.navigateTo === 'function';

        console.log('[pay] Environment check:', { hasKs, hasKsPay, hasNavigateTo });

        // 构造返回 URL：当前页 + ?paid=1&type=<resultType>
        // type 必须带回：支付返回时页面重新加载，本地 answers 会丢失
        const currentUrl = window.location.href.split('?')[0];
        const returnUrl = currentUrl + '?paid=1&type=' + encodeURIComponent(resultType);

        // 3. 调起支付 - 优先级：ks.navigateTo > ks.pay > 模拟
        if (hasNavigateTo) {
            // 方式1：ks.navigateTo 跳转到小程序原生支付页（快手 webview 中可用）
            console.log('[pay] Using ks.navigateTo → /pages/pay/pay');
            const payUrl = '/pages/pay/pay?orderId=' + encodeURIComponent(order.orderId) +
                '&openid=' + encodeURIComponent(openid) +
                '&productId=' + encodeURIComponent(PRODUCT_ID) +
                '&quantity=1' +
                '&totalAmount=' + encodeURIComponent(AMOUNT) +
                '&subject=' + encodeURIComponent(PRODUCT_NAME) +
                '&body=' + encodeURIComponent(PRODUCT_NAME) +
                '&appId=' + encodeURIComponent(order.appId) +
                '&prepayId=' + encodeURIComponent(order.prepayId) +
                '&nonceStr=' + encodeURIComponent(order.nonceStr) +
                '&timeStamp=' + encodeURIComponent(order.timeStamp) +
                '&sign=' + encodeURIComponent(order.sign) +
                '&returnUrl=' + encodeURIComponent(returnUrl);
            ks.navigateTo({ url: payUrl });
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '🔓 付费 ' + PRICE_LABEL + ' 免广告解锁';
            }
        } else if (hasKsPay) {
            // 方式3：ks.pay 原生调起
            console.log('[pay] Using ks.pay');
            ks.pay({
                orderInfo: {
                    appId: order.appId,
                    prepayId: order.prepayId,
                    nonceStr: order.nonceStr,
                    timeStamp: order.timeStamp,
                    sign: order.sign
                },
                success: (res) => {
                    console.log('[pay] ks.pay success:', res);
                    setTimeout(() => showFullReport(order.orderId), 500);
                },
                fail: (err) => {
                    console.error('[pay] ks.pay fail:', err);
                    alert('支付未完成: ' + (err.errMsg || '请重试'));
                    if (btn) {
                        btn.disabled = false;
                        btn.innerHTML = '🔓 付费 ' + PRICE_LABEL + ' 免广告解锁';
                    }
                }
            });
        } else if (hasMiniProgram) {
            // 方式4：webview 桥接 ks.miniProgram.requestPayment
            console.log('[pay] Using ks.miniProgram.requestPayment');
            ks.miniProgram.requestPayment({
                appId: order.appId,
                prepayId: order.prepayId,
                nonceStr: order.nonceStr,
                timeStamp: order.timeStamp,
                sign: order.sign,
                success: (res) => {
                    console.log('[pay] miniProgram payment success:', res);
                    setTimeout(() => showFullReport(order.orderId), 500);
                },
                fail: (err) => {
                    console.error('[pay] miniProgram payment fail:', err);
                    alert('支付未完成: ' + (err.errMsg || '请重试'));
                    if (btn) {
                        btn.disabled = false;
                        btn.innerHTML = '🔓 付费 ' + PRICE_LABEL + ' 免广告解锁';
                    }
                }
            });
        } else {
            // 方式3：模拟支付（浏览器或非小程序环境）
            console.log('[pay] No ks API available, showing mock payment dialog');
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '🔓 付费 ' + PRICE_LABEL + ' 免广告解锁';
            }

            // 显示模拟支付弹窗
            const confirmed = confirm('【测试模式】\n\n当前环境未检测到快手支付 API。\n\n点击「确定」模拟支付成功，\n点击「取消」取消支付。');
            if (confirmed) {
                if (btn) {
                    btn.disabled = true;
                    btn.innerHTML = '处理中...';
                }
                // 模拟调用支付回调
                fetch(`${API_BASE}/api/pay/notify`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ out_order_no: order.orderId, result: 'SUCCESS' })
                }).catch(() => {});
                setTimeout(() => showFullReport(order.orderId), 800);
            }
        }
    } catch (err) {
        console.error('解锁失败:', err);
        alert('解锁失败: ' + err.message);
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '🔓 付费 ' + PRICE_LABEL + ' 免广告解锁';
        }
    }
}

async function showFullReport(orderId, forcedType) {
    document.getElementById('brief-result').classList.add('hidden');
    document.getElementById('full-report').classList.remove('hidden');

    const resultType = forcedType || calculateResult();
    const result = RESULTS[resultType];

    document.getElementById('full-report').innerHTML = `
        <div class="result-type">
            <div class="emoji">${result.emoji}</div>
            <h2>你是【${result.name}】</h2>
        </div>

        <div class="report-section">
            <h3>📖 育儿风格深度解析</h3>
            <p>${result.detail}</p>
        </div>

        <div class="report-section">
            <h3>💡 3条针对性建议</h3>
            <ul>
                ${result.tips.map(tip => `<li>${tip}</li>`).join('')}
            </ul>
        </div>

        <div class="report-section">
            <h3>🔗 推荐相关投票</h3>
            ${result.recs.map(rec => `
                <a class="rec-card" href="${rec.url}">${rec.name} →</a>
            `).join('')}
        </div>

        <div class="share-section">
            <h3>💜 觉得有用？分享给其他家长</h3>
            <a class="share-btn" href="#" onclick="alert('分享功能开发中...');return false;">
                📱 分享给好友
            </a>
        </div>

        <div style="text-align:center;margin-top:30px;">
            <button class="btn btn-primary" onclick="location.reload()">🔄 再测一次</button>
        </div>
    `;

    // 滚动到顶部
    window.scrollTo({ top: 0, behavior: 'smooth' });
}
