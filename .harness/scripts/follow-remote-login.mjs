#!/usr/bin/env node
/**
 * 快手关注线「远程扫码」登录：从完整 passport SSO 入口登录 www.kuaishou.com，
 * 捕获 Set-Cookie 中的 passToken，写入关注 Worker 读取的 web 作用域登录态文件。
 * 二维码本体定时截图到 QR_FILE，agent 取最新图发给不在电脑旁的用户，用手机相册扫。
 * 与发布线（daren 作用域 / /tmp/ks_qr.png）完全隔离，避免互相覆盖。
 */

import fs from 'fs';
import path from 'path';
import http from 'http';
import { chromium } from 'playwright';
import { resolveActorAuthFile } from './kuaishou-follow-auth.js';

const AUTH_DIR = '/Users/jak/LetMeTryAI/.harness/.local/auth';
const ACTOR = String(process.env.KUAISHOU_FOLLOW_ACTOR || 'default').trim() || 'default';
const AUTH_FILE = resolveActorAuthFile(AUTH_DIR, 'https://www.kuaishou.com', ACTOR);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LOGIN_URL = 'https://passport.kuaishou.com/pc/account/login?sid=kuaishou.creator.marketing&redirectURL=https%3A%2F%2Fwww.kuaishou.com';
const TARGET_HOST = 'www.kuaishou.com';
const QR_FILE = ACTOR === 'default' ? '/tmp/ks-follow-qr.png' : `/tmp/ks-follow-qr.${ACTOR}.png`;
const SERVE_PORT = Number(process.argv[2] || 8742);
const TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2h：用户不在电脑旁，给足扫码窗口

const log = (m, c = '') => console.log(`${c || ''}${m}\x1b[0m`);

// ── capture cookies from Set-Cookie headers ──
const captured = new Map(); // lowerName -> {name,value,domain,path,expires,httpOnly,secure}
function ingestSetCookies(headerValues, responseUrl) {
  for (const hv of (headerValues || [])) {
    // hv like: name=value; Domain=.kuaishou.com; Path=/; Expires=...; HttpOnly; Secure
    const parts = hv.split(';').map(s => s.trim());
    const [name, ...rest] = parts[0].split('=');
    const value = rest.join('=');
    const attr = {};
    for (const p of parts.slice(1)) {
      const idx = p.indexOf('=');
      const k = (idx < 0 ? p : p.slice(0, idx)).toLowerCase();
      const v = idx < 0 ? '' : p.slice(idx + 1);
      attr[k] = v;
    }
    let domain = attr.domain || '';
    if (!domain) {
      try { domain = new URL(responseUrl).hostname; } catch { domain = '.kuaishou.com'; }
    }
    if (!domain.startsWith('.')) domain = '.' + domain;
    const cookie = {
      name,
      value,
      domain,
      path: attr.path || '/',
      httpOnly: /httponly/i.test(hv),
      secure: /secure/i.test(hv)
    };
    if (attr.expires) {
      const t = Date.parse(attr.expires);
      if (!isNaN(t)) cookie.expires = Math.floor(t / 1000);
    } else if (attr['max-age']) {
      const s = parseInt(attr['max-age'], 10);
      if (!isNaN(s)) cookie.expires = Math.floor(Date.now() / 1000) + s;
    }
    captured.set(name.toLowerCase(), cookie);
  }
}

// ── live QR server ──
const QR_HTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<title>快手登录二维码</title>
<style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#0e0e10;color:#eee;text-align:center;margin:0;padding:24px}img{width:380px;background:#fff;border-radius:12px;margin-top:16px}.tip{color:#9aa;font-size:13px}</style></head><body>
<h2>快手创作者平台 · 扫码登录</h2><img id="qr" src="/qr.png" alt="二维码">
<p class="tip">二维码每次打开都实时刷新（已设置自动换新），用快手 App 扫即可</p>
<script>setInterval(function(){document.getElementById('qr').src='/qr.png?t='+Date.now();},1500);</script>
</body></html>`;

async function main() {
  log(`\n🔐 启动浏览器（actor=${ACTOR}，完整 passport SSO 登录，捕获 passToken）...`, '\x1b[36m');
  log(`  📁 登录态将写入: ${AUTH_FILE}（不会覆盖其他 actor）`, '\x1b[36m');
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-blink-features=AutomationControlled']
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

  page.on('response', async (resp) => {
    try { ingestSetCookies(await resp.headerValues('set-cookie'), resp.url()); } catch (_) {}
  });

  // 切到「扫码登录」tab：必须只匹配叶子节点。快手登录页有父容器 textContent 也含"扫码登录"，
  // 用 find() 会命中父容器导致点击无效（页面停在密码表单、二维码永不出现）。
  async function ensureQrTab() {
    const clicked = await page.evaluate(() => {
      const els = [...document.querySelectorAll('*')]
        .filter(e => e.children.length === 0 && (e.textContent || '').trim() === '扫码登录');
      if (els.length) { els[0].click(); return true; }
      return false;
    }).catch(() => false);
    if (clicked) await page.waitForTimeout(800);
    // 确认二维码元素真的出现了（img[src^=data:image] 或 canvas）
    const hasQr = await page.evaluate(() =>
      !!document.querySelector('img[src^="data:image"]') || !!document.querySelector('canvas')
    ).catch(() => false);
    return hasQr;
  }

  // live QR server — on EVERY request, ensure the page shows a FRESH QR, then screenshot
  const server = http.createServer(async (req, res) => {
    const url = (req.url || '/').split('?')[0];
    if (url === '/' || url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(QR_HTML);
    } else if (url === '/new') {
      // FORCE a brand-new QR token right now (age ~0), used when delivering the
      // image to a user who scans from a saved album photo (token is ~2min valid)
      try {
        await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(2200);
        const qrOk = await ensureQrTab();
        if (!qrOk) log('  ⚠️ /new: 未切出二维码元素', '\x1b[33m');
        await shotQr();
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(QR_FILE));
      } catch (e) { res.writeHead(500); res.end('new qr failed: ' + e.message); }
    } else if (url === '/qr.png') {
      try {
        // 已登录落地到 www 后不再重进登录页，避免打断登录态
        const hostNow = (() => { try { return new URL(page.url()).hostname; } catch { return ''; } })();
        if (hostNow === TARGET_HOST) {
          await shotQr();
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
          res.end(fs.readFileSync(QR_FILE));
          return;
        }
        // guarantee freshness at request time: if QR already expired, re-enter login page
        const st = await page.evaluate(() => {
          const body = document.body.innerText || '';
          return { expired: /失效|已过期|点击刷新/.test(body),
                   onLogin: /登录/.test(body) };
        }).catch(() => ({ expired: true, onLogin: false }));
        if (st.expired || !st.onLogin) {
          await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
          await page.waitForTimeout(2200);
          await ensureQrTab();
        }
        await shotQr();
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(QR_FILE));
      } catch (e) {
        res.writeHead(500); res.end('screenshot failed: ' + e.message);
      }
    } else if (url === '/status') {
      const cookies = await ctx.cookies();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        url: page.url(),
        cookies: cookies.map(c => c.name),
        passToken: cookies.some(c => c.name === 'passToken'),
        webday7: cookies.some(c => c.name === 'kuaishou.server.webday7_st')
      }));
    } else { res.writeHead(404); res.end('nf'); }
  });
  await new Promise(r => server.listen(SERVE_PORT, r));
  log(`🌐 关注线二维码：curl http://localhost:${SERVE_PORT}/new > ${QR_FILE}（agent 取最新图发给用户扫码）`, '\x1b[32m');

  // go to passport login page
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(e => log('goto warn: ' + e.message, '\x1b[33m'));
  await page.waitForTimeout(2500);
  // ensure scan tab（必须用叶子节点匹配，父容器命中会导致点击无效）
  const bootQrOk = await ensureQrTab();
  log(`  ${bootQrOk ? '✅ 二维码已就绪' : '⚠️ 未检测到二维码元素'}`, bootQrOk ? '\x1b[32m' : '\x1b[33m');
  await page.screenshot({ path: QR_FILE }).catch(() => {});

  const deadline = Date.now() + TIMEOUT_MS;
  let loggedIn = false;
  // helper: screenshot ONLY the QR element (tight, large, easy to scan from album)
  async function shotQr() {
    const box = await page.evaluate(() => {
      const el = document.querySelector('img[src^="data:image"]') || document.querySelector('canvas');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }).catch(() => null);
    if (box && box.width > 20 && box.height > 20) {
      await page.screenshot({ path: QR_FILE, clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: box.width + 24, height: box.height + 24 } });
    } else {
      await page.screenshot({ path: QR_FILE });
    }
  }
  while (Date.now() < deadline) {
    await page.waitForTimeout(4000);
    const url = page.url();
    log('  🧭 ' + url, '\x1b[36m');
    const currentCookies = await ctx.cookies();
    const hasWebSession = currentCookies.some(c => c.name === 'kuaishou.server.webday7_st')
      && currentCookies.some(c => c.name === 'passToken');
    if (hasWebSession) { log('  ✅ 检测到 web 作用域登录 cookie（passToken + webday7_st）', '\x1b[32m'); loggedIn = true; break; }
    // 不要再强制 page.goto 重进登录页：快手页面自己每 ~2min 轮换二维码 token，
    // 强行重载会掐断「扫码后服务器确认→重定向落地写 cookie」的窗口，导致 passToken 永远写不进来。
    // 过期刷码交给 /qr.png 路由按需处理（仅检测到页面显示已过期时才重进），且仅影响取图请求。
    if (new URL(url).hostname === TARGET_HOST && currentCookies.some(c => c.name === 'passToken')) { loggedIn = true; break; }
  }

  if (!loggedIn) { log('⏰ 登录超时，未检测到进入 www.kuaishou.com', '\x1b[31m'); await browser.close(); server.close(); process.exit(1); }

  log('\n✅ 已进入 www.kuaishou.com，准备注入并保存 passToken...', '\x1b[32m');

  // re-inject every captured cookie (preserves passToken even if STS cleared it)
  const toAdd = [...captured.values()];
  if (toAdd.length) {
    try { await ctx.addCookies(toAdd); log(`  🔧 回注 ${toAdd.length} 个 cookie（含 passToken/kwssectoken 等）`, '\x1b[34m'); }
    catch (e) { log('  ⚠️ 回注失败: ' + e.message, '\x1b[33m'); }
  }

  // verify
  const finalCookies = await ctx.cookies();
  const hasPass = finalCookies.some(c => c.name === 'passToken');
  log(`  会话 cookie 数: ${finalCookies.length}，含 passToken: ${hasPass}`, hasPass ? '\x1b[32m' : '\x1b[31m');

  if (!hasPass) {
    log('  ⚠️ 警告：仍未捕获 passToken（SSO 链未签发）。仍保存会话，但 API 可能仍 109。', '\x1b[33m');
  }

  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  await ctx.storageState({ path: AUTH_FILE });
  log(`\n💾 会话已保存: ${AUTH_FILE}`, '\x1b[32m');

  // 关注线以 Worker 的 assertAuthValid 为准；这里只确认关键 cookie 已落地。
  const required = ['passToken', 'userId'];
  const missing = required.filter(n => !finalCookies.some(c => c.name === n));
  if (missing.length) log(`\n⚠️ 缺少关键 cookie: ${missing.join(', ')}`, '\x1b[33m');
  else log('\n🎉 关键 cookie 已就绪，可用 verify-auth.mjs 复核有效期', '\x1b[32m');

  await browser.close();
  server.close();
  process.exit(0);
}

main().catch(e => { log('FATAL: ' + (e.stack || e.message), '\x1b[31m'); process.exit(1); });
