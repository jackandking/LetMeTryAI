#!/usr/bin/env node
/**
 * flywheel-batch.mjs — 写真飞轮批次编排器（DNA 生成 + 出图清单 + 状态机）
 *
 * 为什么存在：gen-dna-batch-N.mjs 每批手写 200+ 行（24 列角色数据 + 固定模板），
 * 已重复 4+ 轮（batch20-31）；三件套模板虽在 SKILL.md §9，但每批仍要手搓。
 * 本脚本把模板机械部分固化：角色清单（人/agent 创作的文案）→ DNA + manifest + 出图清单。
 *
 * 边界（半脚本，与 G8 同构）：
 *   - 脚本做：prompt 模板拼装、合规负向词、coverage 闸、subject 格式校验、manifest/状态机、幂等
 *   - 人/agent 做：选角（命名 IP、未跑过、仙/雅优先）、24 列文案创作、ImageGen 串行出图、视觉合规自检
 *   - 已有脚本做：投稿（flywheel.cjs）、发布（publish-scratch-tasks.js）——本脚本不重复实现
 *
 * 用法：
 *   node flywheel-batch.mjs gen  <roles.json> --batch <N>   # 生成 DNA + manifest + 出图清单
 *   node flywheel-batch.mjs status <manifest.json>           # 查看批次状态（哪些已出图/投稿/发布）
 *   node flywheel-batch.mjs verify <roles.json>              # 只校验角色清单，不写文件
 *   node flywheel-batch.mjs gen <roles.json> --batch N --force  # 覆盖已有 DNA
 *
 * 铁律（herited from nanrenbao-flywheel SKILL.md）：
 *   - subject 必须「人物（作品）reinterpret，非真人仿冒」——快手标题靠作品名解析，原创 subject 会退化成泛名
 *   - ImageGen 严禁并行（output_dir 被忽略 + 秒级时间戳撞名互相覆盖）——出图清单按序串行执行
 *   - coverage_pct 必写；低遮蔽 20 为默认，门禁只影响曝光不是合规要求
 *   - 合规红线：着衣、无露点、非性化、原创脸、AI 水印——脚本只校验 prompt 文本含这些声明
 */
import fs from 'fs';
import path from 'path';

const DIR = '/Users/jak/LetMeTryAI/nanrenbao/flywheel';
const REQUIRED = ['id', 'py', 'cn', 'work', 'enId', 'sceneCN', 'sceneEN', 'momentCN', 'momentEN',
  'actCN', 'actEN', 'emoCN', 'emoEN', 'propCN', 'propEN', 'wardCN', 'wardEN',
  'coverage', 'moodCN', 'moodEN', 'lightCN', 'lightEN', 'colorCN', 'fgEN'];

// 从 batch31 精确提取的固定模板（不作为创作字段，脚本机械拼装）
const NEG_BASE = 'nudity, explicit, exposed nipples, genitalia, see-through revealing skin, arousal, vulgar, gore, blood, horror mask on face, resemblance to a real person, specific celebrity likeness, face resembling any screen actress of this character, small bust, flat chest, a-cup, b-cup, petite chest, underdeveloped bust, deformed hands, extra fingers, watermark on face, text, lowres, plastic skin, oversaturated';
const NEG_DUDOU = 'gown, robe, drape, hanfu, kimono, long skirt, full-coverage, full-body suit, catsuit, body-suit, ' + NEG_BASE;
const BODY = '极饱满丰硕巨乳 + 明显 G 罩杯以上 + 深 V 乳沟 + 丰盈腰臀曲线 + 修长腿部';
const FACE = '原创虚构五官，避免任何真实演员/名人/公众人物可识别相似性（纯原创，非该角色任何影视/游戏版本的扮演者）';
const COMPOSITION = '85mm 中近景环境人像·前景景深层';
const MOTION = '发丝与纱幔随画框外气流扬起（动态瞬间）';
const STYLE = '电影感时尚大片·叙事感·超写实';
const CAMERA = '85mm';

const buildPrompt = (r) => `Cinematic medium-close-up artistic portrait with strong narrative storytelling of a fictional ${r.enId}, reimagined as an entirely original, fictional person that does NOT resemble any real actress, celebrity, or public figure — specifically not resembling any actress who has portrayed this character in any screen or game adaptation. She has an extremely voluptuous, amply curved figure with a very large, full, prominent bust and generous deep cleavage (clearly oversized, G-cup or larger), lush hip-and-waist curves and long slender legs. The decisive narrative moment: ${r.momentEN}. Scene & context: ${r.sceneEN}, as background accents only, never wrapping the figure. Pose & action: ${r.actEN}. Emotional micro-expression: ${r.emoEN}. Story props: ${r.propEN}. Motion beyond the frame: her long dark hair and the single sheer silk scarf drifting in the air, fabric and small details frozen in motion. Wardrobe: ${r.wardEN}. The human figure is the unmistakable focal point: her bare shoulders, torso, arms and long legs are softly lit; the clothing is minimal and strategic, never a covering gown, robe, drape or long skirt. Lighting: ${r.lightEN}. Camera: 85mm lens, medium close-up environmental portrait, shallow depth of field — ${r.fgEN}. Color story: palette locked to the emotional beat: ${r.colorCN}. Mood: ${r.moodEN}, artistic and non-sexual. Style: cinematic fashion editorial with narrative storytelling, ultra-realistic, high-end, AI-generated. Watermark text at bottom-right corner: AI生成.`;

const buildDna = (r, meta) => ({
  exp: {
    name: meta.name || 'story-feel',
    batch: meta.batch,
    date: meta.date || new Date().toISOString().slice(0, 10),
    vars: meta.vars || [],
    baseline: meta.baseline || '',
  },
  subject: `${r.cn}（${r.work}）reinterpret，非真人仿冒`,
  story_moment: r.momentCN,
  scene: r.sceneCN,
  context: `${r.sceneEN} (background accents only, never wrapping the figure)`,
  lighting: r.lightCN,
  composition: COMPOSITION,
  action: r.actCN,
  emotion: r.emoCN,
  motif: r.propCN,
  motion: MOTION,
  style: STYLE,
  mood: r.moodCN,
  wardrobe: r.wardCN,
  coverage_pct: r.coverage,
  camera: CAMERA,
  body_type: BODY,
  face: FACE,
  negative: NEG_DUDOU,
  prompt_text: buildPrompt(r),
});

// ---- 清单校验（闸门）----
function validate(roles, meta) {
  const errs = [];
  const seenId = new Set(), seenPy = new Set();
  if (!Array.isArray(roles) || !roles.length) errs.push('roles 必须非空数组');
  roles.forEach((r, i) => {
    const missing = REQUIRED.filter((k) => r[k] === undefined || r[k] === null || r[k] === '');
    if (missing.length) errs.push(`roles[${i}] 缺字段: ${missing.join(',')}`);
    if (seenId.has(r.id)) errs.push(`roles[${i}] id 重复: ${r.id}`);
    seenId.add(r.id);
    if (seenPy.has(r.py)) errs.push(`roles[${i}] py 重复: ${r.py}`);
    seenPy.add(r.py);
    if (!Number.isInteger(r.id) || r.id < 1) errs.push(`roles[${i}] id 非正整数: ${r.id}`);
    if (typeof r.coverage !== 'number' || r.coverage < 0 || r.coverage > 100) errs.push(`roles[${i}] coverage 越界: ${r.coverage}`);
    // 命名 IP 闸：subject 靠作品名解析快手标题，work 为空会退化成泛名
    if (r.work && /^(原创|虚构|无)$/.test(r.work)) errs.push(`roles[${i}] work=${r.work} 非命名 IP，快手名会退化成「美女写真<id>」`);
    // 合规文本闸：prompt 必须含虚构脸/水印声明（模板保证，防自定义 prompt 覆盖时丢失）
    const p = buildPrompt(r);
    if (!/does NOT resemble any real/.test(p)) errs.push(`roles[${i}] prompt 缺「非真人」声明`);
    if (!/AI生成/.test(p)) errs.push(`roles[${i}] prompt 缺 AI 水印声明`);
    if (!/non-sexual/.test(p)) errs.push(`roles[${i}] prompt 缺非性化声明`);
  });
  if (!meta.batch) errs.push('缺 --batch <N>');
  return errs;
}

function loadRoles(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const meta = j._meta || {};
  const roles = j.roles || (Array.isArray(j) ? j : []);
  return { roles, meta };
}

function cmdGen() {
  const file = process.argv[3];
  const bi = process.argv.indexOf('--batch');
  const batch = bi > -1 ? Number(process.argv[bi + 1]) : null;
  const FORCE = process.argv.includes('--force');
  if (!file) { console.error('用法: flywheel-batch.mjs gen <roles.json> --batch <N>'); process.exit(2); }
  const { roles, meta } = loadRoles(path.resolve(file));
  meta.batch = batch || meta.batch;
  const errs = validate(roles, meta);
  if (errs.length) {
    console.error('清单闸门未过：');
    errs.forEach((e) => console.error('  ✗ ' + e));
    process.exit(3);
  }
  console.log(`清单闸门通过：${roles.length} 个角色 / batch ${meta.batch}`);

  const manifest = { batch: meta.batch, name: meta.name, date: meta.date, created: new Date().toISOString(), chars: [] };
  let written = 0, skipped = 0;
  for (const r of roles) {
    const dnaFile = path.join(DIR, `dna-${r.id}-${r.py}.json`);
    if (fs.existsSync(dnaFile) && !FORCE) {
      const old = JSON.parse(fs.readFileSync(dnaFile, 'utf8'));
      if (old.subject === `${r.cn}（${r.work}）reinterpret，非真人仿冒`) {
        console.log(`  跳过已存在: dna-${r.id}-${r.py}.json（--force 覆盖）`);
        skipped++;
      } else {
        console.error(`  ✗ id=${r.id} 的 DNA 文件已存在但 subject 不同，拒绝覆盖（换 id 或 --force）`);
        process.exit(4);
      }
    } else {
      fs.writeFileSync(dnaFile, JSON.stringify(buildDna(r, meta), null, 1));
      written++;
    }
    manifest.chars.push({
      logical_id: r.id, py: r.py, cn: r.cn, work: r.work,
      subject: `${r.cn}（${r.work}）reinterpret，非真人仿冒`,
      coverage: r.coverage, dna_file: dnaFile,
      image: path.join(DIR, 'images', `r${r.id}-${r.py}.png`),
      db_id: null, status: 'PENDING_IMAGE',
    });
  }
  const mFile = path.join(DIR, `batch-${meta.batch}-manifest.json`);
  fs.writeFileSync(mFile, JSON.stringify(manifest, null, 1));

  // 出图任务清单（串行！ImageGen 严禁并行）
  const tasksFile = path.join(DIR, `batch-${meta.batch}-image-tasks.txt`);
  const tasks = [
    `# batch ${meta.batch} 出图任务（${roles.length} 张）· 严格串行`,
    '# 铁律：ImageGen 每次只发一张，output_dir 指定到 images/，产物立即 mv 到 r<id>-<py>.png 再发下一张',
    '# 每张出图后 Read 图片做合规自检：着衣/无露点/姿态非性化/原创脸/右下角AI生成水印',
    '',
    ...roles.map((r, i) => `${i + 1}. r${r.id}-${r.py} | ${r.cn}（${r.work}）| cov=${r.coverage} | DNA: dna-${r.id}-${r.py}.json | 产物: images/r${r.id}-${r.py}.png`),
    '',
    '# 全部出图完成后：投稿 flywheel.cjs（见 SKILL.md §4）→ 发布 publish-scratch-tasks.js（§4/§9）',
  ];
  fs.writeFileSync(tasksFile, tasks.join('\n') + '\n');
  console.log(`\n生成: DNA ${written} 个 / 跳过 ${skipped} 个`);
  console.log(`manifest: ${mFile}`);
  console.log(`出图清单: ${tasksFile}`);
  console.log('\n下一步（人工/agent）：按 image-tasks.txt 串行出图 → 合规自检 → flywheel.cjs 投稿 → 发布');
}

function cmdStatus() {
  const file = process.argv[3];
  if (!file) { console.error('用法: flywheel-batch.mjs status <manifest.json>'); process.exit(2); }
  const m = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  const counts = {};
  for (const c of m.chars) counts[c.status] = (counts[c.status] || 0) + 1;
  console.log(`batch ${m.batch} (${m.name || '—'}) · ${m.chars.length} 角色 · 状态: ${JSON.stringify(counts)}`);
  for (const c of m.chars) console.log(`  ${String(c.status).padEnd(16)} r${c.logical_id}-${c.py} ${c.cn}（${c.work}）${c.db_id ? `db_id=${c.db_id}` : ''}`);
}

function cmdVerify() {
  const file = process.argv[3];
  if (!file) { console.error('用法: flywheel-batch.mjs verify <roles.json>'); process.exit(2); }
  const { roles, meta } = loadRoles(path.resolve(file));
  const errs = validate(roles, meta);
  if (errs.length) { console.error('✗ 闸门未过：'); errs.forEach((e) => console.error('  ' + e)); process.exit(3); }
  console.log(`✓ 闸门通过：${roles.length} 角色 / batch ${meta.batch || '(未指定)'}`);
  roles.forEach((r) => console.log(`  r${r.id}-${r.py} ${r.cn}（${r.work}）cov=${r.coverage} | ${r.momentCN}`));
}

const cmd = process.argv[2];
if (cmd === 'gen') cmdGen();
else if (cmd === 'status') cmdStatus();
else if (cmd === 'verify') cmdVerify();
else {
  console.log('用法: flywheel-batch.mjs <gen|status|verify> ...');
  console.log('  gen  <roles.json> --batch <N> [--force]  生成 DNA + manifest + 出图清单');
  console.log('  status <manifest.json>                   查看批次状态');
  console.log('  verify <roles.json>                      只校验清单');
}
