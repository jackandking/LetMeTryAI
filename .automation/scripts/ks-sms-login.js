#!/usr/bin/env node
/**
 * Kuaishou SMS Login — headless browser login via phone + SMS code.
 *
 * Usage:
 *   node .automation/scripts/ks-sms-login.js <phone>
 *
 * Flow:
 *   1. Opens Kuaishou login page (headless Chromium)
 *   2. Enters phone number, clicks "send SMS"
 *   3. Takes screenshot, waits for SMS code from stdin
 *   4. Enters code, submits, saves session to auth file
 */

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import {
    resolveKuaishouAuthFile,
    resolveRuntimeDir,
    ensureDirectory,
    ensureParentDirectory
} from './runtime-paths.js';

const AUTH_FILE = resolveKuaishouAuthFile(import.meta.url);
const RUNTIME_DIR = resolveRuntimeDir(import.meta.url);
const SCREENSHOT_DIR = path.join(RUNTIME_DIR, 'screenshots');
ensureDirectory(SCREENSHOT_DIR);

const PHONE = process.argv[2];
if (!PHONE) {
    console.error('Usage: node ks-sms-login.js <phone>');
    process.exit(1);
}

const LOGIN_URL = 'https://passport.kuaishou.com/pc/account/login?sid=kuaishou.creator.marketing&redirectURL=https%3A%2F%2Fdaren.kuaishou.com%2Fdistribution-plan-list';
const TARGET_HOST = 'daren.kuaishou.com';

function log(tag, msg) {
    console.log(`[ks-login][${new Date().toISOString()}][${tag}] ${msg}`);
}

// 2026-12-09: 支持从文件读验证码（后台任务无法喂 stdin）。KS_SMS_CODE_FILE 存在时轮询该文件，否则保持原 stdin 交互。
const CODE_FILE = process.env.KS_SMS_CODE_FILE || '';
function ask(question, fileOverride) {
    const codeFile = fileOverride || CODE_FILE;
    if (codeFile) {
        log('INFO', `Waiting for SMS code from file: ${codeFile} (max 5 min)`);
        return new Promise((resolve, reject) => {
            const deadline = Date.now() + 5 * 60 * 1000;
            const timer = setInterval(() => {
                try {
                    if (fs.existsSync(codeFile)) {
                        const code = fs.readFileSync(codeFile, 'utf-8').trim();
                        if (/^\d{4,8}$/.test(code)) {
                            clearInterval(timer);
                            fs.unlinkSync(codeFile);
                            resolve(code);
                        }
                    }
                } catch (e) { /* ignore read races */ }
                if (Date.now() > deadline) {
                    clearInterval(timer);
                    reject(new Error('SMS code file timeout (5 min): ' + codeFile));
                }
            }, 1000);
        });
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => {
        rl.question(question, answer => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

async function screenshot(page, name) {
    const filePath = path.join(SCREENSHOT_DIR, `${name}.png`);
    await page.screenshot({ path: filePath, fullPage: true });
    log('SCREENSHOT', filePath);
    return filePath;
}

async function main() {
    const { chromium } = await import('playwright');

    log('INFO', `Phone: ${PHONE.slice(0, 3)}****${PHONE.slice(-4)}`);
    log('INFO', `Auth file: ${AUTH_FILE}`);

    const browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox']
    });

    const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
    });

    const page = await context.newPage();

    try {
        // Step 1: Navigate to login page
        log('INFO', 'Navigating to login page...');
        await page.goto(LOGIN_URL, { timeout: 30000, waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(3000);
        await screenshot(page, '01-login-page');

        // Step 2: Switch to SMS login tab if needed
        // Kuaishou login page typically has tabs: QR code / Phone+SMS / Password
        const smsTab = page.locator('text=短信登录').or(page.locator('text=验证码登录')).or(page.locator('text=手机号登录'));
        if (await smsTab.count() > 0) {
            log('INFO', 'Clicking SMS login tab...');
            await smsTab.first().click();
            await page.waitForTimeout(1000);
        }
        await screenshot(page, '02-sms-tab');

        // Step 3: Enter phone number
        log('INFO', `Entering phone: ${PHONE.slice(0, 3)}****${PHONE.slice(-4)}`);
        const phoneInput = page.locator('input[placeholder*="手机号"]')
            .or(page.locator('input[type="tel"]'))
            .or(page.locator('input[name="phoneNum"]'))
            .or(page.locator('input[name="mobile"]'));

        if (await phoneInput.count() === 0) {
            // Try generic approach - find the first visible input
            log('WARN', 'Could not find phone input by specific selectors, trying generic...');
            await screenshot(page, '02b-no-phone-input');
            // Dump page content for debugging
            const html = await page.content();
            const debugPath = path.join(SCREENSHOT_DIR, 'debug-login-html.txt');
            fs.writeFileSync(debugPath, html);
            log('DEBUG', `Page HTML saved to ${debugPath}`);
            await browser.close();
            process.exit(1);
        }

        await phoneInput.first().click();
        await phoneInput.first().fill(PHONE);
        await page.waitForTimeout(500);
        await screenshot(page, '03-phone-entered');

        // Step 4: Click send SMS button
        log('INFO', 'Clicking send SMS code button...');
        const sendBtn = page.locator('text=获取验证码')
            .or(page.locator('text=发送验证码'))
            .or(page.locator('text=获取短信验证码'))
            .or(page.locator('button:has-text("获取")'));

        if (await sendBtn.count() === 0) {
            log('ERROR', 'Cannot find "send SMS" button');
            await screenshot(page, '04-no-send-btn');
            await browser.close();
            process.exit(1);
        }

        await sendBtn.first().click();
        await page.waitForTimeout(2000);
        await screenshot(page, '04-sms-sent');
        log('INFO', 'SMS send requested (UI countdown started) - awaiting code on phone; request may be silently dropped by KS risk control.');

        // Step 5: Wait for user to input SMS code
        const code = await ask('\n>>> 请输入短信验证码: ');
        if (!code) {
            log('ERROR', 'No code entered');
            await browser.close();
            process.exit(1);
        }

        // Step 6: Enter SMS code
        log('INFO', `Entering code: ${code}`);
        const codeInput = page.locator('input[placeholder*="验证码"]')
            .or(page.locator('input[placeholder*="请输入"]').nth(1))
            .or(page.locator('input[name="smsCode"]'));

        if (await codeInput.count() === 0) {
            log('WARN', 'Could not find code input by specific selectors, trying second input...');
            const allInputs = page.locator('input:visible');
            const count = await allInputs.count();
            if (count >= 2) {
                await allInputs.nth(1).click();
                await allInputs.nth(1).fill(code);
            } else {
                log('ERROR', 'Cannot find code input');
                await screenshot(page, '05-no-code-input');
                await browser.close();
                process.exit(1);
            }
        } else {
            await codeInput.first().click();
            await codeInput.first().fill(code);
        }
        await page.waitForTimeout(500);
        await screenshot(page, '05-code-entered');

        // Step 7: Check the agreement checkbox first (2026-12-09 bug: unchecked → login silently no-op)
        const agreeBox = page.locator('input[type="checkbox"]').first();
        if (await agreeBox.count() > 0 && !(await agreeBox.isChecked())) {
            log('INFO', 'Checking agreement checkbox...');
            await agreeBox.check().catch(async () => { await agreeBox.click({ force: true }).catch(() => {}); });
            await page.waitForTimeout(300);
        }

        // Step 7b: Click login button
        log('INFO', 'Clicking login button...');
        const loginBtn = page.locator('button:has-text("登录")')
            .or(page.locator('text=登 录'))
            .or(page.locator('[class*="login-btn"]'));

        if (await loginBtn.count() > 0) {
            await loginBtn.first().click();
        } else {
            // Try pressing Enter
            await page.keyboard.press('Enter');
        }

        // Step 7c: Handle secondary "手机号验证" modal.
        // 2026-12-09 ROOT CAUSE: modal appears 15~45s AFTER login click (not within 15s).
        // Old code polled only 15 attempts then gave up → missed the modal entirely →
        // stalled on passport page with passToken=false. Fix: poll up to MODAL_WAIT_MS,
        // and re-scan EVERY frame on each attempt. The modal can be in any frame.
        const MODAL_WAIT_MS = Number(process.env.KS_MODAL_WAIT_MS || 150000); // 150s total
        const modalDeadline = Date.now() + MODAL_WAIT_MS;
        let modalFrame = null;
        let modalSendBtn = null;
        let attempt = 0;
        while (Date.now() < modalDeadline) {
            attempt++;
            await page.waitForTimeout(1000);
            // Successful redirect can happen without modal — detect and short-circuit.
            try { if (new URL(page.url()).hostname === TARGET_HOST) { log('INFO', 'Redirect to daren detected before modal.'); break; } } catch {}
            for (const fr of page.frames()) {
                const voice = await fr.locator('text=获取语音验证码').count().catch(() => 0);
                const title = await fr.locator('text=手机号验证').count().catch(() => 0);
                if (voice > 0 || title > 0) {
                    modalFrame = fr;
                    modalSendBtn = fr.getByText('获取验证码', { exact: true });
                    log('INFO', `Modal FOUND at attempt ${attempt} in frame: ${fr.url().slice(0, 120)}`);
                    break;
                }
            }
            if (modalFrame) break;
            if (attempt % 20 === 0) log('INFO', `Still waiting for secondary modal... (${Math.round((Date.now() - (modalDeadline - MODAL_WAIT_MS)) / 1000)}s)`);
        }
        if (!modalFrame) {
            log('WARN', `Modal NOT found after ${Math.round(MODAL_WAIT_MS/1000)}s. Dumping frames for diagnosis...`);
            try {
                const dump = [];
                for (const fr of page.frames()) {
                    dump.push(`=== FRAME ${fr.url().slice(0, 150)} ===`);
                    dump.push(await fr.content().catch(() => '(unavailable)'));
                }
                fs.writeFileSync('/tmp/ks-all-frames.html', dump.join('\n'));
                log('INFO', 'All frames dumped to /tmp/ks-all-frames.html');
            } catch (e) { log('WARN', 'frame dump failed: ' + e.message); }
        }
        if (modalFrame) {
            await screenshot(page, '05b-modal-appeared');
            // Diagnostic dump: see the modal's real buttons/text so we can fix precisely
            // if the second code still fails.
            try {
                fs.writeFileSync('/tmp/ks-modal-frame.html', await modalFrame.content());
                log('INFO', 'Modal frame HTML dumped to /tmp/ks-modal-frame.html');
            } catch (e) { log('WARN', 'modal dump failed: ' + e.message); }
            // 2026-12-09: 风控弹窗只有「获取语音验证码」一个按钮，不自动发第二条短信。
            // 由 KS_VOICE_CODE=1 控制：点语音按钮 → 快手打电话报码 → 用户把语音码
            // 写入 KS_SMS_CODE_FILE_2。默认仍先尝试短信按钮（若有）。
            const code2File = process.env.KS_SMS_CODE_FILE_2 || '';
            const useVoice = process.env.KS_VOICE_CODE === '1';
            if (useVoice) {
                const voiceBtn = modalFrame.getByText('获取语音验证码');
                if (await voiceBtn.count() > 0) {
                    log('INFO', 'KS_VOICE_CODE=1 → clicking 获取语音验证码 (KS will call the phone).');
                    await voiceBtn.first().click().catch(e => log('WARN', 'voice click failed: ' + e.message));
                    await page.waitForTimeout(2500);
                    await screenshot(page, '05b2-voice-called');
                } else {
                    log('WARN', 'voice button not found in modal');
                }
            } else if (modalSendBtn && await modalSendBtn.count() > 0) {
                log('INFO', 'Modal has 获取验证码 button — clicking to (re)request SMS code.');
                await modalSendBtn.first().click().catch(e => log('WARN', 'modal 获取验证码 click failed: ' + e.message));
                await page.waitForTimeout(1500);
            } else {
                log('INFO', 'No 获取验证码 button. Waiting for KS_SMS_CODE_FILE_2 (voice code if KS_VOICE_CODE=1).');
            }
            const code2 = code2File ? await ask('二次验证码', code2File) : code;
            log('INFO', `Filling modal with code: ${code2.slice(0, 2)}****`);
            const modalInput = modalFrame.locator('input[placeholder*="验证码"]').last();
            if (await modalInput.count() > 0) {
                await modalInput.fill(code2);
            } else {
                await modalFrame.locator('input:visible').last().fill(code2);
            }
            await page.waitForTimeout(500);
            await screenshot(page, '05c-modal-code-filled');
            const confirmBtn = modalFrame.getByText('确定', { exact: true })
                .or(modalFrame.locator('button:has-text("确定")'));
            if (await confirmBtn.count() > 0) {
                await confirmBtn.first().click();
            } else {
                await modalFrame.locator('text=确定').first().click().catch(() => page.keyboard.press('Enter'));
            }
            log('INFO', 'Secondary verification submitted. Waiting for redirect...');
            await page.waitForTimeout(2000);
        }

        // Step 8: Wait for redirect to daren.kuaishou.com (longer window after modal submit)
        log('INFO', 'Waiting for login redirect...');
        let redirected = false;
        try {
            await page.waitForURL(
                u => {
                    try {
                        return new URL(u.toString()).hostname === TARGET_HOST;
                    } catch { return false; }
                },
                { timeout: 45000 }
            );
            redirected = true;
        } catch {
            log('WARN', `Redirect wait timed out. Current URL: ${page.url()}`);
            await screenshot(page, '06-redirect-timeout');
        }
        if (!redirected) {
            // Try direct navigation — cookie may already be valid even if redirect stalled
            log('INFO', 'Attempting direct navigation to daren (cookie may already be set)...');
            await page.goto('https://daren.kuaishou.com/distribution-plan-list', { timeout: 30000, waitUntil: 'domcontentloaded' }).catch(e => log('WARN', 'direct nav failed: ' + e.message));
            await page.waitForTimeout(3000);
        }

        await page.waitForTimeout(3000);
        await screenshot(page, '07-logged-in');
        log('INFO', `Final URL: ${page.url()}`);

        // Step 9: Verify login BEFORE overwriting auth (2026-12-09: includes() was fooled by redirectURL param)
        let finalHost = '';
        try { finalHost = new URL(page.url()).hostname; } catch {}
        const state = await context.storageState();
        const hasPassToken = (state.cookies || []).some(c => c.name.toLowerCase() === 'passtoken' && c.value);
        const loggedIn = finalHost === TARGET_HOST && hasPassToken;
        log('INFO', `Verify: host=${finalHost} passToken=${hasPassToken} cookies=${state.cookies?.length || 0}`);

        if (!loggedIn) {
            log('ERROR', 'Login NOT verified — refusing to overwrite auth file (old session preserved).');
            await screenshot(page, '08-login-unverified');
            process.exitCode = 2;
        } else {
            ensureParentDirectory(AUTH_FILE);
            await context.storageState({ path: AUTH_FILE });
            const saved = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8'));
            log('OK', `Session saved! ${saved.cookies?.length || 0} cookies → ${AUTH_FILE}`);
            log('OK', 'Login successful!');
        }

    } catch (err) {
        log('ERROR', err.message);
        await screenshot(page, 'error');
        process.exit(1);
    } finally {
        await browser.close();
    }
}

main();
