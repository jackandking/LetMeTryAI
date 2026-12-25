#!/usr/bin/env node
/**
 * 快手星火「图片任务」coverage 门禁（Owner 2026-11-13 规则）
 *
 * 【规则】凡发布到快手星火计划的男人宝单图任务，图片 coverage_pct 必须严格 > 50。
 * 【作用域】仅约束「快手星火任务发布」这个出口。
 *           自己网站（画廊展示 / 投稿 / 审核 / 预览页 / 宣传卡片）目前没有此限制，
 *           本次也不新增：低遮蔽图照常在站内投稿、审核、展示，只是不发快手任务。
 *           11-08 的 safeCardIds 白名单是另一条渠道侧约束，与此无关，不要互相泛化。
 *
 * 【为什么做成共享模块】发布有 Playwright / HTTP API / 备用 API 三条脚本路径，
 *   规则散落极易被绕过。所有出口统一调用 enforceKuaishouImageCoverage()，
 *   fail-closed：查不到、字段缺失、网络异常一律拒绝，不提供跳过开关。
 *   --force 只忽略「已发布去重记录」，不绕过本门禁。
 *
 * 调用方：
 *   - publish-kuaishou-task.js          (Playwright 主路径)
 *   - publish-kuaishou-api.js           (HTTP API 路径)
 *   - publish-kuaishou-api.mjs          (备用 HTTP 路径)
 *   - nanrenbao-scratch-publish/scripts/publish-scratch-tasks.js (编排层预筛)
 */

export const MIN_KS_IMAGE_COVERAGE = 50;
export const DEFAULT_COVERAGE_QUERY_URL = 'https://letmetry.cn/mysql/query';

// 男人宝单图任务的 appId 形如 nanrenbao/beauty-scratch?id=892
// 只匹配带数字 id 的 nanrenbao 路径，避免误伤其他品牌（parent-tools / womanai / elder-love）
// 或功能性页面（nanrenbao/back-view-killer 之类无 id 的入口）。
const NANRENBAO_IMAGE_ID_RE = /(?:^|\/)nanrenbao\/[^?#]*[?&]id=(\d+)/;

/** 解析 appId 中的图片 mysql id；非图片任务返回 null（门禁不适用）。 */
export function parseNanrenbaoImageId(appId) {
    const m = String(appId == null ? '' : appId).match(NANRENBAO_IMAGE_ID_RE);
    return m ? Number(m[1]) : null;
}

/** 纯函数：严格 > 50 才放行。NULL / 缺失 / 非数字一律不通过。 */
export function evaluateCoverage(coverage) {
    if (coverage == null || coverage === '') {
        return { allowed: false, coverage: null, reason: 'missing' };
    }
    const n = Number(coverage);
    if (!Number.isFinite(n)) {
        return { allowed: false, coverage: null, reason: 'missing' };
    }
    return n > MIN_KS_IMAGE_COVERAGE
        ? { allowed: true, coverage: n, reason: 'ok' }
        : { allowed: false, coverage: n, reason: 'too_low' };
}

/** 从线上只读端点取该图的 coverage_pct。 */
export async function fetchImageCoverage(imageId, opts = {}) {
    const url = opts.queryUrl || DEFAULT_COVERAGE_QUERY_URL;
    const fetchImpl = opts.fetchImpl || globalThis.fetch;
    const id = Number(imageId);
    if (!Number.isInteger(id) || id <= 0) throw new Error(`非法图片 id: ${imageId}`);
    const sql = `SELECT id, coverage_pct, review_status FROM beauty_images WHERE id=${id}`;
    const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, params: [] }),
        signal: AbortSignal.timeout(opts.timeoutMs || 10000),
    });
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error(`beauty_images 查不到 id=${id}`);
    }
    return rows[0];
}

/**
 * 【G9 背影杀飞轮 2026-12-26，E13】back_view_images 路由：
 * back_view 表无 coverage_pct 列，从 prompt_dna.wardrobe 估算遮蔽度
 * （估算口径 = nanrenbao-contribute/contribute.cjs estimateCoverage，提交时的同一把尺）。
 * fail-closed：DNA 解析失败 / wardrobe 无法识别 → 视为 missing，拒绝。
 */
const BACKVIEW_WARDROBE_RULES = [
    [['比基尼', 'bikini'], 40],
    [['全遮蔽', 'proper garment', 'fully-closed', 'opaque throughout', '不透不薄', '全着衣非透视'], 95],
    [['dudou'], 20],
    [['内衣', 'bralett', 'lingerie', '睡衣'], 25],
    [['高透'], 30],
    [['旗袍'], 85],
    [['连体衣', 'catsuit', '紧身连体'], 95],
    [['宫装', '仙裙', '天衣', '战袍', '深衣', '广袖'], 95],
    [['长裙', '礼服'], 85],
    [['衬衫'], 90],
    [['连衣裙', '吊带裙', '舞裙', '抹胸'], null], // 特殊：见下（含裙 75，否则 35）
    [['风衣'], 90],
    [['汉服'], 95],
    [['无袖上衣', '短上衣'], 45],
];

export function estimateBackviewCoverage(dna) {
    if (dna && dna.coverage_pct != null && !isNaN(dna.coverage_pct)) {
        const n = parseInt(dna.coverage_pct, 10);
        if (n >= 0 && n <= 100) return n;
    }
    const w = ((dna && dna.wardrobe) || '').toLowerCase();
    if (!w) return null;
    for (const [keywords, value] of BACKVIEW_WARDROBE_RULES) {
        if (keywords.some((k) => w.includes(k))) {
            if (value != null) return value;
            return w.includes('裙') ? 75 : 35; // 连衣裙/吊带裙/舞裙/抹胸 分支
        }
    }
    return null;
}

/** 从线上只读端点取背影图行并估算 coverage。 */
export async function fetchBackviewCoverage(imageId, opts = {}) {
    const url = opts.queryUrl || DEFAULT_COVERAGE_QUERY_URL;
    const fetchImpl = opts.fetchImpl || globalThis.fetch;
    const id = Number(imageId);
    if (!Number.isInteger(id) || id <= 0) throw new Error(`非法图片 id: ${imageId}`);
    const sql = `SELECT id, prompt_dna, review_status FROM back_view_images WHERE id=${id}`;
    const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, params: [] }),
        signal: AbortSignal.timeout(opts.timeoutMs || 10000),
    });
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error(`back_view_images 查不到 id=${id}`);
    }
    let dna = null;
    try {
        dna = typeof rows[0].prompt_dna === 'string' && rows[0].prompt_dna
            ? JSON.parse(rows[0].prompt_dna)
            : (rows[0].prompt_dna || null);
    } catch (e) { dna = null; }
    return {
        id: rows[0].id,
        review_status: rows[0].review_status,
        coverage_pct: estimateBackviewCoverage(dna),
    };
}

/**
 * 发布前门禁。返回：
 *   { applied:false, allowed:true }                 非图片任务，不适用
 *   { applied:true,  allowed:true,  imageId, coverage }
 *   { applied:true,  allowed:false, imageId, reason, ... }  调用方应拒绝发布
 */
export async function enforceKuaishouImageCoverage(appId, opts = {}) {
    const imageId = parseNanrenbaoImageId(appId);
    if (imageId == null) return { applied: false, allowed: true, imageId: null };
    // G9 背影杀路由（2026-12-26，E13）：nanrenbao/back-view-killer?id=N → back_view_images 表。
    // 必须在 beauty 查询之前分流，否则会撞 beauty_images 同 id 行造成误判。
    const isBackview = /(?:^|\/)nanrenbao\/back-view-killer\?/.test(String(appId == null ? '' : appId));
    try {
        const row = isBackview
            ? await fetchBackviewCoverage(imageId, opts)
            : await fetchImageCoverage(imageId, opts);
        const verdict = evaluateCoverage(row && row.coverage_pct);
        return {
            applied: true,
            allowed: verdict.allowed,
            imageId,
            coverage: verdict.coverage,
            reason: verdict.reason,
            reviewStatus: row && row.review_status,
            table: isBackview ? 'back_view_images' : 'beauty_images',
        };
    } catch (e) {
        return {
            applied: true,
            allowed: false,
            imageId,
            reason: 'query_failed',
            error: e && e.message ? e.message : String(e),
        };
    }
}

/** 统一拒绝文案，避免出现「不知道为什么被拦」的黑洞。 */
export function formatGateError(result) {
    const head = `❌ [KS_IMAGE_COVERAGE_GATE] 拒绝发布快手星火任务：图片 id=${result.imageId}`;
    const scope = `   作用域：仅约束快手星火任务发布的图片（coverage_pct 必须 > ${MIN_KS_IMAGE_COVERAGE}）；网站画廊/投稿/预览不受此限制，低遮蔽图可在站内正常展示。`;
    if (result.reason === 'query_failed') {
        return `${head}\n   无法核验 coverage：${result.error}\n   为安全起见按不通过处理（fail-closed）。请检查 /mysql/query 可达性后重试。\n${scope}`;
    }
    if (result.reason === 'missing') {
        return `${head}\n   coverage_pct 缺失或 NULL，规则要求严格 > ${MIN_KS_IMAGE_COVERAGE}，按不通过处理。\n${scope}`;
    }
    return `${head}\n   coverage_pct=${result.coverage}，规则要求严格 > ${MIN_KS_IMAGE_COVERAGE}。\n   请改发 coverage>50 的图；这张图可以留在站内画廊，只是不发快手任务。\n${scope}`;
}
