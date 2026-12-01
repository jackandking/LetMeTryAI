#!/usr/bin/env node
/**
 * 男人宝 ④ 自有账号宣传视频 · 隔天发安全模板流水线
 *
 * 与 kuaishou-openapi-publish/publish.mjs 配合：本脚本负责"挑素材 + 控频 + 记发布记录 + 挂卡回查"，
 * 真正的上传/发布交给 publish.mjs（纯 OpenAPI，绝不碰网页）。
 *
 * 安全约束（铁律）：
 *   - 只发布 config 里 safe:true 且 enabled:true 的素材；默认全 false，需人工视觉复核后开启。
 *     ⚠️ 2026-11-13 实证：dna 里的 coverage_pct 不可信（826/828/758 标称 85/95，实图明显擦边）。
 *     自动生成的素材一律 safe:false / needsReview:true，必须人工看图后才能 --approve-asset。
 *   - 🔴 2026-11-13 事故修复①【内容重复】：旧版 pickAsset() 只在 enabled 素材里按 lastIndex 轮转，
 *     而当时 enabled 只有 1 条 r889 → (0+1)%1 恒等于 0，11-10 已发过的 r889 在 11-13 又发一遍。
 *     现改为「按发布记录去重」：已发过的 video 文件名一律排除，没有新素材就 fail-closed 告警停发，
 *     绝不为了"今天要发"而复用旧素材。
 *   - 🔴 2026-11-13 事故修复②【小程序链接缺失】：11-13 photo_id=3xe7jdang27eqaa 的 bind 返回
 *     result=1，日志宣称"已挂载"，但快手小程序开发者挂载明细里 0 条记录（11-10 同素材视频有记录）。
 *     旧版 publish.mjs 固定盲等 65s 就绑卡（不检查视频是否转码完成），且 bind 失败只打 ⚠️ 不退出，
 *     上层照常写"已挂载"记录。现改为：视频 ready 后再绑卡 → 绑卡失败非零退出 → 上层记录 photoId
 *     防重发并告警 → 次日回查挂载明细确认卡片真的存在，查不到标 bind_missing 告警。
 *   - 挂小程序卡片：绑卡不可改是「单条视频级」（无 unbind / 不支持覆盖），发布前强制校验 path
 *     格式 + id 在 published-record.json 在册 + 落地页 HTTP 200，校验不过直接拒绝发布。
 *   - 隔天策略：距上次成功发布不足 36h 则跳过（launchd 每天跑，脚本控频）。
 *
 * 用法：
 *   node run-promo-video.mjs                     # 真实发布（受 safe/enabled + 去重 + 隔天约束）
 *   node run-promo-video.mjs --dry-run           # 只校验 token/素材/计划，不真正上传
 *   node run-promo-video.mjs --force-once        # 仅本次绕过 36h 控频（e2e / 事故后补发）
 *   node run-promo-video.mjs --prepare-assets    # 从飞轮高遮蔽图批量生成新片（safe:false 待复核）
 *   node run-promo-video.mjs --approve-asset <basename>  # 人工看图复核后启用某条素材
 *   node run-promo-video.mjs --verify-binds      # 只跑挂卡回查，不发布
 *
 * 产物：
 *   .harness/.local/state/promo-video/state.json              （上次发布时间 / 上次素材）
 *   .harness/.local/state/promo-video/promo-video-publish.json （发布记录，控制塔 ④ 读这个）
 *   .harness/.local/state/promo-video/alerts.jsonl             （告警：无新素材 / 挂卡缺失 / 绑卡失败）
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// PROMO_CONFIG / PROMO_PREPARE_LIMIT 仅供验收与演练，日常 launchd 不设置
const CONFIG_PATH = process.env.PROMO_CONFIG || path.join(__dirname, 'promo-video.config.json');
const PREPARE_LIMIT = Number(process.env.PROMO_PREPARE_LIMIT || 0);
const HOME = process.env.HOME || '/Users/jak';
const STATE_DIR = process.env.PROMO_STATE_DIR ||
  path.join(HOME, 'LetMeTryAI', '.harness', '.local', 'state', 'promo-video');
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const RECORD_FILE = path.join(STATE_DIR, 'promo-video-publish.json');
const ALERT_FILE = path.join(STATE_DIR, 'alerts.jsonl');
const PUBLISH_MJS = process.env.PUBLISH_MJS ||
  '/Users/jak/.workbuddy/skills/kuaishou-openapi-publish/publish.mjs';
const NODE = process.env.PROMO_NODE || '/Users/jak/.workbuddy/binaries/node/versions/22.22.2-6/bin/node';
const PUBLISHED_RECORD = process.env.PROMO_PUBLISHED_RECORD ||
  path.join(HOME, '.workbuddy', 'skills', '@letmetry', 'nanrenbao-scratch-publish', 'published-record.json');
const MOUNTED_VIDEOS = process.env.PROMO_MOUNTED_VIDEOS ||
  path.join(HOME, 'LetMeTryAI', '.automation', 'reports', 'ks-mp-mounted-videos.json');
const KS_MP_CREDS = process.env.PROMO_KS_MP_CREDS || path.join(HOME, '.secrets', 'ks_mp_creds.json');
const KS_MP_TOKEN_FILE = '/tmp/ks_access_token.txt';
const FLYWHEEL_DIR = path.join(HOME, 'LetMeTryAI', 'nanrenbao', 'flywheel');
const KENBURNS_SRC = path.join(__dirname, 'make-kenburns.swift');
const KENBURNS_BIN = '/tmp/make-kenburns';
const SITE_BASE = process.env.PROMO_SITE_BASE || 'https://letmetryai.cn/';
const MIN_GAP_MS = 36 * 3600 * 1000; // 隔天

const DRY_RUN = process.argv.includes('--dry-run');
const FORCE_ONCE = process.argv.includes('--force-once');
const PREPARE = process.argv.includes('--prepare-assets');
const VERIFY_ONLY = process.argv.includes('--verify-binds');
const APPROVE_IDX = process.argv.indexOf('--approve-asset');
const APPROVE_ASSET = APPROVE_IDX > -1 ? process.argv[APPROVE_IDX + 1] : null;
const log = (...a) => console.log('[promo]', ...a);

function loadConfig() { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')); }
function saveConfig(c) { fs.writeFileSync(CONFIG_PATH, JSON.stringify(c, null, 2) + '\n'); }
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')); }
  catch { return { lastIndex: -1, lastPublishedAt: 0 }; }
}
function saveState(s) { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); }
function loadRecord() {
  try { const a = JSON.parse(fs.readFileSync(RECORD_FILE, 'utf-8')); return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function saveRecord(a) { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(RECORD_FILE, JSON.stringify(a, null, 2)); }
function appendAlert(type, detail) {
  const row = { at: new Date().toISOString(), type, ...detail };
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.appendFileSync(ALERT_FILE, JSON.stringify(row) + '\n');
  console.error('[promo] ⚠️ ALERT', type, JSON.stringify(detail));
}

// ── 素材选择：按「发布记录」去重，而不是靠 lastIndex 轮转 ─────────────────────
function pickAsset(cfg, record) {
  const used = new Set(record.map(r => path.basename(r.video || '')));
  const candidates = (cfg.assets || []).filter(a =>
    a.safe === true && a.enabled !== false && !a.voided &&
    !used.has(path.basename(a.video))
  );
  if (!candidates.length) return null;
  return candidates[0]; // 按 config 顺序：每次都取第一条没发过的，天然轮换且可预测
}

// 卡片一旦绑错无法改（无 unbind、bind 不支持覆盖），所以 spawn 之前把 path 格式、
// 内容白名单、黑名单、落地页 HTTP 可达性一次性验死。
async function validateMiniPath(mini) {
  const p = mini.path || '';
  const m = p.match(/^pages\/rewardedWebview\/rewardedWebview\?target=nanrenbao\/beauty-scratch\?id=(\d+)&showAd=true$/);
  if (!m) throw new Error(`小程序卡片 path 格式不合法（绑错改不了，已拒绝发布）: ${p}`);
  if (!mini.appId) throw new Error('miniApp.appId 缺失，已拒绝挂卡发布');
  const id = Number(m[1]);
  const blocked = Array.isArray(mini.blockedCardIds) ? mini.blockedCardIds.map(Number) : [];
  if (blocked.includes(id)) throw new Error(`卡片 id=${id} 在 blockedCardIds 黑名单，拒绝挂卡发布`);
  const safeIds = Array.isArray(mini.safeCardIds) ? mini.safeCardIds.map(Number) : [];
  if (!safeIds.includes(id)) throw new Error(`卡片 id=${id} 不在 safeCardIds 内容安全白名单，拒绝挂卡发布`);
  const online = verifyCardOnline(id);
  const reach = await verifyTargetReachable(id);
  let rec;
  try { rec = JSON.parse(fs.readFileSync(PUBLISHED_RECORD, 'utf-8')); }
  catch (e) { throw new Error(`读不到 published-record.json(${PUBLISHED_RECORD})，拒绝挂卡发布: ${e.message}`); }
  const arr = Array.isArray(rec.published) ? rec.published : [];
  if (!arr.includes(id)) throw new Error(`卡片 id=${id} 不在 published-record.json 的 ${arr.length} 个已发 id 中，拒绝挂卡发布`);
  return { id, ...online, ...reach };
}

async function verifyTargetReachable(id) {
  const url = `${SITE_BASE}nanrenbao/beauty-scratch?id=${id}&showAd=true`;
  let r;
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'nanrenbao-promo-preflight/1.0' } });
  } catch (e) { throw new Error(`落地页不可达（${url}）：${e.message}，拒绝挂卡发布`); }
  const body = await r.text().catch(() => '');
  const ctype = r.headers.get('content-type') || '';
  if (r.status !== 200 || !ctype.includes('text/html') || body.length < 1000) {
    throw new Error(`落地页 HTTP ${r.status} / ${ctype} / ${body.length}B（${url}）— 疑似全站 404，拒绝挂卡发布`);
  }
  return { httpStatus: r.status, reachableUrl: url };
}

function verifyCardOnline(id) {
  let rows;
  try { rows = JSON.parse(fs.readFileSync(MOUNTED_VIDEOS, 'utf-8')); }
  catch (e) { throw new Error(`读不到挂载监控 ${MOUNTED_VIDEOS}，无法验证卡片可达，拒绝挂卡发布: ${e.message}`); }
  if (!Array.isArray(rows)) throw new Error('挂载监控数据格式异常，拒绝挂卡发布');
  const needle = `id=${id}&`;
  const hits = rows.filter(v => String(v.plcMntPath || '').includes(needle));
  if (!hits.length) throw new Error(`卡片 id=${id} 在挂载监控里无任何记录，拒绝挂卡发布`);
  const show = hits.reduce((s, v) => s + (v.plcShowCnt || 0), 0);
  const enter = hits.reduce((s, v) => s + (v.plcClickEnterCnt || 0), 0);
  if (enter <= 0) throw new Error(`卡片 id=${id} 历史 ${show} 次展示、0 次进入小程序，转化能力未验证，拒绝挂卡发布`);
  const last = hits.map(v => v.uploadDt || '').sort().pop();
  const ageDays = last ? (Date.now() - new Date(last + 'T00:00:00').getTime()) / 86400000 : Infinity;
  if (ageDays > 14) throw new Error(`卡片 id=${id} 最近一次在线挂载在 ${last}（${ageDays.toFixed(0)} 天前），拒绝挂卡发布`);
  return { enter, lastMounted: last };
}

async function checkToken() {
  try {
    const r = await fetch('https://letmetry.cn/oauth/kuaishou/token');
    const d = await r.json().catch(() => ({}));
    return { ok: !!d.access_token && !d.access_token_expired, expired: !!d.access_token_expired };
  } catch (e) { return { ok: false, error: e.message }; }
}

// ── 挂卡回查：用快手小程序开发者「挂载明细」做独立事实源 ─────────────────────
// bind result=1 只代表绑定请求被受理。只有挂载明细里真的出现该 photoId，才算卡片存在。
// 该接口数据约 T+1，所以只有当「明细最新日期 >= 发布日」仍查不到时才判定缺失，避免误报。
async function mpToken() {
  let t;
  try { t = fs.readFileSync(KS_MP_TOKEN_FILE, 'utf8').trim(); } catch {}
  if (t && t.length >= 10) return t;
  const { app_id, app_secret } = JSON.parse(fs.readFileSync(KS_MP_CREDS, 'utf8'));
  const r = await fetch(`https://open.kuaishou.com/oauth2/access_token?grant_type=client_credentials&app_id=${app_id}&app_secret=${app_secret}`);
  const j = await r.json();
  if (!j.access_token) throw new Error('mp token failed: ' + (j.error_msg || 'unknown'));
  return j.access_token;
}

async function fetchMountedRows(retried = false) {
  const { app_id } = JSON.parse(fs.readFileSync(KS_MP_CREDS, 'utf8'));
  const t = await mpToken();
  const all = [];
  let cursor = '0';
  for (let page = 0; page < 20; page++) {
    const url = `https://open.kuaishou.com/openapi/mp/developer/plc/photo/query?page_size=500&cursor=${cursor}&access_token=${t}&app_id=${app_id}`;
    const j = await (await fetch(url, { signal: AbortSignal.timeout(20000) })).json();
    if (j.result !== 1) {
      const msg = j.error_msg || JSON.stringify(j).slice(0, 160);
      // 缓存的 client_credentials token 有 48h 有效期；过期就清缓存重换一次
      if (!retried && /token|access|expire|过期/i.test(msg)) {
        try { fs.unlinkSync(KS_MP_TOKEN_FILE); } catch {}
        return fetchMountedRows(true);
      }
      throw new Error('plc/photo/query failed: ' + msg);
    }
    const recs = j.data?.records?.plcPhotoDetailList || [];
    all.push(...recs);
    const next = j.data?.next_cursor;
    if (!next || next === '0' || next === cursor || recs.length === 0) break;
    cursor = next;
  }
  const dates = [...new Set(all.map(v => (v.uploadDt || '').slice(0, 10)))].filter(Boolean).sort();
  return { rows: all, latestDt: dates[dates.length - 1] || '' };
}

async function verifyPendingBinds(record) {
  const pending = record.filter(r => r.cardStatus === 'pending_verification' || r.cardStatus === 'bind_failed');
  if (!pending.length) return;
  let data;
  try { data = await fetchMountedRows(); }
  catch (e) {
    // 回查失效必须可见，否则又回到「以为挂了其实没人验证」的老问题
    const today = new Date().toISOString().slice(0, 10);
    let already = false;
    try {
      already = fs.readFileSync(ALERT_FILE, 'utf8').trim().split('\n')
        .some(l => { try { const r = JSON.parse(l); return r.type === 'bind_verify_failed' && r.at?.startsWith(today); } catch { return false; } });
    } catch {}
    if (!already) appendAlert('bind_verify_failed', { error: e.message, hint: '挂卡回查接口不可用，卡片状态无法确认；发布仍会进行，但需人工检查' });
    else log('挂卡回查跳过（今日已告警）：', e.message);
    return;
  }
  log(`挂卡回查：${pending.length} 条待验证 / 挂载明细 ${data.rows.length} 条 / 最新日期 ${data.latestDt}`);
  for (const r of pending) {
    if (!r.photoId) continue;
    const hit = data.rows.find(v => JSON.stringify(v).includes(r.photoId));
    if (hit) {
      r.cardStatus = 'bind_verified';
      r.cardPath = hit.plcMntPath || '';
      r.verifiedAt = new Date().toISOString();
      log(`✅ 挂卡已验证 ${r.date} ${r.photoId} → ${r.cardPath}`);
    } else if (data.latestDt && data.latestDt >= r.date) {
      r.cardStatus = 'bind_missing';
      appendAlert('bind_missing', { date: r.date, photoId: r.photoId, video: r.video, latestMountDt: data.latestDt, hint: '卡片绑定未生效；绑卡不可覆盖，需在快手 App 手动删除视频后重发' });
    } else {
      log(`⏳ 挂卡待验证 ${r.date} ${r.photoId}（明细最新 ${data.latestDt} < 发布日 ${r.date}）`);
    }
  }
  saveRecord(record);
}

// ── 素材准备：自动生成新片，但一律待人工视觉复核 ─────────────────────────────
// ⚠️ coverage_pct 只是 DNA 声明，826/828/758 标称 85/95 实图却擦边。
// 所以脚本绝不自动置 safe:true，必须 --approve-asset 人工看图后才启用。
const CAPTION_TPL = {
  'r890-dongshuangcheng': '瑶池蟠桃熟了，一刮见仙缘 ✨ 男人宝刮刮乐，今天董双成陪你玩～',
  'r891-baihuaxianzi': '花开正好，一刮见惊喜 ✨ 男人宝刮刮乐，今天百花仙子陪你玩～',
  'r787-miaoyu': '雪夜煮茶，一刮见清欢 ✨ 男人宝刮刮乐，今天妙玉陪你玩～',
  'r762-yilin': '心静如水，一刮见惊喜 ✨ 男人宝刮刮乐，今天仪琳陪你玩～',
  'r711-leizu': '一丝一缕，一刮见匠心 ✨ 男人宝刮刮乐，今天嫘祖陪你玩～',
};

function prepareAssets(cfg) {
  if (!fs.existsSync(KENBURNS_BIN)) {
    log('编译 make-kenburns.swift ...');
    const c = spawnSync('swiftc', ['-O', KENBURNS_SRC, '-o', KENBURNS_BIN], { stdio: 'inherit' });
    if (c.status !== 0) throw new Error('swiftc 编译失败');
  }
  const dnaDir = FLYWHEEL_DIR;
  const imgDir = path.join(dnaDir, 'images');
  const vidDir = path.join(dnaDir, 'videos');
  const known = new Set((cfg.assets || []).map(a => a.video));
  const made = [];
  for (const f of fs.readdirSync(dnaDir).filter(x => /^dna-\d+-.+\.json$/.test(x))) {
    const m = f.match(/^dna-(\d+)-(.+)\.json$/);
    const stem = `r${m[1]}-${m[2]}`;
    const img = path.join(imgDir, stem + '.png');
    const video = path.join(vidDir, stem + '-kenburns.mp4');
    if (known.has(video) || !fs.existsSync(img)) continue;
    let dna;
    try { dna = JSON.parse(fs.readFileSync(path.join(dnaDir, f), 'utf8')); } catch { continue; }
    // 只用声明高遮蔽的图做候选，且依然不自动放行
    if (!(Number(dna.coverage_pct) >= 85)) continue;
    if (fs.existsSync(video)) { log('已有视频，跳过生成:', path.basename(video)); }
    else {
      const r = spawnSync(KENBURNS_BIN, [img, video, '6', '30'], { stdio: 'inherit' });
      if (r.status !== 0 || !fs.existsSync(video)) { log('生成失败:', stem); continue; }
    }
    cfg.assets.push({
      video, cover: img,
      caption: CAPTION_TPL[stem] || `一刮见惊喜 ✨ 男人宝刮刮乐，今天换一位古风小姐姐陪你玩～`,
      topics: ['刮刮乐', '男人宝', '古风'],
      safe: false, enabled: false, needsReview: true,
      note: `【自动生成·待人工视觉复核 ${new Date().toISOString().slice(0, 10)}】源 ${stem}.png，dna coverage_pct=${dna.coverage_pct}。⚠️ coverage_pct 不可信（826/828/758 实图擦边），必须看图确认全遮蔽/端正姿态/无露点/AI生成水印后，执行 --approve-asset ${stem}-kenburns.mp4 启用。`,
    });
    made.push(stem);
    if (PREPARE_LIMIT && made.length >= PREPARE_LIMIT) break;
  }
  saveConfig(cfg);
  log(`新生成 ${made.length} 条待复核素材:`, made.join(', ') || '(无)');
  if (made.length) log('下一步：人工看图复核 → node run-promo-video.mjs --approve-asset <basename>');
}

function approveAsset(cfg, name) {
  const a = (cfg.assets || []).find(x => path.basename(x.video) === name);
  if (!a) throw new Error(`找不到素材: ${name}`);
  a.safe = true; a.enabled = true; a.needsReview = false;
  a.visualReview = { at: new Date().toISOString().slice(0, 10), by: 'Owner/manual', result: '全遮蔽、姿态端正、无露点、原创虚构脸、AI生成水印' };
  saveConfig(cfg);
  log('✅ 已启用素材:', name);
}

async function main() {
  const cfg = loadConfig();
  const record = loadRecord();

  if (PREPARE) { prepareAssets(cfg); return; }
  if (APPROVE_ASSET) { approveAsset(cfg, APPROVE_ASSET); return; }
  if (VERIFY_ONLY) { await verifyPendingBinds(record); return; }

  // 每次运行都先回查历史挂卡（包括被 36h 跳过的日子），形成 T+1 闭环
  await verifyPendingBinds(record);

  const state = loadState();
  const now = Date.now();
  if (!DRY_RUN && !FORCE_ONCE && (now - (state.lastPublishedAt || 0)) < MIN_GAP_MS) {
    log(`距上次发布不足 ${MIN_GAP_MS / 3600000}h，跳过（隔天策略）。`);
    return;
  }
  if (FORCE_ONCE && !DRY_RUN) {
    log(`--force-once：本次显式绕过 36h 控频（距上次 ${((now - (state.lastPublishedAt || 0)) / 3600000).toFixed(1)}h）。`);
  }

  const a = pickAsset(cfg, record);
  if (!a) {
    const used = [...new Set(record.map(r => path.basename(r.video || '')))];
    appendAlert('no_fresh_asset', {
      hint: '所有 safe/enabled 素材都已发布过。已 fail-closed 停发，绝不复用旧素材。',
      used, action: 'node run-promo-video.mjs --prepare-assets → 人工看图复核 → --approve-asset',
    });
    console.error('[promo] ERROR 没有未发布过的新素材，今日停发（不重复发）。');
    process.exit(2);
  }
  const video = path.isAbsolute(a.video) ? a.video : path.resolve(__dirname, a.video);
  if (!fs.existsSync(video)) { console.error('[promo] 视频不存在:', video); process.exit(1); }

  const env = { ...process.env, KS_VIDEO: video, KS_CAPTION: a.caption, KS_TOPICS: (a.topics || []).join(',') };
  if (a.cover) env.KS_COVER = path.isAbsolute(a.cover) ? a.cover : path.resolve(__dirname, a.cover);
  const mini = cfg.miniApp || {};
  let miniNote = '(不挂小程序卡片)';
  if (mini.enabled) {
    const card = await validateMiniPath(mini);
    env.KS_MINI_APP_ID = mini.appId; env.KS_MINI_PATH = mini.path;
    if (mini.title) env.KS_MINI_TITLE = mini.title;
    miniNote = `挂卡片 path=${mini.path} (id=${card.id} 落地页 HTTP ${card.httpStatus} / 历史进入 ${card.enter} 次 / 最近在线 ${card.lastMounted})`;
  }

  if (DRY_RUN) {
    const tk = await checkToken();
    const used = [...new Set(record.map(r => path.basename(r.video || '')))];
    log('DRY-RUN 计划：');
    log('  video :', video);
    log('  caption:', a.caption.replace(/\n/g, ' / '));
    log('  topics:', (a.topics || []).join(','));
    log('  card  :', miniNote);
    log('  已发过(已排除):', used.join(', ') || '(无)');
    log('  token :', tk.ok ? '有效' : (tk.expired ? '已过期需 refresh/重授权' : '检查失败 ' + (tk.error || '')));
    return;
  }

  log('发布：', path.basename(video));
  const resultFile = path.join(STATE_DIR, `publish-result-${process.pid}.json`);
  try { fs.unlinkSync(resultFile); } catch {}
  env.KS_RESULT_FILE = resultFile;
  const res = spawnSync(NODE, [PUBLISH_MJS], { env, stdio: 'inherit' });
  let pr = {};
  try { pr = JSON.parse(fs.readFileSync(resultFile, 'utf-8')); } catch {}
  try { fs.unlinkSync(resultFile); } catch {}

  // 只要视频真的发出去了（有 photoId），就必须写记录 + 写 state，防止重发同一素材。
  if (pr.photoId) {
    record.push({
      date: new Date().toISOString().slice(0, 10),
      video: path.basename(video), caption: a.caption,
      card: mini.enabled ? miniNote : 'none',
      photoId: pr.photoId,
      cardStatus: mini.enabled ? (pr.bindOk ? 'pending_verification' : 'bind_failed') : 'none',
      bindResult: pr.bindResult, videoReady: pr.videoReady,
    });
    saveRecord(record);
    saveState({ lastIndex: 0, lastAsset: path.basename(video), lastPublishedAt: now });
    log('已记录发布：', RECORD_FILE);
  }

  if (mini.enabled && !pr.bindOk) {
    appendAlert('bind_failed', { photoId: pr.photoId || null, video: path.basename(video), bindResult: pr.bindResult, hint: '视频已发出但卡片绑定失败；绑卡不可覆盖，需人工在快手 App 删除后重发，禁止脚本自动重发' });
    console.error('[promo] ERROR 视频已发布但小程序卡片绑定失败，已记录 photoId 防止重发，需人工处理。');
    process.exit(3);
  }
  if (res.status !== 0) { console.error('[promo] publish.mjs 退出码', res.status); process.exit(res.status || 1); }
  if (mini.enabled) log('卡片状态：pending_verification（明日回查快手挂载明细确认，不再凭 bind result=1 宣称已挂载）');
}

main().catch(e => { console.error('[promo] ERROR', e.message); process.exit(1); });
