// 探索第3步：更多下拉 → 编辑入口 → 编辑表单 dump（不提交）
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
    await page.waitForTimeout(800);
    const moreBtn = row.locator('.more-ops-btn button').first();
    console.log('more visible:', await moreBtn.isVisible());
    await moreBtn.click();
    await page.waitForTimeout(1200);

    // popper 菜单一般挂在 body 下
    const menuItems = await page.locator('.ks-popper, [class*=popper], [class*=dropdown], [class*=menu]').locator('li, .ks-dropdown-menu__item, [class*=item]').allInnerTexts();
    console.log('=== MENU ITEMS ===', JSON.stringify(menuItems));
    await page.screenshot({ path: '/tmp/explore-menu.png' });

    // 点编辑/修改类菜单项
    const editItem = page.getByText(/^(编辑|修改|重新创建|修改并重提)$/).first();
    if (!(await editItem.isVisible().catch(() => false))) {
        const loose = page.locator('li, [class*=item]').filter({ hasText: /编辑|修改|重新创建/ }).first();
        if (!(await loose.isVisible().catch(() => false))) {
            throw new Error('NO_EDIT_MENU_ITEM — menu: ' + JSON.stringify(menuItems));
        }
        console.log('clicking (loose):', (await loose.innerText()).trim());
        await loose.click();
    } else {
        console.log('clicking:', (await editItem.innerText()).trim());
        await editItem.click();
    }
    await page.waitForTimeout(5000);
    console.log('=== AFTER EDIT CLICK URL ===', page.url());
    await page.screenshot({ path: '/tmp/explore-editform.png', fullPage: true });

    const inputs = await page.locator('input, textarea').evaluateAll(els => els.slice(0, 25).map(e => ({
        tag: e.tagName, cls: (e.className || '').toString().slice(0, 50), val: (e.value || '').slice(0, 70),
    })));
    console.log('=== FORM INPUTS ===', JSON.stringify(inputs, null, 1).slice(0, 2500));
    const pageBtns = await page.locator('button:visible').allInnerTexts();
    console.log('=== PAGE BUTTONS ===', JSON.stringify(pageBtns.slice(0, 30)));
    console.log('EXPLORATION DONE — no submit performed');
} finally {
    await page.waitForTimeout(800);
    await browser.close();
}
