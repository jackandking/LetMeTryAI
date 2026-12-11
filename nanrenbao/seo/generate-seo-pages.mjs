#!/usr/bin/env node
/**
 * N13 SEO 图片页量产飞轮 · 生成器（男人宝网站独立获客）
 *
 * 从 DB 拉 approved + 端庄（coverage_pct>=80）+ 命名 IP 角色的图，
 * 生成静态 SEO 落地页（每图一页 + 图集目录页），并把新页幂等注入 sitemap.xml。
 *
 * 设计要点：
 *  - 只挑 coverage>=80（宫装/旗袍/仙裙类端庄图）——性感图不进搜索引擎，合规红线。
 *  - 只吃古典文学/武侠/神话 IP；王者荣耀/原神/崩坏/Catwoman 等游戏欧美 IP 黑名单跳过（版权）。
 *  - 页面文案绝不回显 wardrobe/prompt_text（内含性感基线描述），只用 subject（角色+作品）+ 端庄模板文案。
 *  - 图片热链 letmetry.cn CDN，不落仓库二进制（push main 即自动部署，无需手动 rsync）。
 *  - 幂等：sitemap 注入块带 N13 标记，重复跑只更新自己的块。
 *
 * 密钥来源（同 flywheel.cjs 规则，绝不写死进仓库）：
 *  1) env NANRENBAO_ADMIN_KEY
 *  2) env NANRENBAO_ADMIN_KEY_FILE 指向的文件
 *  3) vault：VAULT_AGENT_TOKEN（env 或 ~/.automation/.local/auth/vault_agent_token）
 *     → GET /api/vault/secrets/nrb_admin_key
 *
 * 用法：
 *  node generate-seo-pages.mjs            # dry-run：打印将生成的页面清单，不落盘
 *  node generate-seo-pages.mjs --write    # 实际写入 HTML + 更新 sitemap.xml
 *  node generate-seo-pages.mjs --write --min-coverage 85   # 收紧素材门槛
 */

import fs from 'node:fs';
import path from 'node:path';

const WRITE = process.argv.includes('--write');
const covArgIdx = process.argv.indexOf('--min-coverage');
const MIN_COVERAGE = covArgIdx > -1 ? parseInt(process.argv[covArgIdx + 1], 10) : 80;

const REPO = path.resolve(import.meta.dirname, '../..'); // ~/LetMeTryAI
const SEO_DIR = path.join(REPO, 'nanrenbao/seo');
const SITEMAP = path.join(REPO, 'sitemap.xml');
const SITE = 'https://letmetryai.cn';
const SEO_BASE = `${SITE}/nanrenbao/seo`;
const SITEMAP_MARK = 'N13-SEO-PAGES';

// 游戏/欧美 IP 黑名单（版权谨慎；历史/文学人物不受影响）
const SUBJECT_BLACKLIST = /王者荣耀|原神|崩坏|Catwoman|猫女/i;
// 山海经里的纯神兽（非美女角色）跳过，避免页面文案尴尬
const SKIP_ROLES = new Set(['羽民', '比翼鸟']);

const ICP_FOOTER = `<footer class="foot">
    <a href="https://beian.miit.gov.cn" target="_blank" rel="noopener">京ICP备2024092319号-1</a> ·
    <a href="/nanrenbao/privacy.html">隐私政策</a> · 图片由 AI 生成，画面含 AI 生成标识
  </footer>`;

const BAIDU_ANALYTICS = `<script>
        var _hmt = _hmt || [];
        (function() {
            var hm = document.createElement("script");
            hm.src = "https://hm.baidu.com/hm.js?4ec6d2ddfd5746ce248a74a75c1d4fba";
            var s = document.getElementsByTagName("script")[0];
            s.parentNode.insertBefore(hm, s);
        })();
    </script>`;

const BASE_CSS = `
        * { box-sizing: border-box; }
        body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", Arial, sans-serif;
               margin: 0; padding: 0; background: #f7f7fb; color: #222; line-height: 1.6; }
        header { background: linear-gradient(135deg, #ff6b6b 0%, #ee5a6f 50%, #c44569 100%);
                 color: #fff; padding: 34px 20px 26px; text-align: center; }
        header h1 { margin: 0; font-size: 1.7em; font-weight: 800; }
        header .sub { margin: 8px 0 0; opacity: .95; font-size: 1em; }
        .crumb { max-width: 900px; margin: 14px auto 0; padding: 0 16px; font-size: .9em; }
        .crumb a { color: #ee5a6f; text-decoration: none; }
        main { max-width: 900px; margin: 18px auto 30px; padding: 0 16px; }
        .hero-img { width: 100%; max-width: 560px; display: block; margin: 14px auto;
                    border-radius: 14px; box-shadow: 0 8px 28px rgba(0,0,0,.14); }
        .desc { background: #fff; border-radius: 14px; padding: 18px 22px;
                box-shadow: 0 4px 16px rgba(0,0,0,.07); font-size: .98em; color: #444; }
        .cta { display: flex; gap: 12px; flex-wrap: wrap; justify-content: center; margin: 22px 0; }
        .cta a { background: linear-gradient(135deg, #ee5a6f, #c44569); color: #fff; padding: 12px 26px;
                 border-radius: 999px; text-decoration: none; font-weight: 700; font-size: .95em; }
        .cta a.ghost { background: #fff; color: #c44569; border: 2px solid #ee5a6f; }
        .rel { max-width: 900px; margin: 0 auto 30px; padding: 0 16px; }
        .rel h2 { font-size: 1.1em; color: #333; }
        .rel a { display: inline-block; margin: 4px 8px 4px 0; background: #fff; padding: 8px 14px;
                 border-radius: 10px; color: #c44569; text-decoration: none; font-size: .92em;
                 box-shadow: 0 2px 8px rgba(0,0,0,.06); }
        .foot { text-align: center; padding: 26px 12px; color: #999; font-size: .85em; }
        .foot a { color: #999; }
`;

function log(...a) { console.log(...a); }

// ---------- 密钥（与 flywheel.cjs 同规则） ----------
async function resolveAdminKey() {
  if (process.env.NANRENBAO_ADMIN_KEY) return process.env.NANRENBAO_ADMIN_KEY;
  const keyFile = process.env.NANRENBAO_ADMIN_KEY_FILE
    || path.join(process.env.HOME || '', '.automation/.local/auth/nanrenbao_admin_key');
  if (fs.existsSync(keyFile)) return fs.readFileSync(keyFile, 'utf8').trim();
  const tokenFile = path.join(process.env.HOME || '', '.automation/.local/auth/vault_agent_token');
  const token = process.env.VAULT_AGENT_TOKEN || (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : null);
  if (!token) throw new Error('拿不到 admin key：NANRENBAO_ADMIN_KEY / 密钥文件 / vault token 均不可用');
  const res = await fetch('https://letmetry.cn/api/vault/secrets/nrb_admin_key', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`vault 取密钥失败 HTTP ${res.status}`);
  const data = await res.json();
  return data.value || data.secret || data;
}

async function fetchPool(adminKey) {
  const sql = `SELECT id, image_url, coverage_pct, view_count,
      JSON_UNQUOTE(JSON_EXTRACT(prompt_dna,'$.subject')) AS subj
    FROM beauty_images
    WHERE review_status='approved' AND deleted=0 AND coverage_pct>=${MIN_COVERAGE}
    ORDER BY view_count DESC`;
  const res = await fetch('https://letmetry.cn/mysql/query', {
    method: 'POST',
    headers: { 'x-admin-key': adminKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql }),
  });
  if (!res.ok) throw new Error(`查询失败 HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error(`查询返回异常: ${JSON.stringify(rows).slice(0, 200)}`);
  return rows;
}

// subject 格式：`角色（作品·补充）reinterpret，非真人仿冒`
function parseSubject(subj) {
  if (!subj) return null;
  const m = subj.match(/^(.+?)（(.+?)[·）]/);
  if (!m) return null;
  const role = m[1].trim();
  const work = m[2].trim();
  if (!role || !work) return null;
  if (SUBJECT_BLACKLIST.test(subj) || SKIP_ROLES.has(role)) return null;
  return { role, work };
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function imgPage(item, related, poolSize) {
  const { id, role, work, image_url, view_count } = item;
  const url = `${SEO_BASE}/g${id}.html`;
  const title = `${role}古风美女AI写真 | ${work}美女图片集 - 男人宝`;
  const desc = `${role}是${work}中的经典女性角色。男人宝收录的${role}AI生成古风写真：端庄着衣、原创虚构形象、画面含AI生成标识。更多${work}美女图集与古风AI写真，尽在男人宝。`;
  const relLinks = related.length
    ? `<div class="rel"><h2>同系列更多</h2>${related
        .map((r) => `<a href="/nanrenbao/seo/g${r.id}.html">${esc(r.role)} · ${esc(r.work)}</a>`)
        .join('')}</div>`
    : '';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(desc)}">
    <meta name="robots" content="index, follow, max-image-preview:large">
    <link rel="canonical" href="${url}">
    <meta property="og:type" content="article">
    <meta property="og:title" content="${esc(title)}">
    <meta property="og:description" content="${esc(desc)}">
    <meta property="og:url" content="${url}">
    <meta property="og:image" content="${esc(image_url)}">
    <meta property="og:site_name" content="人人爱男人宝">
    <meta name="twitter:card" content="summary_large_image">
    <link rel="icon" href="/icons/favicon.ico" type="image/x-icon" />
    ${BAIDU_ANALYTICS}
    <style>${BASE_CSS}</style>
    <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"ImageObject","name":"${esc(role)}古风美女AI写真",
     "description":${JSON.stringify(desc)},"url":"${url}","contentUrl":"${esc(image_url)}",
     "creator":{"@type":"Organization","name":"男人宝"}}
    </script>
</head>
<body>
    <header>
        <h1>${esc(role)} · 古风美女AI写真</h1>
        <div class="sub">出自《${esc(work)}》形象再创作 · 男人宝精选</div>
    </header>
    <div class="crumb"><a href="/nanrenbao/">男人宝</a> ›
        <a href="/nanrenbao/seo/index.html">古风美女图集</a> › ${esc(role)}</div>
    <main>
        <img class="hero-img" src="${esc(image_url)}" alt="${esc(role)}古风美女AI写真图片" loading="lazy" referrerpolicy="no-referrer">
        <div class="desc">
            <p><strong>${esc(role)}</strong>，${esc(work)}中的经典女性形象。上图由 AI 生成的古风写真再创作：
            原创虚构形象（非真人肖像）、端庄着衣、画面右下角含「AI生成」标识。</p>
            <p>男人宝每天更新古风美女AI写真，已收录 ${poolSize} 张精选图片。
            本页累计浏览 ${Math.max(view_count || 0, 0)} 次。</p>
        </div>
        <div class="cta">
            <a href="/nanrenbao/appreciate.html">继续欣赏更多美女</a>
            <a class="ghost" href="/nanrenbao/beauty-scratch.html">刮刮乐 · 每次刷新遇见新美女</a>
        </div>
    </main>
    ${relLinks}
    ${ICP_FOOTER}
</body>
</html>
`;
}

function indexPage(groups, poolSize) {
  const title = '古风美女AI写真图集大全 | 男人宝精选';
  const desc = `男人宝古风美女AI写真图集大全：红楼梦、金庸武侠、封神演义、山海经神话等 ${groups.length} 个系列、共 ${poolSize} 张AI生成古风美女图片，端庄着衣、持续更新。`;
  const sections = groups
    .map((g) => `<section class="work">
        <h2>${esc(g.work)} <span class="cnt">${g.items.length} 张</span></h2>
        <div class="cards">${g.items
          .map(
            (it) => `<a class="card" href="/nanrenbao/seo/g${it.id}.html">
              <img src="${esc(it.image_url)}" alt="${esc(it.role)}古风美女AI写真" loading="lazy" referrerpolicy="no-referrer">
              <div class="cap">${esc(it.role)}</div>
            </a>`
          )
          .join('')}</div>
      </section>`
    )
    .join('\n');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(desc)}">
    <meta name="robots" content="index, follow, max-image-preview:large">
    <link rel="canonical" href="${SEO_BASE}/index.html">
    <meta property="og:type" content="website">
    <meta property="og:title" content="${esc(title)}">
    <meta property="og:description" content="${esc(desc)}">
    <meta property="og:url" content="${SEO_BASE}/index.html">
    <meta property="og:site_name" content="人人爱男人宝">
    <link rel="icon" href="/icons/favicon.ico" type="image/x-icon" />
    ${BAIDU_ANALYTICS}
    <style>${BASE_CSS}
        .work { max-width: 1000px; margin: 26px auto; padding: 0 16px; }
        .work h2 { font-size: 1.25em; border-left: 4px solid #ee5a6f; padding-left: 10px; }
        .work .cnt { font-size: .7em; color: #999; font-weight: 400; }
        .cards { display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
        .card { background: #fff; border-radius: 12px; overflow: hidden; text-decoration: none;
                color: #333; box-shadow: 0 3px 12px rgba(0,0,0,.08); transition: transform .2s; }
        .card:hover { transform: translateY(-4px); }
        .card img { width: 100%; aspect-ratio: 2/3; object-fit: cover; display: block; }
        .cap { padding: 8px 10px; font-size: .88em; font-weight: 600; text-align: center; }
    </style>
</head>
<body>
    <header>
        <h1>古风美女AI写真图集大全</h1>
        <div class="sub">${groups.length} 个系列 · ${poolSize} 张精选 · 男人宝每日更新</div>
    </header>
    <div class="crumb"><a href="/nanrenbao/">男人宝</a> › 古风美女图集</div>
    ${sections}
    <div class="cta" style="max-width:900px;margin:10px auto 30px;">
        <a href="/nanrenbao/appreciate.html">欣赏更多美女写真</a>
        <a class="ghost" href="/nanrenbao/seo-gallery.html">精选预览（Top 10）</a>
    </div>
    ${ICP_FOOTER}
</body>
</html>
`;
}

// ---------- sitemap 幂等注入 ----------
function updateSitemap(pages) {
  let xml = fs.readFileSync(SITEMAP, 'utf8');
  const begin = `<!-- ${SITEMAP_MARK}:BEGIN -->`;
  const end = `<!-- ${SITEMAP_MARK}:END -->`;
  const hasBlock = xml.includes(begin);
  const today = new Date().toISOString().slice(0, 10);
  const block = `${begin}
${pages
  .map(
    (u) => `  <url><loc>${u}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>`
  )
  .join('\n')}
  ${end}`;
  if (hasBlock) {
    const re = new RegExp(`${begin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${end.replace(/[*/]/g, '\\*')}`);
    xml = xml.replace(re, block);
  } else {
    xml = xml.replace('</urlset>', `${block}\n</urlset>`);
  }
  fs.writeFileSync(SITEMAP, xml);
}

// ---------- main ----------
const adminKey = await resolveAdminKey();
const rows = await fetchPool(adminKey);

const pool = [];
const skipped = { noSubject: 0, blacklist: 0 };
for (const r of rows) {
  const parsed = parseSubject(r.subj);
  if (!parsed) {
    skipped[r.subj ? 'blacklist' : 'noSubject']++;
    continue;
  }
  pool.push({ id: r.id, role: parsed.role, work: parsed.work, image_url: r.image_url, view_count: r.view_count });
}
pool.sort((a, b) => (a.work === b.work ? a.id - b.id : a.work.localeCompare(b.work)));

const byWork = new Map();
for (const it of pool) {
  if (!byWork.has(it.work)) byWork.set(it.work, []);
  byWork.get(it.work).push(it);
}
const groups = [...byWork.entries()]
  .map(([work, items]) => ({ work, items }))
  .sort((a, b) => b.items.length - a.items.length);

log(`素材池: DB ${rows.length} 张 → 可用 ${pool.length} 张（跳过: 无角色名 ${skipped.noSubject} / 黑名单IP ${skipped.blacklist}）`);
log(`作品系列: ${groups.length} 个；将生成 ${pool.length + 1} 个页面（${pool.length} 图页 + 1 目录页）`);
for (const g of groups) log(`  ${g.work}: ${g.items.map((i) => i.role).join('、')}`);

if (!WRITE) {
  log('\n[dry-run] 未写盘。加 --write 实际生成。');
  process.exit(0);
}

fs.mkdirSync(SEO_DIR, { recursive: true });
const urls = [`${SEO_BASE}/index.html`];
for (const it of pool) {
  const related = (byWork.get(it.work) || []).filter((r) => r.id !== it.id).slice(0, 6);
  fs.writeFileSync(path.join(SEO_DIR, `g${it.id}.html`), imgPage(it, related, pool.length));
  urls.push(`${SEO_BASE}/g${it.id}.html`);
}
fs.writeFileSync(path.join(SEO_DIR, 'index.html'), indexPage(groups, pool.length));
updateSitemap(urls);
log(`\n[write] 已生成 ${pool.length + 1} 个页面 → ${SEO_DIR}`);
log(`[write] sitemap.xml 已注入 ${urls.length} 条 URL（${SITEMAP_MARK} 块）`);
