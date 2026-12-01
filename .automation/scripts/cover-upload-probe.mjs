// 探测资源对话框中的 file input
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
    await page.goto('https://daren.kuaishou.com/distribution-plan-create/recreate/165805', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('input.ks-input__inner', { timeout: 30000 });
    await page.locator('input.ks-input__inner').first().fill('美女西湖烟雨断桥垂柳残748');
    await page.locator('button', { hasText: '下一步' }).first().click();
    await page.waitForTimeout(2500);
    await page.locator('button', { hasText: '编辑' }).first().click();
    const dialog = page.locator('.ks-dialog__body');
    await dialog.waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(1500);
    const files = await dialog.evaluate((dlg) => {
        const inputs = [...dlg.querySelectorAll('input[type=file]')];
        return inputs.map(i => ({ accept: i.accept || '', multiple: i.multiple, cls: (i.className || '').toString().slice(0, 40), visible: i.getBoundingClientRect().width > 0 }));
    });
    console.log('file inputs in dialog:', JSON.stringify(files));
    const allFiles = await page.evaluate(() => [...document.querySelectorAll('input[type=file]')].map(i => ({ accept: i.accept || '', cls: (i.className || '').toString().slice(0, 40), inDialog: !!i.closest('.ks-dialog__body') })));
    console.log('file inputs on page:', JSON.stringify(allFiles));
} finally { await page.waitForTimeout(500); await browser.close(); }
