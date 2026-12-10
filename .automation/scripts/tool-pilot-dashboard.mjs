#!/usr/bin/env node
/**
 * 工具飞轮试点看板：按 H5 target 维度统计挂载→播放→进入 CTR，
 * 并带上小程序整体广告 ecpm 作为上下文（广告收入接口暂无页面维度）。
 *
 * 只读：读本地快照 + 最新广告收入 JSON，写本报告，不调任何写接口。
 * 用法：node tool-pilot-dashboard.mjs
 * 环境变量：KS_SNAPSHOT / TOOL_TARGET / REPORT_DIR / CTR_GATE
 */
import fs from 'fs';
import path from 'path';

const SNAPSHOT = process.env.KS_SNAPSHOT || '/Users/jak/LetMeTryAI/.automation/reports/ks-mp-mounted-videos.json';
const TARGET = process.env.TOOL_TARGET || 'tools/mortgage-calculator';
const REPORT_DIR = process.env.REPORT_DIR || '/Users/jak/LetMeTryAI/.automation/reports';
const CTR_GATE = Number(process.env.CTR_GATE || 0.005); // 0.5%

const rows = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));
const matched = rows.filter(r => String(r.plcMntPath || '').includes(TARGET));

const byDate = new Map();
for (const r of matched) {
  const d = r.uploadDt || 'unknown';
  const o = byDate.get(d) || { mounts: 0, authors: new Set(), plays: 0, clicks: 0, enters: 0 };
  o.mounts++;
  o.authors.add(r.authorName);
  o.plays += Number(r.displayPlayCnt || r.plcShowCnt || 0);
  o.clicks += Number(r.plcClickCnt || 0);
  o.enters += Number(r.plcClickEnterCnt || 0);
  byDate.set(d, o);
}
const dates = [...byDate.keys()].sort();
const total = dates.reduce((a, d) => {
  const o = byDate.get(d);
  a.mounts += o.mounts; a.plays += o.plays; a.clicks += o.clicks; a.enters += o.enters;
  return a;
}, { mounts: 0, plays: 0, clicks: 0, enters: 0 });
const ctr = total.plays ? total.enters / total.plays : 0;

// 最新广告收入报告（整体口径，仅作上下文）
const adFiles = fs.readdirSync(REPORT_DIR)
  .filter(f => /^ks-ad-revenue-\d{8}\.json$/.test(f)).sort();
let ad = null;
if (adFiles.length) {
  const j = JSON.parse(fs.readFileSync(path.join(REPORT_DIR, adFiles[adFiles.length - 1]), 'utf8'));
  ad = (j.windows || []).find(w => w.days === 7) || null;
}

const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const mdPath = path.join(REPORT_DIR, `tool-pilot-dashboard-${today}.md`);
const csvPath = path.join(REPORT_DIR, 'tool-pilot-daily.csv');

const lines = [
  `# 工具飞轮试点看板 · ${TARGET}`,
  '',
  `生成时间：${new Date().toISOString()}`,
  '',
  '## 分母核对（必读）',
  '',
  `- 快照挂载视频总量：${rows.length} 条`,
  `- 命中本工具：${matched.length} 条（占比 ${(matched.length / rows.length * 100).toFixed(2)}%）`,
  `- 快照日期范围：${rows.reduce((a, r) => { const d = r.uploadDt || ''; return d < a || !a ? d : a; }, '')} ~ ${rows.reduce((a, r) => { const d = r.uploadDt || ''; return d > a ? d : a; }, '')}`,
  '',
  '## 按挂载日',
  '',
  '| 日期 | 挂载 | 达人 | 播放 | 点击 | 进入 | 进/播 |',
  '|---|---:|---:|---:|---:|---:|---:|',
  ...dates.map(d => {
    const o = byDate.get(d);
    return `| ${d} | ${o.mounts} | ${o.authors.size} | ${o.plays} | ${o.clicks} | ${o.enters} | ${o.plays ? (o.enters / o.plays * 100).toFixed(3) : '0.000'}% |`;
  }),
  '',
  `合计：挂载 ${total.mounts} 条，播放 ${total.plays}，进入 ${total.enters}，进/播 **${(ctr * 100).toFixed(3)}%**。`,
  '',
  '## 小程序整体广告（近 7 天，仅上下文）',
  '',
  ad ? `- 收入 ¥${ad.revenue} · 曝光 ${ad.impressions} · ecpm ¥${ad.ecpm} · 拉取 ${ad.pulls}` : '- 暂无广告收入报告',
  '- 注意：广告接口无 H5 页面维度，本工具的单页收入需用「进入数 × 整体 ecpm × 人均广告数」粗估，不可当结算口径。',
  '',
  '## 放量判定',
  '',
  `- 门槛：进/播 ≥ ${(CTR_GATE * 100).toFixed(1)}%`,
  `- 结论：**${ctr >= CTR_GATE ? 'PASS，可放量发任务' : 'FAIL，先改锚点文案/视频脚本，不要急着加工具'}**`,
  '',
  '达标前不要扩大任务量；未达标时优先检查视频是否把完整结果直接放出来了（那会消灭点击动机）。',
  ''
].join('\n');

fs.writeFileSync(mdPath, lines);
if (!fs.existsSync(csvPath)) fs.writeFileSync(csvPath, 'date,target,mounts,plays,enters,ctr,gateway,overall_ecpm\n');
fs.appendFileSync(csvPath, `${today},${TARGET},${total.mounts},${total.plays},${total.enters},${ctr.toFixed(5)},${ctr >= CTR_GATE ? 'PASS' : 'FAIL'},${ad ? ad.ecpm : ''}\n`);

console.log(lines.split('\n').filter(l => l.includes('合计') || l.includes('结论') || l.includes('命中本工具')).join('\n'));
console.log(`\n报告：${mdPath}`);
