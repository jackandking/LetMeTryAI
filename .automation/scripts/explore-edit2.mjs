// 探索第2步：用 tbody tr 过滤被拒计划行，dump 按钮/HTML
import fs from 'fs';
const AUTH = process.env.HOME + '/LetMeTryAI/.automation/.local/auth/kuaishou_auth.json';

const { chromium } = await import('playwright');
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    storageState: JSON.parse(fs.readFileSync(AUTH, 'utf-8')),
});
const page = await context.newPage();

try {
    await page.goto('https://daren.kuaishou.com/distribution-plan-list', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(4000);

    const row = page.locator('tbody tr').filter({ hasText: '圆月门748' }).first();
    console.log('row count check:', await page.locator('tbody tr').count());
    if (!(await row.isVisible().catch(() => false))) throw new Error('row not found');
    const html = await row.evaluate(el => el.outerHTML);
    console.log('=== ROW HTML (trimmed) ===\n', html.slice(0, 3500));
    const btnInfo = await row.locator('button, a, [role=button], i, span[class*=icon]').evaluateAll(els =>
        els.map(e => ({ tag: e.tagName, txt: (e.innerText || '').trim().slice(0, 20), cls: (e.className || '').toString().slice(0, 50) })));
    console.log('=== INTERACTIVE ===', JSON.stringify(btnInfo, null, 1).slice(0, 1500));
    await row.screenshot({ path: '/tmp/explore-row2.png' }).catch(() => {});
} finally {
    await page.waitForTimeout(800);
    await browser.close();
}
