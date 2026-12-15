// handsome-scratch 广告回跳回归测试（2026-12-16 报错修复）
// 场景：无 id 轮播模式发广告 → 旧代码拼 ?id=0 → 回跳 WHERE id=0 查空 → alert
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name); }
}

const html = fs.readFileSync(path.join(__dirname, 'handsome-scratch.html'), 'utf8');

// 1. showAdForNext 不再产生 ?id=0 兜底
check('showAdForNext 移除 || 0 兜底', !/parseInt\(_rawId, 10\) \|\| 0/.test(html));
check('showAdForNext 无 id 时落轮播目标', html.includes(": 'womanai/handsome-scratch';"));
check('resultTarget 对有效 id 仍拼 ?id=N', html.includes("'womanai/handsome-scratch?id=' + singleItem.id"));

// 2. bootstrap 单图查不到时降级轮播而非死胡同 alert
check('bootstrap 查不到单图时降级 fetchGalleryList', /if \(!url\) \{\s*\n\s*\/\/ 单图查不到/.test(html) && html.includes('singleMode = false; IMAGES = list;'));
check('降级后仅在画廊也为空时才 alert', (html.match(/未找到该帅哥图，或尚未审核通过/g) || []).length === 1);

// 3. 既有防线仍在
check('id 解析 split(?) 防线保留', html.includes("split('?')[0]"));
check('finishedAd includes 判定保留', html.includes("location.search.indexOf('finishedAd=true')"));

// 4. URL 解析行为模拟
function parseId(search) {
  const q = new URLSearchParams(search);
  let raw = q.get('id');
  if (raw) raw = String(raw).split('?')[0];
  return raw ? parseInt(raw, 10) : NaN;
}
check('解析 ?id=73?finishedAd=true → 73', parseId('?id=73?finishedAd=true') === 73);
check('解析 ?id=0?finishedAd=true → 0（H5 端将由降级逻辑兜住）', parseId('?id=0?finishedAd=true') === 0);
check('解析 ?finishedAd=true（无 id）→ NaN → 轮播', isNaN(parseId('?finishedAd=true')));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
