#!/usr/bin/env node
/**
 * womanai/name-badge.test.cjs
 * 女人宝人物名字角标模块（name-badge.js）测试：解析 / 出处截断 / 角标 DOM / appreciate.html 接入点。
 * 运行：node womanai/name-badge.test.cjs
 */
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, 'name-badge.js'), 'utf8');
const HTML = fs.readFileSync(path.join(__dirname, 'appreciate.html'), 'utf8');
// 与浏览器一致：IIFE 挂到 globalThis（本仓 type=module，.js 的 module.exports 不生效）
require('./name-badge.js');
const badge = globalThis.WnbNameBadge;

const results = [];
const check = (name, pass) => results.push([name, !!pass]);

// A. parseSubject：有名 / 无名边界（对齐线上 subject 真实分布）
check('解析「裴楷（西晋·历史人物）reinterpret，非真人仿冒」', badge.parseSubject('裴楷（西晋·历史人物）reinterpret，非真人仿冒')?.name === '裴楷');
check('解析出处', badge.parseSubject('兰陵王（北齐历史人物）reinterpret，非真人仿冒')?.source === '北齐历史人物');
check('拒绝描述性 subject（无「名字（出处）」结构）', badge.parseSubject('亚洲青年男性，黑色长发，面容俊朗') === null);
check('拒绝 NULL / 空串', badge.parseSubject(null) === null && badge.parseSubject('') === null);
check('拒绝含空白的名字段（防止误判描述句）', badge.parseSubject('英俊 男子（西晋）reinterpret') === null);

// B. shortSource：出处截断
check('出处按「·」取头段', badge.shortSource('西晋·历史人物') === '西晋');
check('出处超 8 字截断', badge.shortSource('非常长的出处名字超过八个字了').endsWith('…'));
check('空出处返回空', badge.shortSource('') === '');

// C. decorate：DOM 角标（最小 DOM 桩）
function makeEl(tag) {
  const el = { tagName: String(tag).toUpperCase(), children: [], _cls: new Set(), textContent: '' };
  Object.defineProperty(el, 'className', {
    get() { return Array.from(el._cls).join(' '); },
    set(v) { el._cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  });
  el.querySelector = (sel) => el.children.find(c => c._cls.has(sel.replace(/^\./, ''))) || null;
  el.appendChild = (c) => { el.children.push(c); return c; };
  return el;
}
global.document = { createElement: makeEl };
const wrap = makeEl('div');
check('有名 → 加上角标', badge.decorate(wrap, '裴楷（西晋）reinterpret') === true);
check('角标含 name + src 两节点', wrap.children[0].children.length === 2);
check('幂等：不重复加角标', badge.decorate(wrap, '裴楷（西晋）reinterpret') === false && wrap.children.length === 1);
const wrap2 = makeEl('div');
check('无名 → 不加角标', badge.decorate(wrap2, null) === false && wrap2.children.length === 0);

// D. appreciate.html 接入点静态断言
check('head 引入 name-badge.js', /<script src="name-badge\.js"><\/script>/.test(HTML));
check('CSS 定义 .wnb-name-badge', /\.wnb-name-badge\s*\{/.test(HTML));
check('查询取 prompt_dna.subject', /JSON_EXTRACT\(prompt_dna,\s*'\$\.subject'\)/.test(HTML));
check('渲染时调用 WnbNameBadge.decorate', /WnbNameBadge\.decorate\(imageWrapper,\s*item\.subject\)/.test(HTML));

// E. 模块守卫容错（无异常即通过）
check('模块暴露到 window/globalThis', typeof globalThis.WnbNameBadge === 'object');

let pass = 0;
for (const [name, ok] of results) {
  console.log((ok ? '  ✓ ' : '  ✗ ') + name);
  if (ok) pass++;
}
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
