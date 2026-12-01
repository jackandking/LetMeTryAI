// 探索第4步：a) force click 更多 → 菜单；b) 直接访问 /recreate/<planId>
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

const dumpForm = async (tag) => {
    console.log(`=== [${tag}] URL ===`, page.url());
    const inputs = await page.locator('input, textarea').evaluateAll(els => els.slice(0, 25).map(e => ({
        cls: (e.className || '').toString().slice(0, 45), val: (e.value || '').slice(0, 70),
    })));
    console.log(`=== [${tag}] INPUTS ===`, JSON.stringify(inputs, null, 1).slice(0, 2200));
    const btns = await page.locator('button:visible').allInnerTexts();
    console.log(`=== [${tag}] BUTTONS ===`, JSON.stringify(btns.slice(0, 30)));
    await page.screenshot({ path: `/tmp/explore-${tag}.png`, fullPage: true });
};

try {
    // a) list → force click 更多
    await page.goto('https://daren.kuaishou.com/distribution-plan-list', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(4000);
    const row = page.locator('tbody tr').filter({ hasText: '圆月门748' }).first();
    await row.hover();
    const moreBtn = row.locator('.more-ops-btn button').first();
    await moreBtn.click({ force: true });
    await page.waitForTimeout(1500);
    const menuTexts = await page.locator('.ks-popper li, [class*=dropdown-menu] li, [class*=popper] li').allInnerTexts();
    console.log('=== FORCE-CLICK MENU ===', JSON.stringify(menuTexts));
    await page.screenshot({ path: '/tmp/explore-menu2.png' });

    // b) 直接访问 recreate 页
    await page.goto('https://daren.kuaishou.com/recreate/1186609', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(5000);
    await dumpForm('recreate');
    console.log('EXPLORATION DONE — no submit performed');
} finally {
    await page.waitForTimeout(800);
    await browser.close();
}
