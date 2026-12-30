/**
 * 达人数据积累飞轮 (Talent Pool Accumulator)
 * ============================================
 * 每天运行：拉取快手小程序挂载明细(全量) → 每日快照存档 → 合并进达人主库 → 生成日报
 *
 * 飞轮四要素（Yingjie 规范）：
 *   - 目标：持续积累有真实挂载/转化记录的达人资产，供定向任务/泛内容工具复用
 *   - 指标：主库达人数、活跃达人、有转化达人、今日新增、转化升级
 *   - 调参：talent-pool.config.json（阈值/垂类关键词/自有号名单）
 *   - 报告：每日 .automation/talent-pool/daily/YYYY-MM-DD.md
 *
 * 数据链路：
 *   nanrenbao-page-usage.mjs --days 3 --no-fetch 拉取全量 → 覆盖 ks-mp-mounted-videos.json
 *   本脚本：先按日存档快照 → 读全量快照 → merge 主库（指标取峰值防API回退）→ 日报
 *
 * 主库(git跟踪): .automation/talent-pool/talent-pool.json
 * 日报:          .automation/talent-pool/daily/YYYY-MM-DD.md
 * 快照(git忽略):  .automation/talent-pool/snapshots/YYYY-MM-DD.json (保留90天)
 *
 * 用法:
 *   node talent-pool-accumulate.mjs            # 完整：拉取+存档+合并+日报
 *   node talent-pool-accumulate.mjs --no-fetch # 跳过拉取，用现有快照（调试）
 */
import fs from 'fs';
import path from 'path';

const HOME = process.env.HOME;
const BASE = path.join(HOME, 'LetMeTryAI');
const POOL_DIR = path.join(BASE, '.automation/talent-pool');
const POOL_FILE = path.join(POOL_DIR, 'talent-pool.json');
const CONFIG_FILE = path.join(POOL_DIR, 'talent-pool.config.json');
const SNAPSHOT_SRC = path.join(BASE, '.automation/reports/ks-mp-mounted-videos.json');
const PAGE_USAGE = path.join(BASE, 'ai/skills/core/nanrenbao-page-usage/scripts/nanrenbao-page-usage.mjs');
const NO_FETCH = process.argv.includes('--no-fetch');
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

fs.mkdirSync(POOL_DIR, { recursive: true });
fs.mkdirSync(path.join(POOL_DIR, 'daily'), { recursive: true });
fs.mkdirSync(path.join(POOL_DIR, 'snapshots'), { recursive: true });

// ── 调参配置 ────────────────────────────────────────────────────────────────
const DEFAULT_CONFIG = {
  sMinEnters: 5,        // S级：进入≥N 且近期活跃
  aMinEnters: 5,        // A级：进入≥N（较早）或挂过房贷
  activeWindowDays: 30, // 近期活跃窗口
  snapshotKeepDays: 90,
  ownAccounts: ['试试看', '男人宝', '让孩子爱上博物馆', 'letmetry', '贾老板'],
  cats: [
    ['壁纸写真', '壁纸|写真|美女|女神|身材|颜值|气质|御姐|泳装|比基尼|性感|美图|小姐姐|腿照|旗袍|诱惑|丰满|清纯|车模|模特'],
    ['影视短剧', '影视|追剧|短剧|好剧|电视剧|电影|片段|西游|倚天|聊斋|漫剧|小说|动漫|国漫|斗破|琅琊|庆余年'],
    ['短视频变现号', '短视频变现|磁力万合|快成长|光合计划|激励计划|火力计划|变现|开屏广告|金币|活跃账号'],
    ['情感文案', '情感|伤感|余生|内心|心态|放下|温柔|心事|孤独|人生|语录|文案|治愈|走心|释怀'],
    ['戏曲曲艺', '秦腔|戏曲|京剧|豫剧|曲艺|伴奏|相声|评书'],
    ['音乐', '音乐|歌曲|唱歌|演唱|music|音乐计划'],
    ['育儿亲子', '带娃|萌娃|亲子|宝宝|孩子|小龙|童年'],
    ['游戏', '游戏|赛车|手游|网游|电竞'],
    ['体育', '体育|篮球|足球|nba|男篮|世界杯'],
    ['风景生活', '风景|夜景|旅游|旅行|生活|美食|做饭|宠物|萌宠'],
  ],
};
function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) { fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2)); return DEFAULT_CONFIG; }
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; }
  catch { return DEFAULT_CONFIG; }
}
const CFG = loadConfig();

function catOf(titles) {
  const s = titles.join(' ');
  for (const [name, re] of CFG.cats) if (new RegExp(re, 'i').test(s)) return name;
  return s.trim() ? '其他' : '无标题';
}
function addDays(d, n) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
function nameOf(pool, id) { return pool.talents[id]?.name || id; }

// ── 1. 拉取全量快照 ─────────────────────────────────────────────────────────
if (!NO_FETCH) {
  console.log('[1] 拉取挂载明细（全量）...');
  const { execFileSync } = await import('child_process');
  try {
    const out = execFileSync(process.execPath, [PAGE_USAGE, '--days', '3'], {
      cwd: BASE, stdio: 'pipe', timeout: 180000, encoding: 'utf8',
    });
    console.log('[1] ' + (out.match(/拉取挂载视频:[^\n]+/) || ['拉取完成'])[0]);
  } catch (e) {
    console.error('[1] 拉取失败，沿用现有快照: ' + String(e.stderr || e.message).slice(0, 180));
  }
} else {
  console.log('[1] --no-fetch：沿用现有快照');
}

// ── 2. 存档 + 读取 ──────────────────────────────────────────────────────────
const rows = JSON.parse(fs.readFileSync(SNAPSHOT_SRC, 'utf8'));
const videoRows = Array.isArray(rows) ? rows : (rows.videos || Object.values(rows)[0]);
fs.writeFileSync(path.join(POOL_DIR, 'snapshots', TODAY + '.json'), JSON.stringify(videoRows, null, 1));
const cutoff = addDays(TODAY, -CFG.snapshotKeepDays);
fs.readdirSync(path.join(POOL_DIR, 'snapshots')).filter(f => f.endsWith('.json') && f.slice(0, 10) < cutoff)
  .forEach(f => fs.unlinkSync(path.join(POOL_DIR, 'snapshots', f)));
console.log(`[2] 快照 ${videoRows.length} 条已存档`);

// ── 3. 合并主库 ─────────────────────────────────────────────────────────────
let pool;
try { pool = JSON.parse(fs.readFileSync(POOL_FILE, 'utf8')); }
catch { pool = { meta: { created: TODAY, lastRun: '', runs: 0 }, talents: {} }; }

const changes = { newTalents: [], upgraded: [], totalRows: videoRows.length };
const todayMap = {};
for (const x of videoRows) {
  if (!x.openId) continue;
  const a = todayMap[x.openId] || (todayMap[x.openId] = {
    name: '', videos: 0, plays: 0, enters: 0, clicks: 0, shows: 0, fans: 0, mortgage: 0, titles: [], date: '',
  });
  if (x.authorName) a.name = x.authorName;
  a.videos++; a.plays += x.displayPlayCnt || 0; a.enters += x.plcClickEnterCnt || 0;
  a.clicks += x.plcClickCnt || 0; a.shows += x.plcShowCnt || 0;
  a.fans = Math.max(a.fans, x.accuDisplayFansUserNum || 0);
  if ((x.plcMntPath || '').includes('mortgage')) a.mortgage++;
  if (x.photoTitle) a.titles.push(String(x.photoTitle).replace(/#/g, '').trim().slice(0, 60));
  if ((x.uploadDt || '') > a.date) a.date = x.uploadDt;
}

for (const [id, t] of Object.entries(todayMap)) {
  const prev = pool.talents[id];
  if (!prev) {
    pool.talents[id] = {
      openId: id, name: t.name, firstSeen: t.date, lastSeen: t.date,
      totalVideos: t.videos, totalPlays: t.plays, totalEnters: t.enters,
      totalClicks: t.clicks, totalShows: t.shows, peakFans: t.fans,
      mortgageVideos: t.mortgage, cat: catOf(t.titles), titles: t.titles.slice(0, 5),
      daysSeen: [TODAY], uid: '', uidSource: '', notes: '',
    };
    changes.newTalents.push(id);
  } else {
    const before = prev.totalEnters;
    // API 返回全量历史，指标取最大值（防平台数据回退导致累计倒退）
    prev.name = t.name || prev.name;
    if (t.date > prev.lastSeen) prev.lastSeen = t.date;
    prev.totalVideos = Math.max(prev.totalVideos, t.videos);
    prev.totalPlays = Math.max(prev.totalPlays, t.plays);
    prev.totalEnters = Math.max(prev.totalEnters, t.enters);
    prev.totalClicks = Math.max(prev.totalClicks, t.clicks);
    prev.totalShows = Math.max(prev.totalShows, t.shows);
    prev.peakFans = Math.max(prev.peakFans, t.fans);
    prev.mortgageVideos = Math.max(prev.mortgageVideos, t.mortgage);
    if (t.titles.length) prev.titles = t.titles.slice(0, 5);
    if (!prev.daysSeen.includes(TODAY)) prev.daysSeen.push(TODAY);
    if (prev.totalEnters > before) changes.upgraded.push(id);
  }
  const a = pool.talents[id];
  a.own = CFG.ownAccounts.some(k => a.name.includes(k));
  a.ctr = a.totalPlays ? +(a.totalEnters / a.totalPlays * 100).toFixed(3) : 0;
  const recent = a.lastSeen >= addDays(TODAY, -CFG.activeWindowDays);
  a.tier = a.own ? '自有号'
    : (a.totalEnters >= CFG.sMinEnters && recent) ? 'S'
    : (a.totalEnters >= CFG.aMinEnters || a.mortgageVideos > 0) ? 'A'
    : a.totalEnters >= 1 ? 'B' : 'C';
}
pool.meta.lastRun = TODAY;
pool.meta.runs = (pool.meta.runs || 0) + 1;
fs.writeFileSync(POOL_FILE, JSON.stringify(pool, null, 1));

// ── 4. 日报 ─────────────────────────────────────────────────────────────────
const T = Object.values(pool.talents);
const tier = t => T.filter(a => a.tier === t).length;
const lines = [
  `# [B1 · 底座] 达人数据积累日报 · ${TODAY}`,
  '',
  `> 第 ${pool.meta.runs} 次运行 · 主库累计 ${T.length} 达人`,
  '',
  '## 飞轮健康度',
  '',
  '| 指标 | 数值 |',
  '|---|---|',
  `| 主库达人总数 | ${T.length} |`,
  `| 今日快照达人 | ${Object.keys(todayMap).length} |`,
  `| 今日新增达人 | ${changes.newTalents.length} |`,
  `| 有转化达人（进入>0） | ${T.filter(a => a.totalEnters > 0).length} |`,
  `| 累计进入次数 | ${T.reduce((s, a) => s + a.totalEnters, 0)} |`,
  `| S/A/B/C/自有 | ${tier('S')} / ${tier('A')} / ${tier('B')} / ${tier('C')} / ${tier('自有号')} |`,
  '',
  '## 今日变化',
  '',
  `新增 ${changes.newTalents.length} 个${changes.newTalents.length ? '：' + changes.newTalents.slice(0, 10).map(id => nameOf(pool, id)).join('、') : ''}`,
  '',
  `转化升级 ${changes.upgraded.length} 个${changes.upgraded.length ? '：' + changes.upgraded.slice(0, 10).map(id => nameOf(pool, id)).join('、') : ''}`,
  '',
  '## S 级达人（优先触达候选）',
  '',
  '| 昵称 | 粉丝 | 视频 | 进入 | 进播率 | 垂类 | 最近活跃 |',
  '|---|---|---|---|---|---|---|',
  ...T.filter(a => a.tier === 'S').sort((a, b) => b.totalEnters - a.totalEnters)
    .map(a => `| ${a.name} | ${a.peakFans} | ${a.totalVideos} | ${a.totalEnters} | ${a.ctr}% | ${a.cat} | ${a.lastSeen} |`),
  '',
  // B1 加强：活跃度衰减预警 —— S/A 级但超过 30 天无新挂载，投放前先看谁已沉默
  '## ⚠️ 流失预警（S/A 级久未活跃）',
  '',
  '| 昵称 | 等级 | 粉丝 | 进入 | 垂类 | 沉默天数 | 最近活跃 |',
  '|---|---|---:|---:|---|---:|---|',
  ...T.filter(a => (a.tier === 'S' || a.tier === 'A') && a.lastSeen < addDays(TODAY, -CFG.activeWindowDays))
    .sort((a, b) => b.totalEnters - a.totalEnters).slice(0, 15)
    .map(a => `| ${a.name} | ${a.tier} | ${a.peakFans} | ${a.totalEnters} | ${a.cat} | ${Math.floor((Date.now() - new Date(a.lastSeen + 'T00:00:00Z').getTime()) / 86400000)} | ${a.lastSeen} |`),
  '',
  '---',
  '',
  '> ⚠️ UID 缺口：openId 非 uid，无法直接用于「指定达人」任务；OpenAPI 无 @/私信接口。',
  '> 本飞轮目标 = 持续积累达人资产；uid 获取待单独解决。',
];
const dailyFile = path.join(POOL_DIR, 'daily', TODAY + '.md');
fs.writeFileSync(dailyFile, lines.join('\n'));
console.log(`[3] 主库 ${T.length} 达人 · 日报: ${dailyFile}`);
console.log(`[✓] 新增 ${changes.newTalents.length} / 升级 ${changes.upgraded.length}`);

// ── 邮件可视副本（B1 · 底座）：走 Vault SMTP，仅发 CEO 本人，带幂等标记 ──
// 2026-12-22 Owner 授权：B 系列日报每天发邮箱，标题带 [Bn · 底座] 标签。
// 注意：--no-fetch 调试重跑不重复发信（幂等标记挡住）。
const B1_MAIL_MARK = '<!-- B1_MAIL_SENT -->';
const dailyText = fs.readFileSync(dailyFile, 'utf8');
if (!dailyText.includes(B1_MAIL_MARK)) {
  try {
    const { createRequire } = await import('module');
    const req = createRequire(import.meta.url);
    const { sendViaVault } = req('/Users/jak/LetMeTryAI/.harness/scripts/lib/smtp-mail.cjs');
    const { buildReportHtml } = req('/Users/jak/LetMeTryAI/.harness/scripts/lib/md-to-html.cjs');
    const info = await sendViaVault({
      to: 'jackandking@163.com',
      subject: `[B1 · 底座] 达人数据积累日报 ${TODAY} · 主库 ${T.length} / 今日 +${changes.newTalents.length}`,
      text: [
        `B1（F2）达人数据积累日报 · ${TODAY}`,
        '可靠性底座：纯本地脚本，无本地登录态依赖',
        '', dailyText, '',
        '—— 可视副本，仅发 Yingjie 本人。',
      ].join('\n'),
      html: buildReportHtml({
        badge: 'B1 · 底座', badgeColor: '#0f766e',
        title: '达人数据积累日报',
        subtitle: `${TODAY} · 主库 ${T.length} / 今日 +${changes.newTalents.length} · 纯本地脚本，无本地登录态依赖`,
        alerts: [{ text: '⚠️ UID 缺口：openId 非 uid，无法直接用于「指定达人」任务；OpenAPI 无 @/私信接口——能筛人，暂不能触达人。', level: 'warn' }],
        bodyMd: dailyText,
        source: dailyFile,
      }),
      fromName: 'B1·达人库底座（F2）',
    });
    console.log(`[邮件] OK (${info.user || 'smtp'} → jackandking@163.com)`);
    try { fs.appendFileSync(dailyFile, `${B1_MAIL_MARK}\n`); } catch {}
  } catch (e) {
    console.error(`[邮件] 失败（不影响主闭环）: ${e.message}`);
    try { fs.appendFileSync(dailyFile, `\n- [B1 邮件异常] ${e.message}\n`); } catch {}
  }
}
