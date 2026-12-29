/**
 * nanrenbao/vip-gate.js
 * 全站统一 VIP 门禁与「美分」话术组件。
 *
 * 规则：美分 >= 50 自动成为 VIP（不扣分、无需手动激活），
 * 仅 VIP 可查看 coverage_pct < 50 的珍藏图；新用户默认 8 美分，不可见。
 * 引导话术：让普通用户知道攒够美分即可解锁更多珍藏美女。
 */
(function () {
    'use strict';

    var THRESHOLD = 50;
    var CURRENCY = '美分';

    // 刮刮乐 / beauty-scratch 硬编码 25 张图的 coverage_pct（来自 beauty_images 表）
    // 非 VIP 只可抽 coverage >= 50 的 6 张；VIP 解锁全部 25 张。
    var SCRATCH_COVERAGE = {
        621: 20, 581: 25, 580: 25, 575: 85, 568: 25,
        561: 70, 559: 70, 557: 70, 555: 70, 554: 40,
        553: 40, 552: 40, 551: 40, 550: 40, 549: 40,
        548: 40, 547: 40, 546: 40, 545: 70, 544: 40,
        543: 40, 542: 40, 541: 40, 540: 25, 539: 40
    };

    function isVip() {
        if (typeof PointsSystem !== 'undefined' && typeof PointsSystem.isVip === 'function') {
            return PointsSystem.isVip();
        }
        return false;
    }

    function getStatus() {
        if (typeof PointsSystem !== 'undefined' && typeof PointsSystem.getVipStatus === 'function') {
            return PointsSystem.getVipStatus();
        }
        return { isVip: false, points: 0, threshold: THRESHOLD, needed: THRESHOLD, percent: 0 };
    }

    /** 按 VIP 过滤带 coverage_pct 的图列表；NULL/未知 coverage 不拦截 */
    function filterByCoverage(list) {
        if (isVip()) return list || [];
        return (list || []).filter(function (item) {
            return item.coverage_pct == null || Number(item.coverage_pct) >= THRESHOLD;
        });
    }

    /** 过滤硬编码刮刮乐图池 */
    function filterScratchPool(images) {
        if (isVip()) return images || [];
        return (images || []).filter(function (img) {
            var cov = SCRATCH_COVERAGE[img.id];
            return cov == null || cov >= THRESHOLD;
        });
    }

    /** 生成 VIP 升级引导条 HTML（仅非 VIP 显示） */
    function bannerHtml(extraText) {
        if (isVip()) return '';
        var st = getStatus();
        var msg = extraText || '攒够 ' + THRESHOLD + ' ' + CURRENCY + '自动成为 VIP，解锁更多珍藏美女';
        return '<div class="vip-upgrade-banner" style="background:linear-gradient(135deg,#fce4ec 0%,#f8bbd0 100%);color:#880e4f;padding:14px 16px;border-radius:12px;margin:14px 0;box-shadow:0 2px 10px rgba(0,0,0,.08);font-size:.95em;">' +
            '<div style="font-weight:bold;margin-bottom:6px;">✨ VIP 珍藏通道 · 已累计 ' + st.points + ' / ' + THRESHOLD + ' ' + CURRENCY + '</div>' +
            '<div style="margin-bottom:8px;">' + msg + '，还差 <strong>' + st.needed + ' ' + CURRENCY + '</strong>。</div>' +
            '<div style="background:rgba(255,255,255,.6);height:8px;border-radius:4px;overflow:hidden;margin-bottom:8px;">' +
            '<div style="background:#e91e63;height:100%;width:' + st.percent + '%;border-radius:4px;"></div></div>' +
            '<div style="font-size:.88em;">每日签到 +5 · 看广告 +3~10 · 上传美图 +10 · 转发 +10，攒满自动升级，无需付费</div>' +
            '</div>';
    }

    /** 在指定容器注入引导条（非 VIP），返回是否注入 */
    function mountBanner(elementId, extraText) {
        var el = document.getElementById(elementId);
        if (!el) return false;
        var html = bannerHtml(extraText);
        if (!html) { el.style.display = 'none'; return false; }
        el.innerHTML = html;
        el.style.display = 'block';
        return true;
    }

    window.VipGate = {
        THRESHOLD: THRESHOLD,
        CURRENCY: CURRENCY,
        SCRATCH_COVERAGE: SCRATCH_COVERAGE,
        isVip: isVip,
        getStatus: getStatus,
        filterByCoverage: filterByCoverage,
        filterScratchPool: filterScratchPool,
        bannerHtml: bannerHtml,
        mountBanner: mountBanner
    };
})();
