// 诊断：AI 封面生成后截屏对话框 + img 详情（判断「裂图」是真裂还是校验误判）
import fs from 'fs';
const AUTH = process.env.HOME + '/LetMeTryAI/.automation/.local/auth/kuaishou_auth.json';
const BASE_URL = 'https://daren.kuaishou.com/distribution-plan-create/recreate/165805';

const { chromium } = await import('playwright');
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    storageState: JSON.parse(fs.readFileSync(AUTH, 'utf-8')),
});
const page = await context.newPage();

try {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('input.ks-input__inner', { timeout: 30000 });
    await page.locator('input.ks-input__inner').first().fill('美女西湖烟雨断桥垂柳残748');
    await page.locator('button', { hasText: '下一步' }).first().click();
    await page.waitForTimeout(2500);
    await page.locator('button', { hasText: '编辑' }).first().click();
    const dialog = page.locator('.ks-dialog__body');
    await dialog.waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(1500);

    // 激活 AI 按钮（复刻主流程：填资源名 → blur → 8s → 重试）
    const nameIn = dialog.locator('input').first();
    await nameIn.fill('美女西湖烟雨断桥垂柳残748');
    const aiBtn = dialog.locator('button', { hasText: /AI.*生成|智能.*生成/ }).first();
    const box = await aiBtn.boundingBox();
    if (box) await page.mouse.click(box.x + box.width + 100, box.y + box.height / 2);
    await page.waitForTimeout(8000);
    for (let a = 1; a <= 3 && !(await aiBtn.isEnabled().catch(() => false)); a++) {
        console.log(`AI btn still disabled (attempt ${a}) — clicking dialog body`);
        await dialog.click({ position: { x: 50, y: 150 } });
        await page.waitForTimeout(3000);
    }
    console.log('AI btn enabled:', await aiBtn.isEnabled().catch(() => false));
    await aiBtn.click({ timeout: 5000 });
    console.log('clicked AI generate, waiting 15s...');
    await page.waitForTimeout(15000);

    // img 详情 + 父容器背景 + 截屏
    const info = await dialog.evaluate((dlg) => {
        const out = [];
        for (const i of dlg.querySelectorAll('img')) {
            const r = i.getBoundingClientRect();
            out.push({
                src: (i.currentSrc || i.src || '').slice(0, 110),
                complete: i.complete, nw: i.naturalWidth, nh: i.naturalHeight,
                rect: `${Math.round(r.width)}x${Math.round(r.height)}`,
                cls: (i.className || '').toString().slice(0, 40),
            });
        }
        const bg = [...dlg.querySelectorAll('*')].filter(e => {
            const b = getComputedStyle(e).backgroundImage;
            return b && b !== 'none' && b.includes('url');
        }).slice(0, 3).map(e => ({ cls: (e.className || '').toString().slice(0, 40), bg: getComputedStyle(e).backgroundImage.slice(0, 110) }));
        return { imgs: out, bgEls: bg };
    });
    console.log('=== IMG DETAIL ===', JSON.stringify(info, null, 1).slice(0, 2200));
    await dialog.screenshot({ path: '/tmp/cover-dialog.png' }).catch(() => {});
    await page.screenshot({ path: '/tmp/cover-page.png' }).catch(() => {});
    console.log('screenshots saved: /tmp/cover-dialog.png, /tmp/cover-page.png');
} finally {
    await page.waitForTimeout(500);
    await browser.close();
}
