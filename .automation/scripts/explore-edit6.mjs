// 探索第6步：更多菜单后 dump 可见按钮全集 + popper 结构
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
    await row.hover();
    await page.waitForTimeout(500);
    await row.locator('.more-ops-btn button').first().click({ force: true });
    await page.waitForTimeout(1500);

    const visBtns = await page.locator('button:visible').evaluateAll(els =>
        els.map(e => ({ txt: (e.innerText || '').trim().slice(0, 15), cls: (e.className || '').toString().slice(0, 40) })).filter(x => x.txt));
    console.log('=== VISIBLE BUTTONS ===', JSON.stringify(visBtns, null, 1).slice(0, 2000));

    const poppers = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('[class*=popper], [class*=dropdown], [class*=menu]')) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0 && el.innerText && el.innerText.trim()) {
                out.push({ cls: el.className.toString().slice(0, 60), rect: `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`, text: el.innerText.trim().slice(0, 120) });
            }
        }
        return out;
    });
    console.log('=== VISIBLE MENU CONTAINERS ===', JSON.stringify(poppers, null, 1).slice(0, 2500));
    await page.screenshot({ path: '/tmp/explore-menu3.png' });
} finally {
    await page.waitForTimeout(800);
    await browser.close();
}
