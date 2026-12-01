// 探索被拒计划的编辑/重提链路 — 只 dump 不提交
import fs from 'fs';
const AUTH = process.env.HOME + '/LetMeTryAI/.automation/.local/auth/kuaishou_auth.json';
const TARGET = '圆月门748';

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
    console.log('URL:', page.url());
    await page.screenshot({ path: '/tmp/explore-list.png', fullPage: false });

    // 找包含目标标题的行（列表可能是 table tr 或自定义卡片）
    const row = page.locator(`text=${TARGET}`).first();
    if (!(await row.isVisible().catch(() => false))) {
        // 可能分页，翻几页找
        console.log('target not on page 1, dumping page-1 rows...');
        const texts = await page.locator('tbody tr, .plan-list-item').allInnerTexts();
        console.log('page rows:', texts.length);
        console.log(texts.slice(0, 5).join('\n---\n').slice(0, 1500));
        throw new Error('TARGET_NOT_VISIBLE_PAGE1');
    }
    // 向上找容器行
    const container = page.locator(`:has-text("${TARGET}")`).filter({ has: page.locator('button') }).last();
    const rowText = await container.innerText().catch(() => '');
    console.log('=== ROW TEXT ===\n', rowText.slice(0, 800));
    const btns = await container.locator('button, a').allInnerTexts();
    console.log('=== ROW BUTTONS ===', JSON.stringify(btns));
    await container.screenshot({ path: '/tmp/explore-row.png' }).catch(() => {});

    // 找编辑/修改/重提类按钮并点击
    const editBtn = container.locator('button, a').filter({ hasText: /编辑|修改|重新|重提/ }).first();
    if (!(await editBtn.isVisible().catch(() => false))) {
        throw new Error('NO_EDIT_BUTTON — buttons: ' + JSON.stringify(btns));
    }
    console.log('clicking:', (await editBtn.innerText()).trim());
    await editBtn.click();
    await page.waitForTimeout(5000);
    console.log('=== AFTER CLICK URL ===', page.url());
    await page.screenshot({ path: '/tmp/explore-edit.png', fullPage: false });

    // dump 表单结构：所有 input 的占位/值
    const inputs = await page.locator('input, textarea').evaluateAll(els => els.slice(0, 20).map(e => ({
        tag: e.tagName, cls: (e.className || '').slice(0, 60), val: (e.value || '').slice(0, 60), ph: e.placeholder || '',
    })));
    console.log('=== FORM INPUTS ===', JSON.stringify(inputs, null, 1).slice(0, 2000));
    const formBtns = await page.locator('button:visible').allInnerTexts();
    console.log('=== PAGE BUTTONS ===', JSON.stringify(formBtns.slice(0, 25)));
    console.log('EXPLORATION DONE — no submit performed');
} finally {
    await page.waitForTimeout(1000);
    await browser.close();
}
