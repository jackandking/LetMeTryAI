// 探索第5步：更多 → 编辑 → dump 编辑表单（不提交）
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
    await page.waitForTimeout(1200);
    // 精确找可见菜单里的「编辑」（文本精确匹配，避免抓到别的 popper）
    const editItem = page.locator('li, [class*=menu__item], [class*=popper] *').filter({ hasText: /^编辑$/ }).first();
    console.log('edit item visible:', await editItem.isVisible().catch(() => false));
    await editItem.click({ timeout: 8000 });
    await page.waitForTimeout(6000);
    console.log('=== URL AFTER EDIT ===', page.url());
    await page.screenshot({ path: '/tmp/explore-form.png', fullPage: true });

    const inputs = await page.locator('input, textarea').evaluateAll(els => els.slice(0, 25).map(e => ({
        cls: (e.className || '').toString().slice(0, 55), val: (e.value || '').slice(0, 80),
    })));
    console.log('=== INPUTS ===', JSON.stringify(inputs, null, 1).slice(0, 2500));
    const btns = await page.locator('button:visible').allInnerTexts();
    console.log('=== BUTTONS ===', JSON.stringify(btns.slice(0, 30)));
    console.log('EXPLORATION DONE — no submit performed');
} finally {
    await page.waitForTimeout(800);
    await browser.close();
}
