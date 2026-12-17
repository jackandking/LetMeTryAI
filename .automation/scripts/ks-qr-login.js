#!/usr/bin/env node
/**
 * Kuaishou QR Login Refresh — headed browser, user scans QR.
 *
 * Usage:
 *   node .automation/scripts/ks-qr-login.js
 *
 * Flow:
 *   1. Opens a HEADED Chromium with existing storageState (may auto-login if still valid).
 *   2. Navigates to the daren marketing login/redirect URL.
 *   3. If login needed, user scans the QR in the browser window.
 *   4. Waits for the task-list page marker, then saves storageState
 *      with evaluateAuthOverwrite protection (never lets a degraded
 *      session destroy a healthy auth file).
 */
import fs from 'fs';
import {
    resolveKuaishouAuthFile
} from './runtime-paths.js';
import {
    evaluateAuthOverwrite,
    backupAuthFile
} from './publish-kuaishou-task-utils.js';

const AUTH_FILE = resolveKuaishouAuthFile(import.meta.url);
const LOGIN_URL = 'https://passport.kuaishou.com/pc/account/login?sid=kuaishou.creator.marketing&redirectURL=https%3A%2F%2Fdaren.kuaishou.com%2Fdistribution-plan-list';

function log(tag, msg) {
    console.log(`[ks-qr-login][${new Date().toISOString()}][${tag}] ${msg}`);
}

async function main() {
    const { chromium } = await import('playwright');
    log('INFO', `Auth file: ${AUTH_FILE}`);
    log('INFO', 'Launching HEADED browser — please check the window on screen.');
    log('INFO', 'If a QR code appears, scan it with the Kuaishou app within 3 minutes.');

    const browser = await chromium.launch({
        headless: false,
        args: ['--no-sandbox']
    });

    const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        storageState: fs.existsSync(AUTH_FILE) ? JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8')) : undefined
    });

    const page = await context.newPage();

    try {
        await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
        log('INFO', `Landed on: ${page.url().slice(0, 120)}`);

        // The login page defaults to the PASSWORD tab — the QR code is hidden
        // until 「扫码登录」 is clicked. Click it explicitly.
        try {
            const qrTab = page.getByText('扫码登录', { exact: true }).first();
            await qrTab.click({ timeout: 8000 });
            log('OK', 'Clicked 「扫码登录」 tab — QR code should now be visible.');
        } catch {
            log('WARN', 'Could not find 「扫码登录」 tab (maybe already on QR view); continuing.');
        }
        await page.waitForTimeout(2500);
        await page.screenshot({ path: '/tmp/ks-qr-login-qr.png', fullPage: false }).catch(() => {});
        log('OK', 'QR screenshot captured after settle.');

        // Success = URL host is daren.kuaishou.com (after QR scan the login page
        // always redirects there). Poll the URL instead of waiting for a DOM
        // selector that may not exist on the list page.
        const deadline = Date.now() + 300000; // 5 min
        let onDaren = false;
        let lastLog = 0;
        let lastRefresh = 0;
        while (Date.now() < deadline) {
            const host = new URL(page.url()).host;
            if (host === 'daren.kuaishou.com') { onDaren = true; break; }
            // Kuaishou QR codes expire in ~2 min ("二维码已失效 点击刷新").
            // Auto-click the expired overlay to refresh and keep the QR live.
            const expired = await page.getByText('二维码已失效').first().isVisible().catch(() => false);
            if (expired && Date.now() - lastRefresh > 25000) {
                lastRefresh = Date.now();
                log('REFRESH', 'QR expired — auto-clicking to refresh (throttled 25s).');
                await page.getByText('二维码已失效').first().click().catch(() => {});
                await page.waitForTimeout(2000);
                await page.screenshot({ path: '/tmp/ks-qr-login-qr.png', fullPage: false }).catch(() => {});
            }
            if (Date.now() - lastLog > 15000) {
                lastLog = Date.now();
                log('WAIT', `still on ${host} — waiting for QR scan (${Math.round((deadline - Date.now()) / 1000)}s left)`);
                await page.screenshot({ path: '/tmp/ks-qr-login-state.png', fullPage: false }).catch(() => {});
                if (!expired) await page.screenshot({ path: '/tmp/ks-qr-login-qr.png', fullPage: false }).catch(() => {});
            }
            await page.waitForTimeout(2000);
        }
        if (!onDaren) {
            await page.screenshot({ path: '/tmp/ks-qr-login-timeout.png', fullPage: true }).catch(() => {});
            throw new Error('QR login not completed within 300s — auth file NOT modified. Screenshot: /tmp/ks-qr-login-timeout.png');
        }
        log('OK', 'Redirected to daren.kuaishou.com — login confirmed.');

        const newState = await context.storageState();
        const verdict = evaluateAuthOverwrite(AUTH_FILE, newState);
        if (!verdict.allow) {
            throw new Error(`AUTH_DEGRADED: ${verdict.reason}。旧登录态已保留（${AUTH_FILE}）。`);
        }
        backupAuthFile(AUTH_FILE);
        await context.storageState({ path: AUTH_FILE });
        log('OK', `Login state saved to ${AUTH_FILE} (cookies=${verdict.newHealth.totalCookies}, identity=[${verdict.newHealth.identityCookies.join(',')}])`);
        log('DONE', 'You can close the browser window.');
    } finally {
        await page.waitForTimeout(3000);
        await browser.close();
    }}

main().then(
    () => { log('EXIT', 'success'); process.exit(0); },
    (e) => { log('ERROR', e.message); process.exit(1); }
);
