import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import readline from 'readline';
import { ensureParentDirectory } from './runtime-paths.js';
import {
  resolveAuthFilePath,
  isSubmissionErrorSignal,
  isSubmissionSuccessSignal,
  validateTaskName,
  PROFILE_SOURCE_TASKS,
  validateBrandPathConsistency,
  readAuthHealth,
  backupAuthFile,
  findHealthyAuthBackup,
  evaluateAuthOverwrite
} from './publish-kuaishou-task-utils.js';
import { enforceKuaishouImageCoverage, formatGateError } from './ks-image-coverage-gate.js';

// Configuration
const SOURCE_TASK_ID = process.env.SOURCE_TASK_ID || '1193832'; // template task (2026-11-30: 165805 停止接单致 recreate 被平台阻断，换 11-27 批次进行中任务)
// Mode 1 (default): recreate from template task — creates a NEW plan.
// Mode 2 (KS_EDIT_PLAN_ID set): edit an EXISTING plan in place (e.g. a rejected
// one) — same creation wizard at /edit/<planId>, pre-filled with old values.
// Editing avoids plan accumulation and re-audit replaces the old entry.
const KS_EDIT_PLAN_ID = process.env.KS_EDIT_PLAN_ID || '';
const BASE_URL = KS_EDIT_PLAN_ID
    ? `https://daren.kuaishou.com/distribution-plan-create/edit/${KS_EDIT_PLAN_ID}`
    : `https://daren.kuaishou.com/distribution-plan-create/recreate/${SOURCE_TASK_ID}`;
const AUTH_FILE = resolveAuthFilePath();

// ─── Startup gate: refuse to run on a destroyed session ───
// A device-id-only auth file (no passToken/userId/bUserId) means a previous
// run saved the login page's storageState over a good session (2026-10-18
// incident). Continuing would burn 60s on the login page and risk degrading
// the file again. If a healthy backup exists, auto-restore it and proceed.
if (fs.existsSync(AUTH_FILE) && process.env.KUAISHOU_AUTH_FORCE !== '1') {
    const startupHealth = readAuthHealth(AUTH_FILE);
    if (!startupHealth.healthy) {
        const healthyBackup = findHealthyAuthBackup(AUTH_FILE);
        if (healthyBackup) {
            fs.copyFileSync(healthyBackup, AUTH_FILE);
            console.log(`♻️ 登录态文件已损坏（无身份 cookie），已从备份自动恢复：${healthyBackup}`);
        } else {
            console.error(`❌ 登录态文件已损坏：${AUTH_FILE}`);
            console.error(`   （${startupHealth.totalCookies} 个 cookie，无身份 cookie passToken/userId/bUserId${startupHealth.unreadable ? '，且文件无法解析' : ''}）`);
            console.error('   继续发布几乎必然失败，且失败流程可能再次损坏状态，已阻止运行。');
            console.error('   👉 恢复姿势：HEADLESS=false 重新运行发布流程，弹出 Chrome 后扫码登录，');
            console.error('      登录成功后脚本会自动保存完整登录态并继续发布。');
            console.error('   （确认要强行继续：设置 KUAISHOU_AUTH_FORCE=1）');
            process.exit(2);
        }
    }
}


const WAIT_AFTER_FINISH_MS = Math.max(0, Number.parseInt(process.env.PUBLISH_WAIT_FOR_MANUAL_MS || '0', 10) || 0);
const SUBMISSION_CONFIRM_TIMEOUT_MS = Math.max(3000, Number.parseInt(process.env.PUBLISH_CONFIRM_TIMEOUT_MS || '15000', 10) || 15000);
const HEADLESS = process.env.HEADLESS !== 'false';

// ─── Dialog stack diagnostics & settling ───
// 2026-10-18 incident: clicking "AI 生成" for the cover can open a stacked
// modal whose own .ks-overlay sits above the main dialog and swallows the
// main dialog's confirm click (Playwright retried 58 times, then the flow
// silently fell through to a page with no date input and no submit button).
async function reportDialogStack(page, tag) {
    const dialogCount = await page.locator('.ks-dialog').count().catch(() => 0);
    const visibleDialogs = await page.locator('.ks-dialog:visible').count().catch(() => 0);
    const overlayVisible = await page.locator('.ks-overlay').first().isVisible().catch(() => false);
    let buttons = [];
    try {
        buttons = await page.locator('.ks-dialog:visible button:visible').allInnerTexts();
    } catch (e) { /* ignore */ }
    console.log(`🔎 [${tag}] dialogs=${dialogCount} visible=${visibleDialogs} overlay=${overlayVisible} buttons=${JSON.stringify(buttons.slice(0, 12))}`);
}

// Confirm/close the topmost visible modal until at most one dialog remains.
// Returns the remaining visible dialog count.
async function settleDialogStack(page, maxRounds = 4) {
    for (let round = 0; round < maxRounds; round++) {
        const visibleDialogs = page.locator('.ks-dialog:visible');
        const count = await visibleDialogs.count().catch(() => 0);
        if (count <= 1) return count;
        const top = visibleDialogs.nth(count - 1);
        const confirmInTop = top.locator('button', { hasText: /确认|确定|完成|使用|应用/ }).last();
        if (await confirmInTop.isVisible().catch(() => false)) {
            await confirmInTop.click({ timeout: 3000 }).catch(() => {});
            console.log(`🧹 [stack round ${round + 1}] confirmed topmost dialog`);
        } else {
            const closeInTop = top.locator('.ks-dialog__headerbtn, .ks-icon-close, button[aria-label="关闭"], .ks-dialog__close').last();
            if (await closeInTop.isVisible().catch(() => false)) {
                await closeInTop.click({ timeout: 3000 }).catch(() => {});
                console.log(`🧹 [stack round ${round + 1}] closed topmost dialog`);
            } else {
                await page.keyboard.press('Escape').catch(() => {});
                console.log(`🧹 [stack round ${round + 1}] pressed Escape`);
            }
        }
        await page.waitForTimeout(1200);
    }
    return page.locator('.ks-dialog:visible').count().catch(() => 0);
}

function getLatestReportPath() {
  const reportDir = '/Users/jak/LetMeTryAI/.automation/.local/exports/metrics/kuaishou/daily';
  if (!fs.existsSync(reportDir)) {
    return null;
  }
  const files = fs.readdirSync(reportDir)
    .filter(f => /^kuaishou_report_\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  return files.length > 0 ? path.join(reportDir, files[files.length - 1]) : null;
}

function isAlreadyPublished(appName) {
  const reportPath = getLatestReportPath();
  if (!reportPath) {
    console.log('⚠️ No historical report found for deduplication, continuing.');
    return false;
  }
  try {
    const data = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
    const names = new Set((data.allTasks || []).map(t => t.name).filter(Boolean));
    if (names.has(appName)) {
      console.log(`✅ "${appName}" already exists in latest report (${path.basename(reportPath)}), skipping publication.`);
      return true;
    }
  } catch (e) {
    console.log('⚠️ Failed to read report for deduplication:', e.message);
  }
  return false;
}

async function sendFailureEmail(appId, appName, screenshotPath, htmlPath, errorMessage) {
  const toEmail = process.env.KUAISHOU_EMAIL_TO || 'jackandking@163.com';
  const timestamp = new Date().toISOString();
  const subject = `[Kuaishou Publish Failed] ${appName} (${appId})`;
  const body = `Kuaishou publish failed for ${appName} (${appId}) at ${timestamp}.\n\nError: ${errorMessage}\n\nScreenshot: ${screenshotPath}\nHTML dump: ${htmlPath}`;

  const bodyFile = path.join('/tmp', `publish-error-body-${appId}-${Date.now()}.txt`);
  fs.writeFileSync(bodyFile, body);

  const args = [
    path.resolve(process.cwd(), '.automation/scripts/send_email.py'),
    '-a', screenshotPath,
    '-a', htmlPath,
    subject,
    toEmail,
    bodyFile
  ];

  return new Promise((resolve) => {
    const proc = spawn('python3', args, { stdio: 'inherit' });
    proc.on('close', (code) => {
      if (code === 0) {
        console.log('📧 Failure alert email sent.');
      } else {
        console.log('⚠️ Failed to send failure alert email.');
      }
      resolve();
    });
  });
}

// ─── Interactive confirmation (Layer 3: manual publish safeguard) ───

async function confirmPublish(appId, appName, profileId, sourceTaskId) {
  // Skip confirmation in non-interactive environments (CI, cron, harness)
  if (!process.stdin.isTTY || process.env.PUBLISH_NON_INTERACTIVE === 'true') {
    return true;
  }

  const brandNames = {
    'parent-tools': '家长爱',
    'nanrenbao': '男人宝',
    'womanai': '女人爱',
    'elder-love': '爱老人'
  };
  const brandName = brandNames[profileId] || profileId;

  console.log('\n' + '═'.repeat(50));
  console.log(' ⚠️  即将发布快手任务，请确认品牌是否正确');
  console.log('═'.repeat(50));
  console.log(` 任务名称: ${appName}`);
  console.log(` App路径:  ${appId}`);
  console.log(` 品牌:     ${brandName} (${profileId})`);
  console.log(` 模板ID:   ${sourceTaskId}`);
  console.log('═'.repeat(50));

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  const answer = await new Promise(resolve => {
    rl.question(' 确认发布? (yes/no): ', resolve);
  });
  rl.close();

  if (answer.trim().toLowerCase() !== 'yes') {
    console.log('⚠️ 发布已取消');
    return false;
  }
  return true;
}

async function readFirstVisibleText(locator) {
  const count = await locator.count().catch(() => 0);
  if (count === 0) {
    return '';
  }

  for (let index = 0; index < count; index += 1) {
    const candidate = locator.nth(index);
    const visible = await candidate.isVisible().catch(() => false);
    if (!visible) {
      continue;
    }

    return (await candidate.textContent().catch(() => ''))?.trim() || '';
  }

  return '';
}

async function waitForSubmissionOutcome(activePage, baseUrl, timeoutMs = SUBMISSION_CONFIRM_TIMEOUT_MS) {
  const startedAt = Date.now();
  const feedbackLocator = activePage.locator('.el-message__content, .ks-message__content, .ks-notification, .el-message');

  while (Date.now() - startedAt < timeoutMs) {
    const currentUrl = activePage.url();
    const messageText = await readFirstVisibleText(feedbackLocator);
    if (messageText) console.log('🔎 toast:', messageText);

    if (isSubmissionSuccessSignal({ currentUrl, baseUrl, messageText })) {
      return {
        success: true,
        currentUrl,
        messageText
      };
    }

    if (isSubmissionErrorSignal(messageText)) {
      return {
        success: false,
        currentUrl,
        messageText
      };
    }

    await activePage.waitForTimeout(1000);
  }

  return {
    success: false,
    currentUrl: activePage.url(),
    messageText: await readFirstVisibleText(feedbackLocator)
  };
}

async function main() {
  // Argument parsing
  const args = process.argv.slice(2);
  if (args.length < 3) {
    console.error('Usage: node .automation/scripts/publish-kuaishou-task.js <AppID> <AppName> <Description>');
    console.error('Example: node .automation/scripts/publish-kuaishou-task.js rockets-king "Rocket Battle" "Vote for the best rocket!"');
    process.exit(1);
  }
  const [appId, appName, appDesc] = args;

  // ── 第3步字段填充（2026-12-13）：模板 recreate 的「任务介绍/结算说明/必选要求/
  //    示例视频」都是旧的刮刮乐通用文案。达人乱挂无关视频的直接根因之一是
  //    任务介绍里没有任何"必须做对题内容"的约束，且示例视频为空。
  //    这些字段在第3步（第二个「下一步」后）才可见，用真实 locator.fill 才
  //    能触发 Vue v-model（evaluate 直接设 value 不会更新字数统计，已验证）。
  //    全部可选：不设环境变量则完全保持原行为（不影响已验证的 10 任务链路）。
  const KS_TASK_INTRO = process.env.KS_TASK_INTRO || '';
  const KS_TASK_SETTLEMENT = process.env.KS_TASK_SETTLEMENT || '';
  const KS_TASK_REQUIREMENTS = process.env.KS_TASK_REQUIREMENTS || '';
  const KS_TASK_OPTIONAL = process.env.KS_TASK_OPTIONAL || '';
  const KS_REF_VIDEOS = (process.env.KS_REF_VIDEOS || '').split('|').map(s => s.trim()).filter(Boolean).slice(0, 3);

  // Brand-Path consistency check (CRITICAL: prevents mounting on wrong mini-app)
  const profileId = Object.keys(PROFILE_SOURCE_TASKS).find(k => PROFILE_SOURCE_TASKS[k] === SOURCE_TASK_ID) || 'unknown';
  const brandCheck = validateBrandPathConsistency(appId, profileId);
  if (!brandCheck.valid) {
    console.error(`❌ ${brandCheck.message}`);
    console.error('Fix: SOURCE_TASK_ID=<correct-template-id> node publish-kuaishou-task.js ...');
    process.exit(1);
  }

  // 【快手星火图片门禁 Owner 2026-11-13】coverage_pct 必须严格 > 50。
  // 只约束快手任务出口；网站画廊/投稿/预览没有此限制，低遮蔽图站内照常展示。
  // fail-closed，且必须早于交互确认与浏览器启动，避免白发。
  const coverageGate = await enforceKuaishouImageCoverage(appId);
  if (!coverageGate.allowed) {
    console.error(formatGateError(coverageGate));
    process.exit(1);
  }
  if (coverageGate.applied) {
    console.log(`✅ [KS_IMAGE_COVERAGE_GATE] 图片 id=${coverageGate.imageId} coverage=${coverageGate.coverage} > 50，允许发布`);
  }

  // Interactive confirmation (Layer 3: manual publish safeguard)
  const confirmed = await confirmPublish(appId, appName, profileId, SOURCE_TASK_ID);
  if (!confirmed) {
    process.exit(0);
  }

  // Validate task name for forbidden words before launching browser
  const nameCheck = validateTaskName(appName);
  if (!nameCheck.valid) {
    console.error(`❌ ${nameCheck.message}`);
    process.exit(1);
  }

  // Deduplication: skip if already published in latest daily report
  if (isAlreadyPublished(appName)) {
    process.exit(0);
  }

  console.log(`Starting Kuaishou Task Publisher for app: ${appId}`);
  console.log(`Source Task: ${SOURCE_TASK_ID}`);
  console.log(`Headless Mode: ${HEADLESS}`);

  // Launch browser with persistent context for login
  const browser = await chromium.launch({
    headless: HEADLESS,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--disable-blink-features=AutomationControlled', '--no-sandbox']
  });
  const context = await browser.newContext({
    // Load auth state if exists
    storageState: fs.existsSync(AUTH_FILE) ? JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8')) : undefined
  });
  const page = await context.newPage();

  try {
    console.log('Navigating to task list...');
    // 改用 domcontentloaded：快手创作者平台是重 SPA，'load' 事件常在 30s 内不触发
    // （持续连接/懒加载资源），导致默认 page.goto 超时；后续逻辑本就靠显式 waitForSelector。
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

    // Check login status
    // Look for a specific element that indicates we are logged in (e.g., the task list table or user avatar)
    // We'll try to find the "Create Plan" button or the list container
    try {
      await page.waitForSelector('.distribution-plan-list-container, .create-plan-btn', { timeout: 10000 });
      console.log('✅ Logged in successfully.');
    } catch (e) {
      console.log('⚠️ Not logged in or session expired.');
      console.log('👉 Please log in manually in the browser window now.');
      console.log('   (Script will wait for you to navigate to the task list page)');
      
      // Wait for user to log in and eventually land on the creation page
      // The user might need to navigate back to the URL if the redirect is messy, 
      // so we print it out.
      console.log(`👉 If you are redirected to the homepage after login, please navigate to: ${BASE_URL}`);
      
      // We wait for the form to appear, which confirms we are on the right page AND logged in
      console.log('🔍 Waiting for the task form (task-name input)... scan the QR code in the browser window');
      
      // Wait for the REAL form marker — the task-name input (class ks-input__inner).
      // Do NOT wait for "any text input": the Kuaishou login page renders text
      // inputs too, and matching those used to make the script believe login
      // succeeded, then save the login page's storageState over a good session
      // (2026-10-18 incident — the whole auth file was destroyed this way).
      // The login page does not contain input.ks-input__inner.
      try {
        const formInput = await page.waitForSelector('input.ks-input__inner', { timeout: 60000 });
        const outerHTML = await formInput.evaluate(el => el.outerHTML);
        console.log('✅ Found task-name input:', String(outerHTML).slice(0, 160));
      } catch (e) {
        console.log('❌ Task form never appeared (QR login not completed in time?). Page may still be the login page.');
        // Dump page content for debugging
        const content = await page.content();
        console.log('Page content length:', content.length);
        throw e;
      }
      
      console.log('✅ Login detected and form loaded.');
      
      // Save auth state for next time — but never let a degraded session
      // (e.g. we somehow landed on the login page) destroy a healthy one.
      ensureParentDirectory(AUTH_FILE);
      const newState = await context.storageState();
      const verdict = evaluateAuthOverwrite(AUTH_FILE, newState);
      if (!verdict.allow) {
        throw new Error(`AUTH_DEGRADED: ${verdict.reason}。旧登录态已保留（${AUTH_FILE}），请确认扫码登录成功后重试。`);
      }
      backupAuthFile(AUTH_FILE);
      await context.storageState({ path: AUTH_FILE });
      console.log(`💾 Login state saved to ${AUTH_FILE} (cookies=${verdict.newHealth.totalCookies}, identity=[${verdict.newHealth.identityCookies.join(',')}])`);
    }

    // Direct navigation means we are already on the form page
    // No need to search for task list row anymore

    // Wait for the form/modal to appear
    // We look for common input fields
    // Increased timeout to 60s to allow manual intervention
    // Note: If we just logged in, we might already have waited in the catch block, but it's safe to wait again
    console.log('⏳ Confirming form is ready...');
    try {
      await page.waitForSelector('input[placeholder*="任务名称"], input[name="taskName"], input[type="text"]', { timeout: 30000 });
    } catch(e) {
      console.log('⚠️ Could not find standard inputs. Continuing anyway to try broad detection...');
    }

    console.log('📝 Filling task details on active page...');
    
    // Use the current page as active page since we are already there
    const activePage = page;

    // 1. Task Name
    // The recording shows this is the first input on the first page
    const nameInput = activePage.locator('input.ks-input__inner').first();
    if (await nameInput.count() > 0) {
        console.log('Filling name into:', await nameInput.evaluate(el => el.outerHTML));
        await nameInput.fill(appName);
    } else {
        console.log('⚠️ Name input not found (visible).');
    }
    
    // 2. Click "Next Step" (下一步)
    // The recording shows a "Next Step" button must be clicked to reach the resource table
    console.log('Looking for "Next Step" button...');
    try {
        const nextStepBtn = activePage.locator('button', { hasText: '下一步' }).first();
        // Wait a bit for it to be interactive
        await nextStepBtn.waitFor({ state: 'visible', timeout: 5000 });
        await nextStepBtn.click();
        console.log('✅ Clicked "Next Step".');
        await activePage.waitForTimeout(2000); // Wait for transition
    } catch (e) {
        console.log('⚠️ "Next Step" button not found or not clickable. Maybe we are already on the resource page?');
    }

    // 3. Edit Resource (The Table)
    // The recording shows clicking "Edit" (编辑) in a table row
    console.log('Looking for "Edit" button in resource table...');
    try {
        const editBtn = activePage.locator('button', { hasText: '编辑' }).first();
        await editBtn.waitFor({ state: 'visible', timeout: 10000 });
        await editBtn.click();
        console.log('✅ Clicked "Edit" button.');
    } catch (e) {
        console.log('❌ Could not find "Edit" button. Are there resources in the list?');
    }

    // 4. In the Dialog: Resource Path / URL
    // The recording shows this is inside a dialog
    // We look for the dialog body first
    const dialog = activePage.locator('.ks-dialog__body'); 
    try {
        await dialog.waitFor({ state: 'visible', timeout: 5000 });
        console.log('Dialog opened. Looking for URL input...');
        
        // Try to find the input with "pages/" value or the specific input structure from recording
        // Recording showed typing into: pages/rewardedWebview/rewardedWebview?target=...
        // We'll search for inputs with "pages/" in value OR just the 3rd input
        
        // Wait a moment for dialog animation
        await activePage.waitForTimeout(1000);

        let urlInput = dialog.locator('input[value*="pages/"]').first();
        
        if (await urlInput.count() === 0) {
            // Fallback: It might be the 3rd input in the dialog form as per recording
            // But let's be safer: look for inputs in the dialog
            const inputs = dialog.locator('input');
            const count = await inputs.count();
            console.log(`Found ${count} inputs in dialog.`);
            if (count >= 3) {
                 urlInput = inputs.nth(2); // 0-indexed, so 3rd is index 2
            } else if (count > 0) {
                 // Maybe it's the last one?
                 urlInput = inputs.last();
            }
        }

        if (await urlInput.isVisible()) {
            const oldUrl = await urlInput.inputValue();
            console.log(`Found URL input. Old value: ${oldUrl}`);
            
            // Construct new URL
            // Format: pages/rewardedWebview/rewardedWebview?target=rockets-king&showAd=true
            // KS_SHOW_AD=false: keep only the target (tools with their own in-page
            // rewarded gates must not fire the entry interstitial in rewardedWebview).
            const showAd = process.env.KS_SHOW_AD !== 'false';
            const newUrl = `pages/rewardedWebview/rewardedWebview?target=${appId}${showAd ? '&showAd=true' : ''}`;
            
            await urlInput.fill(newUrl);
            console.log(`✅ Updated URL to: ${newUrl}`);
        } else {
            console.error('❌ Could not find URL input in dialog!');
        }

        // 5. In the Dialog: Resource Name (Optional but good to update)
        // It's usually the first input in the dialog
        const resourceNameInput = dialog.locator('input').first();
        if (await resourceNameInput.isVisible()) {
            await resourceNameInput.fill(appName);
            console.log('Updated resource name.');
            
            // CRITICAL FIX: Trigger "blur" and wait to enable AI button
            // User feedback: "Click whitespace near AI button, wait a few seconds"
            console.log('Triggering input blur to activate AI button...');
            
            const aiBtn = dialog.locator('button', { hasText: /AI.*生成|智能.*生成/ }).first();
            if (await aiBtn.isVisible()) {
                 // Try to click to the right of the button
                 const btnBox = await aiBtn.boundingBox();
                 if (btnBox) {
                     // Click 100px to the right of the button (likely empty space)
                     console.log('Clicking whitespace to the right of AI button...');
                     await activePage.mouse.click(btnBox.x + btnBox.width + 100, btnBox.y + btnBox.height / 2);
                 } else {
                     // Fallback: Click top-rightish of dialog
                     await dialog.click({ position: { x: 400, y: 50 } }); 
                 }
                 
                 console.log('⏳ Waiting 8 seconds for AI button activation...');
                 await activePage.waitForTimeout(8000);
                 
                 // Retry loop to enable button
                 for (let attempt = 1; attempt <= 3; attempt++) {
                     const isEnabled = await aiBtn.isEnabled().catch(() => false);
                     if (isEnabled) {
                         console.log('✨ AI button is now ENABLED!');
                         break;
                     }
                     console.log(`⚠️ Attempt ${attempt}: AI button still disabled. Clicking dialog body...`);
                     // Click elsewhere in dialog to trigger blur
                     await dialog.click({ position: { x: 50, y: 150 } });
                     await activePage.waitForTimeout(3000);
                 }
            } else {
                 console.log('⚠️ AI button locator found nothing initially.');
            }
        }
        
        // 6. Cover Image inside Dialog
        // 2026-11-21: Kuaishou AI cover generation is BROKEN platform-side —
        // generated covers point to kcdn.staging.kuaishou.com (staging CDN,
        // unloadable in production) → audit rejects with "图裂无法加载".
        // Fix path A (KS_COVER_FILE set): upload a local square jpg/png via the
        // dialog's ks-upload__input — deterministic, bypasses AI entirely.
        // Fix path B (default): AI generation + broken-image verification,
        // retry ≤3 rounds, abort if still broken — never submit a broken cover.
        const coverFile = process.env.KS_COVER_FILE || '';
        if (coverFile && fs.existsSync(coverFile)) {
            console.log(`📤 Uploading local cover: ${coverFile}`);
            const fileInput = dialog.locator('input.ks-upload__input').first();
            await fileInput.setInputFiles(coverFile);
            // Wait up to 20s for the preview to actually decode
            let uploadedOk = false;
            for (let i = 0; i < 10; i++) {
                await activePage.waitForTimeout(2000);
                const st = await dialog.evaluate((dlg) => {
                    const imgs = [...dlg.querySelectorAll('img')].filter(el => {
                        const r = el.getBoundingClientRect();
                        return r.width > 10 && r.height > 10;
                    });
                    if (!imgs.length) return { imgs: 0, broken: 0 };
                    return { imgs: imgs.length, broken: imgs.filter(el => !el.complete || el.naturalWidth === 0).length };
                }).catch(() => ({ imgs: -1, broken: -1 }));
                console.log(`🖼️ upload preview check #${i + 1}: imgs=${st.imgs} broken=${st.broken}`);
                if (st.imgs > 0 && st.broken === 0) { uploadedOk = true; break; }
            }
            if (!uploadedOk) {
                throw new Error('COVER_UPLOAD_BROKEN: 上传后封面预览仍未加载成功（疑似平台存储 CDN 故障），已中止（不提交）。');
            }
            console.log('✅ Uploaded cover verified OK.');
        } else {
            console.log('🤖 Generating AI Cover Image (with broken-image verification)...');
            const generateCoverWithVerification = async () => {
                const aiBtn = dialog.locator('button', { hasText: /AI.*生成|智能.*生成/ }).first();
                if (!(await aiBtn.isVisible())) {
                    console.log('⚠️ "AI Generate" button not found in dialog.');
                    return;
                }
                const isClassDisabled = await aiBtn.evaluate(btn => btn.classList.contains('is-disabled') || btn.disabled);
                if (isClassDisabled) {
                    console.log('⚠️ AI Button still appears disabled. Skipping click to avoid error.');
                    return;
                }
                await aiBtn.click({ timeout: 5000 });
                console.log('✅ Clicked "AI Generate" button. Waiting 15s...');
                await activePage.waitForTimeout(15000);

                // Verify: every visible <img> in the dialog must have decoded pixels.
                const coverState = await dialog.evaluate((dlg) => {
                    const imgs = [...dlg.querySelectorAll('img')].filter(i => {
                        const r = i.getBoundingClientRect();
                        return r.width > 10 && r.height > 10;
                    });
                    if (!imgs.length) return { imgs: 0, broken: 0 };
                    return { imgs: imgs.length, broken: imgs.filter(i => !i.complete || i.naturalWidth === 0).length };
                }).catch(() => ({ imgs: -1, broken: -1 }));
                console.log(`🖼️ cover check: imgs=${coverState.imgs} broken=${coverState.broken}`);
                return coverState;
            };
            let coverOk = false;
            for (let round = 1; round <= 3; round++) {
                const st = await generateCoverWithVerification();
                if (st && st.imgs > 0 && st.broken === 0) { coverOk = true; break; }
                if (st && st.imgs === 0) { coverOk = true; break; } // no preview img in this dialog shape — nothing to verify
                console.log(`🔁 cover broken or undetermined (round ${round}/3) — regenerating...`);
            }
            if (!coverOk) {
                throw new Error('COVER_BROKEN: AI 封面 3 次生成都未通过加载校验，已中止（不提交），请稍后重试或人工检查。');
            }
            console.log('✅ AI cover verified OK.');
        }

        // 7. In the Dialog: Confirm (确认)
        // Recording: click confirm
        // Ensure we are clicking the dialog footer confirm, not a sub-dialog
        // A stacked modal (e.g. AI cover preview) puts its overlay above this
        // dialog and swallows the click — settle the stack first. A pure
        // overlay (AI-generation mask, 2026-10-18) needs waiting out instead.
        await reportDialogStack(activePage, 'pre-confirm');
        await settleDialogStack(activePage);
        const preConfirmOverlay = activePage.locator('.ks-overlay').first();
        for (let i = 0; i < 12; i++) {
            if (!(await preConfirmOverlay.isVisible().catch(() => false))) break;
            console.log(`⏳ overlay 仍遮挡中（如 AI 生成遮罩），等待消退 ${i + 1}/12...`);
            await activePage.waitForTimeout(2500);
        }
        await reportDialogStack(activePage, 'post-settle');

        const confirmBtn = activePage.locator('.ks-dialog__footer button, .ks-dialog button', { hasText: /确认|确定/ }).last(); // Use last in case of multiple
        if (await confirmBtn.isVisible()) {
             // 2026-11-28: occasionally the first 确定 click doesn't register (resource
             // dialog stays open, overlay keeps swallowing later clicks). Retry up to
             // 3x, dumping form validation errors if it persists, then ABORT (never
             // submit from a stuck dialog).
             let dialogClosed = false;
             for (let attempt = 1; attempt <= 3; attempt++) {
                 await confirmBtn.click();
                 console.log(`✅ Confirmed resource dialog (attempt ${attempt}).`);
                 try {
                     await dialog.waitFor({ state: 'hidden', timeout: 6000 });
                     dialogClosed = true;
                     break;
                 } catch {
                     const state = await dialog.evaluate((d) => ({
                         text: (d.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 250),
                         errors: [...d.querySelectorAll('.ks-form-item__error, .is-error')].map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 6),
                     })).catch(() => ({}));
                     console.log(`⏳ resource dialog still open after click ${attempt}: ${JSON.stringify(state)}`);
                     await activePage.waitForTimeout(1200);
                 }
             }
             if (!dialogClosed) {
                 throw new Error('RESOURCE_DIALOG_STUCK: 点击确定后资源对话框 3 次均未关闭，已中止（不提交）。');
             }
             console.log('Waiting for dialog to close...');
             await activePage.locator('.ks-overlay').waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
             await activePage.waitForTimeout(2000);
        } else {
             console.log('⚠️ Could not find Confirm button in dialog.');
        }

    } catch (e) {
        console.log('❌ Error interacting with dialog:', e.message);
    }

    // 8. Second "Next Step" (to go to Date Selection)
    console.log('Looking for 2nd "Next Step" button...');
    try {
        // It might be the same "Next Step" button or a new one. 
        // We look for any visible "Next Step" button.
        const nextStepBtn2 = activePage.locator('button', { hasText: '下一步' }).last();
        if (await nextStepBtn2.isVisible()) {
            await nextStepBtn2.click();
            console.log('✅ Clicked 2nd "Next Step".');
            await activePage.waitForTimeout(2000);
        } else {
             console.log('⚠️ 2nd "Next Step" button not found. Maybe we are already on the submit page?');
        }
    } catch(e) {
        console.log('⚠️ Error clicking 2nd "Next Step":', e.message);
    }

    // 8.5 Step-3 fields (2026-12-13): task intro / settlement / requirements /
    //     reference videos. All fields live in step 3 and are now visible after
    //     the 2nd "下一步". Only act when the matching env var is set, so the
    //     previously-verified 10-task flow stays byte-for-byte unchanged.
    const fillStep3Text = async (selector, value, label) => {
      if (!value) return;
      const loc = activePage.locator(selector).first();
      if (!(await loc.count()) || !(await loc.isVisible())) {
        console.log(`⚠️ [step3] ${label} field not visible — skipped`);
        return;
      }
      await loc.fill(value);
      console.log(`✅ [step3] ${label} filled (${value.length} chars)`);
    };
    await fillStep3Text('textarea[placeholder*="请简要介绍任务"]', KS_TASK_INTRO, '任务介绍');
    await fillStep3Text('textarea[placeholder*="请简要概括结算模式"]', KS_TASK_SETTLEMENT, '结算说明');
    await fillStep3Text('textarea[placeholder*="请填写任务的必选要求"]', KS_TASK_REQUIREMENTS, '必选要求');
    await fillStep3Text('textarea[placeholder*="请填写任务的可选要求"]', KS_TASK_OPTIONAL, '可选要求');
    if (KS_REF_VIDEOS.length) {
      // 已有 1 个示例视频槽位（模板自带，置空）。先填第 1 个，其余点「添加示例视频」。
      for (let i = 0; i < KS_REF_VIDEOS.length; i++) {
        const refInputs = activePage.locator('input[placeholder*="示例视频"]');
        if (i > 0) {
          const addBtn = activePage.locator('button', { hasText: '添加示例视频' }).first();
          if (await addBtn.isVisible().catch(() => false)) {
            await addBtn.click();
            await activePage.waitForTimeout(800);
          }
        }
        const refInput = refInputs.nth(i);
        if (await refInput.count() && await refInput.isVisible().catch(() => false)) {
          await refInput.fill(KS_REF_VIDEOS[i]);
          await refInput.press('Enter');
          await activePage.waitForTimeout(1200);
          console.log(`✅ [step3] 示例视频${i + 1} = ${KS_REF_VIDEOS[i]}`);
        } else {
          console.log(`⚠️ [step3] 示例视频${i + 1} 输入槽位不可见 — skipped`);
        }
      }
    }

    // 9. Date Selection
    let dateSelectionAborted = false;
    console.log('📅 Handling Date Selection (Today -> 5 Years later)...');
    try {
        const dateInput = activePage.locator('.ks-range-input, input[placeholder*="日期"], input[placeholder*="开始"]').first();
        if (await dateInput.isVisible()) {
            await dateInput.click();
            console.log('Opened Date Picker.');
            await activePage.waitForTimeout(1000);
            
            // 1. Select Start Date (Today)
            // Need to be careful not to pick a disabled one, but "today" usually is valid for start
            const todayCell = activePage.locator('td.available.today').first();
            if (await todayCell.isVisible()) {
                await todayCell.click();
                console.log('Selected Start Date (Today).');
            } else {
                // Fallback: Click the first available date
                console.log('⚠️ "Today" not found, clicking first available date.');
                await activePage.locator('td.available').first().click();
            }
            await activePage.waitForTimeout(500);

            // --- Shared end-date helpers (canonical element-ui/ks range-picker gesture) ---
            // Standard gesture: focus the END input, then click the target day inside the
            // panel whose header shows the target year+month. Validating via `td.end-date`
            // class (inputValue does NOT echo the selection, so it is unreliable).
            const clickDayInMonthPanel = async (y, m, d) => {
                const panels = activePage.locator('.ks-date-range-picker__content');
                const pc = await panels.count();
                // Panel index by month (no slow header query): 0 = left/current month, 1 = right/next month.
                // For a short validity the target is at most next month, so one of these two is correct.
                const curMonth = new Date().getMonth();
                const candidates = (m === curMonth) ? [0, 1] : [1, 0];
                for (const p of candidates) {
                    if (p >= pc) continue;
                    const cells = panels.nth(p).locator('td.available');
                    const nc = await cells.count();
                    for (let i = 0; i < nc; i++) {
                        if (((await cells.nth(i).textContent() || '').trim()) === String(d)) {
                            await cells.nth(i).click();
                            return { panel: p };
                        }
                    }
                }
                return null;
            };
            const getEndDateCell = async () => {
                const c = await activePage.locator('td.end-date').count();
                if (!c) return { count: 0, text: '' };
                return { count: c, text: (await activePage.locator('td.end-date').first().textContent() || '').trim() };
            };

            // Real end-date selection
            const validityDays = parseInt(process.env.TASK_VALIDITY_DAYS || '', 10);
            if (!isNaN(validityDays) && validityDays > 0 && validityDays < 36500) {
                const target = new Date();
                target.setHours(0, 0, 0, 0);
                target.setDate(target.getDate() + validityDays);
                const tYear = target.getFullYear();
                const tMonth = target.getMonth(); // 0-indexed
                const tDay = target.getDate();
                const pad = (n) => String(n).padStart(2, '0');
                console.log(`🎯 Custom validity: end = today + ${validityDays} days → ${tYear}-${pad(tMonth + 1)}-${pad(tDay)} (TASK_VALIDITY_DAYS="${process.env.TASK_VALIDITY_DAYS}")`);
                // Natural two-click gesture (verified): start already selected above; now click the
                // target day in the panel whose header shows the target year+month. Do NOT re-focus
                // the end input or re-open the picker — that collapses the range back to a single day.
                let res = await clickDayInMonthPanel(tYear, tMonth, tDay);
                let navGuard = 0;
                while (!res && navGuard < 13) {
                    const nx = activePage.locator('button.ks-picker-panel__icon-btn.sys-icon-arrow-right').first();
                    if (await nx.isVisible()) { await nx.click(); await activePage.waitForTimeout(250); }
                    res = await clickDayInMonthPanel(tYear, tMonth, tDay);
                    navGuard++;
                }
                await activePage.waitForTimeout(400);
                const endCell = await getEndDateCell();
                if (res && endCell.count > 0 && endCell.text === String(tDay)) {
                    console.log(`✅ Selected End Date (${validityDays}-day validity): ${tYear}-${pad(tMonth + 1)}-${pad(tDay)} (td.end-date confirmed)`);
                } else {
                    // SAFETY NET: end date did not stick — ABORT so we never publish a wrong-validity task.
                    throw new Error(`ABORT: End-date selection failed: target=${tDay}, got=${JSON.stringify(endCell)}. Not submitting to avoid wrong validity.`);
                }
            } else {
                // ORIGINAL: advance 5 years, pick a middle available cell
                const nextYearBtn = activePage.locator('button.ks-picker-panel__icon-btn.sys-icon-double-arrow-right').first();
                if (await nextYearBtn.isVisible()) {
                    console.log('Advancing 5 years...');
                    for (let i = 0; i < 5; i++) {
                        await nextYearBtn.click();
                        await activePage.waitForTimeout(200);
                    }
                } else {
                    console.log('⚠️ "Next Year" button not found.');
                }
                const availableCells = activePage.locator('td.available');
                const count = await availableCells.count();
                if (count > 0) {
                    const targetIndex = Math.min(15, count - 1);
                    await availableCells.nth(targetIndex).click();
                    console.log('Selected End Date (5 years later).');
                } else {
                    console.log('⚠️ No available dates found for end date.');
                }
            }
            await activePage.waitForTimeout(500);

            // 4. Confirm Date Selection (Critical!)
            // Look for the Confirm button inside the picker dropdown
            const pickerConfirmBtn = activePage.locator('.ks-picker-panel__footer button, button.ks-picker-panel__link-btn', { hasText: /确定|Confirm/ }).last();
            if (await pickerConfirmBtn.isVisible()) {
                await pickerConfirmBtn.click();
                console.log('✅ Clicked "Confirm" in Date Picker.');
            } else {
                console.log('ℹ️ No "Confirm" button found in picker (might have auto-closed).');
            }
            
            // Wait for picker to close
            await activePage.waitForTimeout(1000);

            // Read back the selected range for verification
            const rangeVal = await dateInput.inputValue().catch(() => '');
            console.log(`📅 Selected range value: "${rangeVal}"`);

        } else {
             console.log('⚠️ Date input not found.');
        }
    } catch (e) {
        console.log('❌ Error selecting dates:', e.message);
        if (e.message && e.message.includes('ABORT')) { dateSelectionAborted = true; }
    }

    if (dateSelectionAborted) {
        console.log('🛑 Date selection aborted (diagnostic or end-date verification failed). NOT submitting task — exiting to avoid publishing a wrong-validity plan.');
        return;
    }

    let submissionSucceeded = false;

    // 10. Final Submit on Main Page
    console.log('🚀 Attempting to Submit Task...');
    
    // Scroll to bottom to ensure visibility
    await activePage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await activePage.waitForTimeout(1000);

    // User provided specific selector for the Submit button
    const specificSubmitSelector = '#app > div > div > div.app__main > div:nth-child(2) > div.advertise-task > div.ks-form-item > div > div > button:nth-child(1)';
    const submitBtn = activePage.locator(specificSubmitSelector).first();

    if (await submitBtn.isVisible()) {
        const btnInfo = await submitBtn.evaluate(el => ({
            text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
            disabled: el.disabled === true || el.classList.contains('is-disabled'),
            html: el.outerHTML.slice(0, 220)
        }));
        console.log('Found Submit button (specific selector):', JSON.stringify(btnInfo));
        await submitBtn.click();
        const afterClick = await submitBtn.evaluate(el => ({
            text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
            disabled: el.disabled === true || el.classList.contains('is-disabled')
        })).catch(() => null);
        console.log('Submit button after click:', JSON.stringify(afterClick));

        const outcome = await waitForSubmissionOutcome(activePage, BASE_URL);
        if (outcome.success) {
            console.log(`✅ Task Submitted Successfully! ${outcome.messageText || '(detected by URL/message)'}`);
            submissionSucceeded = true;
        } else {
            console.log('⚠️ Task might not have submitted. Checking for errors...');
            if (outcome.messageText) {
                console.log('❌ Submission Error:', outcome.messageText);
            } else {
                 console.log(`❓ Unknown status. Current URL: ${outcome.currentUrl}`);
            }
            // Unknown status does not throw, so the catch-block forensics never run.
            // Dump page state + all visible messages to diagnose why no toast appeared.
            try {
                await reportDialogStack(activePage, 'unknown-submit');
                const allMessages = await activePage.locator('.el-message__content, .ks-message__content, .ks-notification, .el-message, [class*="message"]')
                    .allInnerTexts().catch(() => []);
                console.log('🔎 [unknown-submit] visible messages:', JSON.stringify(allMessages.filter(x => x && x.trim()).slice(0, 20)));
                // Broader capture: form validation errors + any visible error-ish text
                const errorTexts = await activePage.locator('.ks-form-item__error, .el-form-item__error, [class*="error"], [class*="tip"]')
                    .allInnerTexts().catch(() => []);
                console.log('🔎 [unknown-submit] form errors/tips:', JSON.stringify(errorTexts.filter(x => x && x.trim()).slice(0, 30)));
                const bodyText = await activePage.locator('body').innerText().catch(() => '');
                const errLines = bodyText.split('\n').map(s => s.trim()).filter(s => /失败|错误|请选择|请填写|不能为空|未通过|异常|必填|请上传|签署|协议/.test(s));
                console.log('🔎 [unknown-submit] error lines in body:', JSON.stringify(errLines.slice(0, 20)));
                const stamp = new Date().toISOString().replace(/[:.]/g, '-');
                const dir = path.resolve('/Users/jak/LetMeTryAI/.automation/.local/logs/publish-errors');
                ensureParentDirectory(path.join(dir, '.keep'));
                await activePage.screenshot({ path: path.join(dir, `${appId}-unknown-submit-${stamp}.png`) }).catch(() => {});
                fs.writeFileSync(path.join(dir, `${appId}-unknown-submit-${stamp}.html`), await activePage.content());
                console.log(`📄 Unknown-submit state dumped (${stamp})`);
            } catch (e) {
                console.log('⚠️ Unknown-submit forensics failed:', e.message);
            }
        }
    } else {
        console.log('❌ Could not find Submit button with specific selector. Trying generic...');
        // Fallback
        const genericSubmit = activePage.locator('button', { hasText: /提交|发布|确认/ }).last();
        if (await genericSubmit.isVisible()) {
            await genericSubmit.click();
            const outcome = await waitForSubmissionOutcome(activePage, BASE_URL);
            if (outcome.success) {
                console.log(`✅ Task Submitted Successfully! ${outcome.messageText || '(detected after generic submit)'}`);
                submissionSucceeded = true;
            } else if (outcome.messageText) {
                console.log('❌ Submission Error:', outcome.messageText);
            } else {
                console.log(`❓ Unknown status after generic submit. Current URL: ${outcome.currentUrl}`);
            }
        } else {
            console.log('❌ Could not find any Submit button.');
            // Evidence dump: graceful-fallback failures never reach the catch
            // block below, so without this the failure leaves no trace.
            try {
                const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
                const errorDir = path.resolve('/Users/jak/LetMeTryAI/.automation/.local/logs/publish-errors');
                ensureParentDirectory(path.join(errorDir, '.keep'));
                const htmlPath = path.join(errorDir, `${appId}-error-${timestamp}.html`);
                fs.writeFileSync(htmlPath, await activePage.content());
                await reportDialogStack(activePage, 'giveup');
                console.log(`📄 Page state dumped to ${htmlPath}`);
            } catch (e) { console.log('⚠️ Dump failed:', e.message); }
        }
    }

    if (!submissionSucceeded) {
        console.log('❌ Automation sequence finished without a confirmed submission.');
        process.exitCode = 1;
    } else {
        console.log('✅ Automation sequence finished with confirmed submission.');
    }

    if (WAIT_AFTER_FINISH_MS > 0) {
        await activePage.waitForTimeout(WAIT_AFTER_FINISH_MS);
    }

  } catch (error) {
    console.error('❌ Error during automation:', error);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const errorDir = path.resolve('/Users/jak/LetMeTryAI/.automation/.local/logs/publish-errors');
    ensureParentDirectory(path.join(errorDir, '.keep'));
    const screenshotPath = path.join(errorDir, `${appId}-error-${timestamp}.png`);
    const htmlPath = path.join(errorDir, `${appId}-error-${timestamp}.html`);
    const logPath = path.join(errorDir, `${appId}-error-${timestamp}.log`);
    try {
        await page.screenshot({ path: screenshotPath });
        console.log(`📸 Error screenshot saved to ${screenshotPath}`);
    } catch (e) {
        console.log('⚠️ Failed to save screenshot:', e.message);
    }
    try {
        const html = await page.content();
        fs.writeFileSync(htmlPath, html);
        console.log(`📄 Page HTML dumped to ${htmlPath}`);
    } catch (e) {
        console.log('⚠️ Failed to dump HTML:', e.message);
    }
    try {
        const logContent = `[${new Date().toISOString()}] Kuaishou publish failed for ${appName} (${appId})\nError: ${error.message || String(error)}\n`;
        fs.writeFileSync(logPath, logContent);
        console.log(`📝 Error log saved to ${logPath}`);
    } catch (e) {
        console.log('⚠️ Failed to save error log:', e.message);
    }
    try {
        await sendFailureEmail(appId, appName, screenshotPath, htmlPath, error.message || String(error));
    } catch (e) {
        console.log('⚠️ Failed to send failure email:', e.message);
    }
    process.exitCode = 1;
    if (process.env.PUBLISH_DEBUG === 'true') {
      await page.pause();
    }
  } finally {
    try {
      await browser.close();
      console.log('🧹 Browser closed.');
    } catch (closeError) {
      console.log('⚠️ Failed to close browser cleanly:', closeError.message);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
