#!/usr/bin/env node
/**
 * F1 博物馆星火任务「达人候选」入队器。
 *
 * 与日常 ingest 的区别：
 * - 日常 ingest 抓的是「看了内容线的粉丝」，每天增量；
 * - 本脚本抓的是「接了博物馆星火任务、发了挂卡视频的达人」= 存量达人池，
 *   按 openId 去重沉淀，全历史拉取（接口到顶自然停止）。
 *
 * 达人 = 内容生产者，与博物馆号受众同源，比追粉丝质量高。
 * 自有号（让孩子爱上博物馆 / 试试看）必须排除——关注自己没有回粉意义，
 * 且「试试看」的 openId 是 11-24 已识别的自测设备。
 *
 * 用法：
 *   node scripts/kuaishou-follow-talent-ingest.mjs            # dry-run，只看候选
 *   node scripts/kuaishou-follow-talent-ingest.mjs --commit   # 真正写入队列
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
    fetchOfficialPastDayData,
    buildPastDayRange
} from './kuaishou-follow-api.js';
import {
    buildFollowRuntimePaths,
    createPendingCandidate,
    loadPendingQueue,
    savePendingQueue,
    readFollowHistory,
    mergeCandidatesIntoQueue
} from './kuaishou-follow-workflow.js';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const CRED_FILE = '/Users/jak/.secrets/ks_mp_creds_museum.json';
const PROFILE_ID = 'museum';
const PROFILE_NAME = '博物馆';
const APP_ID = 'ks667658647789007096';
const LOOKBACK_DAYS = 365;

// 自有作者：博物馆号自己 + 老号（自测设备）。按 openId 精确排除。
const EXCLUDE_OPEN_IDS = new Set([
    'f1b4334804641ec514bf5724a6eaf028', // 让孩子爱上博物馆
    'f1b4334804641ec514bf5725f6cd83dc', // 让孩子爱上博物馆
    'f1b4334804641ec514bf572411a78f4c'  // 试试看（自测设备）
]);

const COMMIT = process.argv.includes('--commit');

function loadCredentials() {
    if (!fs.existsSync(CRED_FILE)) throw new Error(`Missing credentials: ${CRED_FILE}`);
    const creds = JSON.parse(fs.readFileSync(CRED_FILE, 'utf8'));
    if (!creds.app_id || !creds.app_secret) throw new Error('Invalid museum credentials');
    if (creds.app_id !== APP_ID) throw new Error(`Credential app_id mismatch: ${creds.app_id} != ${APP_ID}`);
    return creds;
}

function pickBestVideo(records) {
    // 优先播放量最高的视频作为关注入口（账号更容易被识别），其次按日期新的。
    return [...records].sort((a, b) => {
        const pa = Number(a.playCnt || 0) || 0;
        const pb = Number(b.playCnt || 0) || 0;
        if (pb !== pa) return pb - pa;
        return String(b.date || '').localeCompare(String(a.date || ''));
    })[0];
}

async function main() {
    const creds = loadCredentials();
    const range = buildPastDayRange({ days: LOOKBACK_DAYS, timeZone: 'Asia/Shanghai' });
    const fetched = await fetchOfficialPastDayData({
        appId: creds.app_id,
        appSecret: creds.app_secret,
        range
    });
    const records = Array.isArray(fetched.records) ? fetched.records : [];

    // 按 openId 去重成达人池
    const byOpenId = new Map();
    let excluded = 0;
    let noIdentity = 0;
    for (const record of records) {
        const openId = String(record.openId || record.authorOpenId || '').trim();
        const authorName = String(record.authorName || record.nickname || '').trim();
        if (!openId || !authorName) { noIdentity += 1; continue; }
        if (EXCLUDE_OPEN_IDS.has(openId)) { excluded += 1; continue; }
        if (!byOpenId.has(openId)) byOpenId.set(openId, []);
        byOpenId.get(openId).push(record);
    }

    const now = new Date();
    const candidates = [];
    for (const [openId, authorRecords] of byOpenId) {
        const best = pickBestVideo(authorRecords);
        try {
            candidates.push(createPendingCandidate({
                profileId: PROFILE_ID,
                profileName: PROFILE_NAME,
                appId: APP_ID,
                planDate: best.date,
                sourceStrategy: 'official',
                record: {
                    ...best,
                    openId,
                    authorName: String(best.authorName || '').trim(),
                    caption: `星火任务达人 · ${candidates.length + 1} of ${byOpenId.size}`
                },
                now
            }));
        } catch (e) {
            console.log(`  skip ${authorRecords[0].authorName}: ${e.message}`);
        }
    }

    const paths = buildFollowRuntimePaths(REPO_ROOT);
    const queue = loadPendingQueue(paths.queueFile);
    const history = readFollowHistory(paths.historyFile);
    const merged = mergeCandidatesIntoQueue(queue, candidates, history);

    console.log(JSON.stringify({
        range: { start: range.startDate, end: range.endExclusiveDate },
        fetchedRecords: records.length,
        excludedSelf: excluded,
        noIdentity,
        uniqueTalents: byOpenId.size,
        candidateCount: candidates.length,
        queueMerge: { added: merged.added, replaced: merged.replaced, skipped: merged.skipped },
        queueBefore: queue.length,
        queueAfter: merged.queue.length,
        commit: COMMIT,
        sample: candidates.slice(0, 5).map(c => ({
            authorName: c.authorName,
            authorOpenId: c.authorOpenId.slice(0, 24) + '…',
            videoUrl: c.videoUrl,
            profileId: c.profileId
        }))
    }, null, 2));

    if (COMMIT && merged.queue.length > 0) {
        // 备份队列后再写，便于回滚
        if (fs.existsSync(paths.queueFile)) {
            const backup = `${paths.queueFile}.bak-${Date.now()}`;
            fs.copyFileSync(paths.queueFile, backup);
            console.log(`queue backup: ${backup}`);
        }
        savePendingQueue(paths.queueFile, merged.queue);
        console.log(`committed: ${paths.queueFile}`);
    } else if (!COMMIT) {
        console.log('\n[dry-run] 未写队列。确认候选后加 --commit。');
    }
}

main().catch(e => { console.error('FATAL:', e.stack || e.message); process.exit(1); });
