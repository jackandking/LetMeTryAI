/**
 * 冬至吃什么投票 — 独立节日玩法
 * 选主菜 → 选南北 → 看广告 → 个性化统计（同区域 vs 全国）→ 复制口令分享
 *
 * 数据诚实原则：柱状图显示"投友实际选择"；传统习惯仅作对比参考柱，不混入真实票数。
 * 冷启动：真实样本 < MIN_SAMPLE 时，图表仍显示但标注"样本较少"，用传统习惯对比柱撑住信息量。
 */

const questionConfig = {
    title: '冬至这天，你家餐桌吃啥？',
    question: '冬至这天，你家餐桌上吃什么？',
    options: [
        { value: '饺子', label: '饺子' },
        { value: '汤圆', label: '汤圆' },
        { value: '羊肉汤', label: '羊肉汤' },
        { value: '糍粑', label: '糍粑' }
    ],
    storageKey: 'dongzhi_eat_what_vote.data'
};

// 传统习惯参考（民俗常识，非投票数据，仅作对比柱）
const TRADITION = {
    north: { '饺子': 62, '汤圆': 12, '羊肉汤': 18, '糍粑': 8 },
    south: { '饺子': 18, '汤圆': 55, '羊肉汤': 12, '糍粑': 15 }
};

// 每道菜的"身份标签"，供个性化结论使用
const DISH_TAG = {
    '饺子': '北方冬至的老传统',
    '汤圆': '南方冬至的团圆味',
    '羊肉汤': '数九寒天的暖身汤',
    '糍粑': '南方冬天的软糯记忆'
};

const MIN_SAMPLE = 20; // 低于此样本标注"样本较少"

let selectedDish = null;
let selectedRegion = null;
let voteData = {};

const EVENT_ENDPOINT = 'https://letmetry.cn/api/track';
const pageStartTime = Date.now();

/* ---------------- 埋点 ---------------- */
function trackChannel() {
    try {
        const p = new URLSearchParams(window.location.search);
        const ch = p.get('ch') || p.get('channel') || p.get('utm_source');
        if (ch) return ch;
        if (typeof document !== 'undefined' && document.referrer) {
            try { return new URL(document.referrer).host; } catch (e) { return 'direct'; }
        }
        return 'direct';
    } catch (e) { return 'direct'; }
}
function trackUtm(key) {
    try { return new URLSearchParams(window.location.search).get(key) || null; } catch (e) { return null; }
}
function trackReferrer() {
    try { return (typeof document !== 'undefined' && document.referrer) ? document.referrer : null; } catch (e) { return null; }
}
function logEvent(event, data = {}) {
    const payload = {
        event,
        appId: questionConfig.storageKey.replace(/\.data$/, ''),
        timestamp: Date.now(),
        date: new Date().toISOString().split('T')[0],
        channel: trackChannel(), utm_source: trackUtm('utm_source'), utm_medium: trackUtm('utm_medium'), utm_campaign: trackUtm('utm_campaign'), referrer: trackReferrer(),
        ...data
    };
    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        navigator.sendBeacon(EVENT_ENDPOINT, JSON.stringify(payload));
    } else if (typeof fetch !== 'undefined') {
        fetch(EVENT_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), keepalive: true }).catch(() => {});
    }
}

/* ---------------- 初始化 ---------------- */
function initializeApp() {
    try {
        checkUrlParameters();
        initializeVoteData();
        setupPageContent();
        setupEventTracking();
        handleResultDisplay();
    } catch (error) {
        console.error('Error initializing app:', error);
    }
}

function setupEventTracking() {
    const urlParams = new URLSearchParams(window.location.search);
    logEvent('page_load', { showAd: urlParams.get('showAd') === 'true' });
    const finishedAd = urlParams.get('finishedAd');
    if (finishedAd === 'true') logEvent('rewarded_ad_complete');
    else if (finishedAd === 'false') logEvent('rewarded_ad_skip');
    window.addEventListener('beforeunload', () => {
        logEvent('page_exit', { durationMs: Date.now() - pageStartTime });
    });
}

function checkUrlParameters() {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('finishedAd') === 'false') {
        if (typeof ks !== 'undefined' && ks.navigateBack) ks.navigateBack();
    }
}

function initializeVoteData() {
    // 结构: { '饺子': { total, north, south }, ... }
    questionConfig.options.forEach(o => {
        voteData[o.label] = { total: 0, north: 0, south: 0 };
    });
}

function setupPageContent() {
    const titleEl = document.getElementById('pageTitle');
    if (titleEl) titleEl.textContent = questionConfig.title;
    const qEl = document.getElementById('questionText');
    if (qEl) qEl.textContent = questionConfig.question;
    attachDishHandlers();
    updateViewResultBtn();
}

function attachDishHandlers() {
    const radios = document.querySelectorAll('input[name="dish"]');
    if (!radios || radios.length === 0) return;
    radios.forEach(radio => {
        radio.addEventListener('change', (event) => {
            selectedDish = event.target.value;
            document.querySelectorAll('.option-card').forEach(card => {
                const input = card.querySelector('input[name="dish"]');
                card.classList.toggle('picked', !!input && input.checked);
            });
            logEvent('dish_pick', { dish: selectedDish });
            updateViewResultBtn();
        });
    });
}

function selectRegion(region) {
    selectedRegion = region;
    document.querySelectorAll('.region-btn').forEach(btn => {
        btn.classList.toggle('selected', btn.dataset.region === region);
    });
    logEvent('region_pick', { region });
    updateViewResultBtn();
}

function updateViewResultBtn() {
    const btn = document.getElementById('showResultBtn');
    if (!btn) return;
    // 选了主菜即可看结果；区域可选（不选则按"全国"口径，不做区域对比）
    const ok = !!selectedDish;
    btn.disabled = !ok;
    btn.classList.toggle('ready', ok);
}

/* ---------------- 投票 + 广告 ---------------- */
function onViewResult() {
    if (!selectedDish) return;
    processVote(selectedDish, selectedRegion);
    showAd();
}

function processVote(dish, region) {
    logEvent('vote_complete', { dish, region: region || 'none' });
    getConfig(questionConfig.storageKey, (data) => {
        try {
            if (data && typeof data === 'object') {
                // 兼容旧结构（纯数字）→ 迁移
                const migrated = {};
                questionConfig.options.forEach(o => {
                    const v = data[o.label];
                    migrated[o.label] = (typeof v === 'number')
                        ? { total: v, north: 0, south: 0 }
                        : { total: (v && v.total) || 0, north: (v && v.north) || 0, south: (v && v.south) || 0 };
                });
                voteData = migrated;
            }
            const slot = voteData[dish] || (voteData[dish] = { total: 0, north: 0, south: 0 });
            slot.total += 1;
            if (region === 'north' || region === 'south') slot[region] += 1;
            updateConfig(questionConfig.storageKey, voteData);
        } catch (error) {
            console.error('Error processing vote:', error);
        }
    });
}

function showAd() {
    logEvent('rewarded_ad_trigger');
    if (typeof ks !== 'undefined' && ks.navigateTo) {
        ks.navigateTo({
            url: '/pages/showRewardedVideoAd/showRewardedVideoAd?result_page_id=dongzhi-eat-what-vote'
        });
        return;
    }
    displayAdFallback().catch(error => console.error('Ad fallback error:', error));
}

function displayAdFallback() {
    return new Promise((resolve) => {
        let overlay = document.getElementById('adOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'adOverlay';
            overlay.innerHTML = '<div class="ad-content"><h3>正在汇总投友的选择...</h3><div class="ad-spinner"></div></div>';
            document.body.appendChild(overlay);
        } else {
            overlay.style.display = 'flex';
        }
        setTimeout(() => {
            overlay.style.display = 'none';
            displayResults();
            resolve();
        }, 1200);
    });
}

/* ---------------- 结果展示 ---------------- */
function handleResultDisplay() {
    const urlParams = new URLSearchParams(window.location.search);
    const finishedAd = urlParams.get('finishedAd');
    if (finishedAd === 'true' || finishedAd === true || finishedAd === '1') {
        const questionnaire = document.getElementById('questionnaire');
        const result = document.getElementById('result');
        const btn = document.getElementById('showResultBtn');
        if (questionnaire) questionnaire.style.display = 'none';
        if (btn) btn.style.display = 'none';
        if (result) result.style.display = 'block';
        displayResults();
    }
}

function displayResults() {
    const questionnaire = document.getElementById('questionnaire');
    const result = document.getElementById('result');
    const btn = document.getElementById('showResultBtn');
    if (questionnaire) questionnaire.style.display = 'none';
    if (btn) btn.style.display = 'none';
    if (result) result.style.display = 'block';
    getConfig(questionConfig.storageKey, (data) => {
        showResult(data || voteData);
    });
}

function normalize(data) {
    const out = {};
    questionConfig.options.forEach(o => {
        const v = data && data[o.label];
        out[o.label] = (typeof v === 'number')
            ? { total: v, north: 0, south: 0 }
            : { total: (v && v.total) || 0, north: (v && v.north) || 0, south: (v && v.south) || 0 };
    });
    return out;
}

function showResult(rawData) {
    const data = normalize(rawData);
    const resultDiv = document.getElementById('result');
    if (!resultDiv) return;

    const total = Object.values(data).reduce((s, v) => s + v.total, 0);
    logEvent('result_view', { total_votes: total, dish: selectedDish, region: selectedRegion || 'none' });

    let html = '';

    // 1) 个性化结论卡（用户看完广告最想要的"有意思的东西"）
    html += buildInsightCard(data, total);

    // 2) 柱状图：投友实际选择 + 传统习惯参考（双柱）
    html += '<div class="result-section-title">大家冬至都吃啥</div>';
    html += createCompareChart(data);

    // 3) 样本诚实说明
    html += '<div class="honest-note">';
    if (total < MIN_SAMPLE) {
        html += `样本还不多（目前 ${total} 位投友）——彩色柱是投友真实选择，灰色柱是南北传统习惯参考。`;
    } else {
        html += `基于 ${total} 位投友的真实选择。灰色柱为南北传统习惯参考。`;
    }
    html += '<br>数据来自参与投票的投友，不代表全国普查。';
    html += '</div>';

    // 4) 分享按钮
    html += '<div class="share-block">';
    html += '<div class="share-hook">你是' + (selectedRegion === 'south' ? '南方' : selectedRegion === 'north' ? '北方' : '') + '的' + (getStance(data) === 'majority' ? '主流派' : '少数派') + '，晒出去看看朋友是啥派</div>';
    html += '<button class="share-btn" onclick="copyShareText()">📋 复制我的答案，喊朋友来测</button>';
    html += '<div class="share-msg" id="shareMsg"></div>';
    html += '</div>';

    resultDiv.innerHTML = html;
}

function buildInsightCard(data, total) {
    const dish = selectedDish || '饺子';
    const region = selectedRegion;
    let html = '<div class="insight-card">';
    html += '<div class="report-title">冬至食光 · 你的报告</div>';
    html += '<div class="insight-head">你选了</div>';
    html += '<div class="insight-dish">' + dish + '</div>';
    html += '<div class="insight-tag">' + (DISH_TAG[dish] || '') + '</div>';

    if (region && total > 0) {
        const regionTotal = data['饺子'][region] + data['汤圆'][region] + data['羊肉汤'][region] + data['糍粑'][region];
        const regionDish = data[dish][region];
        const regionPct = regionTotal > 0 ? Math.round(regionDish / regionTotal * 100) : 0;
        const nationalPct = total > 0 ? Math.round(data[dish].total / total * 100) : 0;
        const stance = getStance(data);
        html += '<div class="insight-bigcmp">';
        html += '<div class="bigcmp-item"><div class="num me">' + regionPct + '%</div><div class="cap">和你一样是' + (region === 'north' ? '北方' : '南方') + '投友的比例</div></div>';
        html += '<div class="bigcmp-item"><div class="num">' + nationalPct + '%</div><div class="cap">全部投友里选' + dish + '的比例</div></div>';
        html += '</div>';
        if (stance === 'majority') {
            html += '<div class="insight-verdict majority">🔥 你的选择跟大多数人站一边，是<b>主流派</b></div>';
        } else {
            html += '<div class="insight-verdict minority">✨ 你是<b>少数派</b>，够特别！</div>';
        }
    } else {
        const nationalPct = total > 0 ? Math.round(data[dish].total / total * 100) : 0;
        html += '<div class="insight-bigcmp">';
        html += '<div class="bigcmp-item"><div class="num">' + nationalPct + '%</div><div class="cap">全部投友里选' + dish + '的比例</div></div>';
        html += '</div>';
        html += '<div class="insight-verdict majority">👉 投友里选' + dish + '的占 ' + nationalPct + '%</div>';
    }
    html += '</div>';
    return html;
}

function getStance(data) {
    if (!selectedRegion) return 'majority';
    const dish = selectedDish || '饺子';
    const regionTotal = data['饺子'][selectedRegion] + data['汤圆'][selectedRegion] + data['羊肉汤'][selectedRegion] + data['糍粑'][selectedRegion];
    const totalAll = Object.values(data).reduce((s, v) => s + v.total, 0);
    if (regionTotal === 0 || totalAll === 0) return 'majority';
    const regionShare = data[dish][selectedRegion] / regionTotal;
    const nationalShare = data[dish].total / totalAll;
    return regionShare >= nationalShare ? 'majority' : 'minority';
}

function createCompareChart(data) {
    const chart = document.createElement('div');
    chart.className = 'bar-chart';
    const total = Object.values(data).reduce((s, v) => s + v.total, 0) || 1;
    const region = selectedRegion;

    const entries = questionConfig.options.map(o => {
        const d = data[o.label];
        const actualPct = d.total / total * 100;
        const tradPct = region ? (TRADITION[region][o.label] || 0) : 0;
        return { label: o.label, actual: actualPct, trad: tradPct, count: d.total };
    }).sort((a, b) => b.actual - a.actual);

    entries.forEach(e => {
        const wrap = document.createElement('div');
        wrap.className = 'bar-container';
        // 双柱：投友实际 + 传统参考
        const actualH = Math.max(e.actual * 1.6, 2);
        const tradH = Math.max(e.trad * 1.6, 2);
        wrap.innerHTML =
            '<div class="dual-bars">' +
              '<div class="bar actual" style="height:' + actualH + 'px" title="投友选择 ' + e.actual.toFixed(1) + '%"></div>' +
              (region ? '<div class="bar trad" style="height:' + tradH + 'px" title="传统习惯 ' + e.trad + '%"></div>' : '') +
            '</div>' +
            '<div class="bar-label">' + e.actual.toFixed(1) + '%</div>' +
            '<div class="option-label">' + e.label + '</div>';
        chart.appendChild(wrap);
    });

    const legend = document.createElement('div');
    legend.className = 'chart-legend';
    legend.innerHTML = '<span><i class="lg actual"></i>投友选择</span>' + (region ? '<span><i class="lg trad"></i>传统习惯</span>' : '');
    chart.appendChild(legend);

    return chart.outerHTML;
}

/* ---------------- 分享：复制口令 ---------------- */
function buildShareText() {
    const dish = selectedDish || '饺子';
    const region = selectedRegion;
    let txt = '冬至我选了【' + dish + '】';
    if (region) {
        txt += '，是' + (region === 'north' ? '北方' : '南方') + '的' + (getStance(normalize(voteData)) === 'majority' ? '主流派' : '少数派');
    }
    txt += '！你冬至吃啥？来测测你是哪派 → ';
    // 去掉调试参数，保留 ch 追踪
    try {
        const u = new URL(window.location.href);
        u.searchParams.delete('finishedAd');
        u.searchParams.delete('showAd');
        u.searchParams.delete('debug');
        u.searchParams.set('ch', 'share');
        txt += u.toString();
    } catch (e) {
        txt += window.location.href.split('?')[0];
    }
    return txt;
}

function copyShareText() {
    const txt = buildShareText();
    logEvent('share_copy_click', { len: txt.length, dish: selectedDish, region: selectedRegion || 'none' });
    // 路径1: 快手 JSBridge
    if (typeof ks !== 'undefined' && ks.setClipboardData) {
        try {
            ks.setClipboardData({
                data: txt,
                success: () => onCopied(true),
                fail: () => fallbackCopy(txt)
            });
            return;
        } catch (e) { /* fall through */ }
    }
    fallbackCopy(txt);
}

function fallbackCopy(txt) {
    // 路径2: 现代 Clipboard API
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => onCopied(true)).catch(() => legacyCopy(txt));
        return;
    }
    legacyCopy(txt);
}

function legacyCopy(txt) {
    // 路径3: textarea + execCommand（WebView 兜底）
    try {
        const ta = document.createElement('textarea');
        ta.value = txt;
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        onCopied(ok);
    } catch (e) {
        onCopied(false);
    }
}

function onCopied(ok) {
    const msg = document.getElementById('shareMsg');
    if (!msg) return;
    if (ok) {
        msg.textContent = '✅ 已复制！粘贴到微信/QQ，喊朋友来测你是哪派';
        msg.classList.add('ok');
        logEvent('share_copy_success');
    } else {
        // 路径4: 最后兜底 —— 弹出可手动长按复制的文本框
        msg.innerHTML = '复制失败，请长按下面文字复制：<br><textarea readonly rows="4" style="width:100%;margin-top:8px;font-size:13px">' + escapeHtml(buildShareText()) + '</textarea>';
        msg.classList.add('manual');
        logEvent('share_copy_manual');
    }
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function jumpToIndex() {
    if (typeof ks !== 'undefined' && ks.navigateTo) ks.navigateTo({ url: '/pages/index/index' });
    else window.location.href = '/';
}

document.addEventListener('DOMContentLoaded', initializeApp);
