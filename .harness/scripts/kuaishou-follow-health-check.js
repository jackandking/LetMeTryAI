#!/usr/bin/env node
/**
 * Kuaishou Follow Health Check
 *
 * Analyzes follow-history.jsonl and daily-run state to detect
 * recurring failure patterns (e.g. follow-button-not-found).
 *
 * Usage:
 *   node scripts/kuaishou-follow-health-check.js <repoRoot>
 *
 * Exit codes:
 *   0 — healthy
 *   1 — degraded (warnings)
 *   2 — critical (needs manual intervention)
 */

import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { checkCookieExpiry } from './kuaishou-follow-auth.js';
import smtpMail from './lib/smtp-mail.cjs';

const { sendViaVault } = smtpMail;

const HISTORY_FILE = 'follow-history.jsonl';
const DAILY_RUNS_DIR = 'daily-runs';
const PENDING_QUEUE_FILE = 'pending-queue.json';
const HOURS_WINDOW = 24;
const ZERO_FOLLOW_STREAK_DAYS = Number(process.env.KUAISHOU_FOLLOW_ZERO_DAYS || 3) || 3;
// 告警邮件：仅当显式提供收件人时发送（10:30 cron 设置；run-cron-health-check.sh 不设，避免双发）
const ALERT_EMAIL_TO = String(process.env.KUAISHOU_HEALTH_EMAIL_TO || '').trim();
const REPEAT_ALERT_DAYS = Number(process.env.KUAISHOU_HEALTH_REPEAT_DAYS || 3) || 3;
const ALERT_STATE_FILE = 'health-alert-state.json';
const LOGIN_HINT = '刷新登录态: cd .harness && npm run kuaishou:follow -- start --url https://www.kuaishou.com';

function readJsonLines(filePath) {
    if (!existsSync(filePath)) {
        return [];
    }
    const content = readFileSync(filePath, 'utf-8');
    return content
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0)
        .map(line => {
            try {
                return JSON.parse(line);
            } catch {
                return null;
            }
        })
        .filter(Boolean);
}

function readJsonFile(filePath, defaultValue = null) {
    if (!existsSync(filePath)) {
        return defaultValue;
    }
    try {
        return JSON.parse(readFileSync(filePath, 'utf-8'));
    } catch {
        return defaultValue;
    }
}

function getRunDateKey(now = new Date()) {
    const d = new Date(now.getTime() + 8 * 60 * 60 * 1000); // Asia/Shanghai
    return d.toISOString().slice(0, 10);
}

/**
 * Detect the "heartbeat without output" failure mode: the cron keeps firing
 * and reports keep being generated, but no account is actually followed.
 * Missing daily-run files count as zero output (a missed ingest is also a bug).
 */
function detectZeroFollowStreak(dailyRunsDir, streakDays) {
    const checkedDates = [];
    let streak = 0;

    for (let offset = 0; offset < streakDays; offset++) {
        const key = getRunDateKey(new Date(Date.now() - offset * 24 * 60 * 60 * 1000));
        const run = readJsonFile(join(dailyRunsDir, `${key}.json`), null);
        const followed = Array.isArray(run?.hourlyRuns)
            ? run.hourlyRuns.reduce((sum, hour) => sum + Number(hour?.followed || 0), 0)
            : 0;
        checkedDates.push({ date: key, followed, hasRunFile: Boolean(run) });
        if (followed > 0) break;
        streak++;
    }

    let lastFollowedDate = null;
    if (existsSync(dailyRunsDir)) {
        const files = readdirSync(dailyRunsDir)
            .filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
            .sort()
            .reverse();
        for (const name of files) {
            const run = readJsonFile(join(dailyRunsDir, name), null);
            const followed = Array.isArray(run?.hourlyRuns)
                ? run.hourlyRuns.reduce((sum, hour) => sum + Number(hour?.followed || 0), 0)
                : 0;
            if (followed > 0) {
                lastFollowedDate = name.slice(0, 10);
                break;
            }
        }
    }

    return { streak, checkedDates, lastFollowedDate };
}

function analyzeHealth(repoRoot) {
    const stateDir = join(repoRoot, '.harness', '.local', 'state', 'kuaishou-follow');
    const historyPath = join(stateDir, HISTORY_FILE);
    const queuePath = join(stateDir, PENDING_QUEUE_FILE);
    const dailyRunsDir = join(stateDir, DAILY_RUNS_DIR);
    const authDir = join(repoRoot, '.harness', '.local', 'auth');

    const cutoff = new Date(Date.now() - HOURS_WINDOW * 60 * 60 * 1000);

    // 0. Pre-check: cookie expiry
    const webAuthFile = join(authDir, 'kuaishou_www_auth.json');
    const authExpiry = checkCookieExpiry(webAuthFile);

    // 1. Analyze follow-history.jsonl
    const records = readJsonLines(historyPath);
    const recentRecords = records.filter(r => {
        const ts = r.processedAt ? new Date(r.processedAt) : null;
        return ts && ts >= cutoff;
    });

    const totalRecent = recentRecords.length;
    const failedRecent = recentRecords.filter(r => r.status === 'failed');
    const failedByReason = {};
    for (const r of failedRecent) {
        const reason = r.reason || 'unknown';
        failedByReason[reason] = (failedByReason[reason] || 0) + 1;
    }

    const topFailureReason = Object.entries(failedByReason)
        .sort((a, b) => b[1] - a[1])[0] || null;

    const failureRate = totalRecent > 0 ? failedRecent.length / totalRecent : 0;

    // 2. Analyze today's daily run state
    const todayKey = getRunDateKey();
    const todayRun = readJsonFile(join(dailyRunsDir, `${todayKey}.json`), {});
    const ingestion = todayRun.ingestion || null;
    const hourlyRuns = todayRun.hourlyRuns || [];

    const recentHourlyRuns = hourlyRuns.filter(h => {
        const ts = h.startedAt ? new Date(h.startedAt) : null;
        return ts && ts >= cutoff;
    });

    const totalAttempted = recentHourlyRuns.reduce((sum, h) => sum + (h.attempted || 0), 0);
    const totalFollowed = recentHourlyRuns.reduce((sum, h) => sum + (h.followed || 0), 0);
    const totalFailed = recentHourlyRuns.reduce((sum, h) => sum + (h.failed || 0), 0);
    const queueEmptyRuns = recentHourlyRuns.filter(h => h.stopReason === 'queue-empty').length;

    // 3. Check pending queue
    const pendingQueue = readJsonFile(queuePath, []);
    const queueSize = Array.isArray(pendingQueue) ? pendingQueue.length : 0;

    // 4. Check for actual auth failures (not cookie expires prediction)
    const authExpiredRuns = recentHourlyRuns.filter(h => h.stopReason === 'auth-expired').length;
    const notLoggedInFailures = Object.entries(failedByReason)
        .filter(([reason]) => reason === 'not-logged-in')
        .reduce((sum, [, count]) => sum + count, 0);

    // 4b. Detect a multi-day zero-output streak while candidates are waiting
    const zeroFollow = detectZeroFollowStreak(dailyRunsDir, ZERO_FOLLOW_STREAK_DAYS);

    // 5. Determine health level
    let level = 'healthy';
    const issues = [];

    if (authExpiry.isExpired) {
        level = 'critical';
        issues.push(`Auth cookie 已过期 (${authExpiry.cookieName} 已于 ${authExpiry.expiresAt} 过期)。请刷新 cookie: cd .harness && npm run kuaishou:follow -- start --url https://www.kuaishou.com`);
    } else if (authExpiry.isExpiringSoon) {
        level = level === 'critical' ? 'critical' : 'degraded';
        issues.push(`Auth cookie 即将过期 (${authExpiry.cookieName} 将在 ${authExpiry.ttlHours}h 后过期)。建议提前刷新。`);
    }

    if (authExpiredRuns > 0 || notLoggedInFailures > 0) {
        level = 'critical';
        issues.push(`Auth 实际失效: ${authExpiredRuns} 次 auth-expired 停止, ${notLoggedInFailures} 次 not-logged-in 失败。请刷新 cookie`);
    }

    if (zeroFollow.streak >= ZERO_FOLLOW_STREAK_DAYS && queueSize > 0) {
        level = 'critical';
        const window = zeroFollow.checkedDates
            .map(d => `${d.date}:${d.followed}${d.hasRunFile ? '' : '(缺文件)'}`)
            .join(', ');
        issues.push(
            `连续 ${zeroFollow.streak} 天 0 关注，但 pending 队列仍有 ${queueSize} 个待处理` +
            `（最后一次有效关注: ${zeroFollow.lastFollowedDate || '未找到'}；检查窗口: ${window}）。` +
            `大概率是登录态/调度空转，请检查 worker 日志与 auth 文件。`
        );
    }

    if (topFailureReason && topFailureReason[0] === 'follow-button-not-found' && topFailureReason[1] >= 3) {
        level = 'critical';
        issues.push(`DOM selector broken: "follow-button-not-found" occurred ${topFailureReason[1]} times in last ${HOURS_WINDOW}h`);
    } else if (failureRate > 0.8 && totalRecent >= 5) {
        level = 'critical';
        issues.push(`Failure rate ${(failureRate * 100).toFixed(0)}% (${failedRecent.length}/${totalRecent}) in last ${HOURS_WINDOW}h`);
    } else if (failureRate > 0.5 && totalRecent >= 3) {
        level = 'degraded';
        issues.push(`Failure rate ${(failureRate * 100).toFixed(0)}% (${failedRecent.length}/${totalRecent}) in last ${HOURS_WINDOW}h`);
    }

    if (queueSize === 0 && ingestion && ingestion.queueAdded > 0) {
        // Queue was filled but is now empty — might be normal if workers processed all,
        // but if totalFollowed is 0 while totalFailed equals queueAdded, it's a problem.
        if (totalFollowed === 0 && totalFailed > 0) {
            level = level === 'critical' ? 'critical' : 'degraded';
            issues.push(`Queue drained with 0 follows, ${totalFailed} failures (ingested ${ingestion.queueAdded})`);
        }
    }

    if (queueEmptyRuns >= 6 && (!ingestion || ingestion.queueAdded === 0)) {
        level = level === 'critical' ? 'critical' : 'degraded';
        issues.push(`Queue empty for ${queueEmptyRuns} consecutive runs, no new candidates ingested`);
    }

    return {
        level,
        issues,
        summary: {
            totalRecent,
            failedRecent: failedRecent.length,
            failureRate: Math.round(failureRate * 100),
            topFailureReason: topFailureReason ? { reason: topFailureReason[0], count: topFailureReason[1] } : null,
            queueSize,
            ingestionToday: ingestion
                ? { fetched: ingestion.totalFetched, queueAdded: ingestion.queueAdded }
                : null,
            hourlyRunsToday: recentHourlyRuns.length,
            totalAttempted,
            totalFollowed,
            totalFailed,
            authExpiry,
            zeroFollowStreak: zeroFollow.streak,
            lastFollowedDate: zeroFollow.lastFollowedDate,
            zeroFollowCheckedDates: zeroFollow.checkedDates
        }
    };
}

function loadAlertState(filePath) {
    return readJsonFile(filePath, { level: null, alertedAt: null, count: 0 }) || { level: null, alertedAt: null, count: 0 };
}

/**
 * 告警去重：
 *   - healthy → 异常：立即发（新事件）
 *   - 异常等级变化（degraded↔critical）：立即发
 *   - 同一异常等级持续：每 REPEAT_ALERT_DAYS 天提醒一次，避免每天轰炸
 *   - 恢复 healthy：发一封恢复通知（仅一次）
 */
function decideAlert(level, prev, nowMs) {
    if (level === 'healthy') {
        return prev.level && prev.level !== 'healthy' ? { send: true, reason: 'recovery' } : { send: false };
    }
    if (!prev.level || prev.level === 'healthy') return { send: true, reason: 'new' };
    if (prev.level !== level) return { send: true, reason: 'level-change' };
    const elapsedDays = (nowMs - Number(prev.alertedAt || 0)) / 86400000;
    if (elapsedDays >= REPEAT_ALERT_DAYS) return { send: true, reason: 'repeat' };
    return { send: false, reason: 'suppressed', nextInDays: (REPEAT_ALERT_DAYS - elapsedDays).toFixed(1) };
}

function buildAlertEmail(result, statusIcon, statusText, decision) {
    const s = result.summary;
    const dateKey = getRunDateKey();
    const label = decision.reason === 'recovery' ? '恢复通知' : decision.reason === 'repeat' ? '持续告警' : '告警';
    const subject = `[快手关注] ${statusIcon} ${statusText}${label} - ${dateKey}`;
    const lines = [
        `快手关注线健康体检：${statusIcon} ${statusText}`,
        `时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`,
        `触发：${decision.reason}${decision.nextInDays ? `（同类告警已静默，约 ${decision.nextInDays} 天后再次提醒）` : ''}`,
        '',
    ];
    if (result.issues.length > 0) {
        lines.push('问题清单：');
        for (const issue of result.issues) lines.push(`  - ${issue}`);
        lines.push('');
    }
    lines.push(
        `运行摘要：近24h ${s.totalRecent} 条记录 / ${s.failedRecent} 失败 (${s.failureRate}%)，队列 ${s.queueSize}，` +
        `关注 ${s.totalFollowed}，失败 ${s.totalFailed}`,
        `最后有效关注：${s.lastFollowedDate || '未找到'}，连续 0 关注天数：${s.zeroFollowStreak}`,
    );
    if (result.level !== 'healthy') {
        lines.push('', '---', LOGIN_HINT);
    }
    lines.push('', '（本邮件由每日 10:30 健康检查自动发出；同一状态每 ' + REPEAT_ALERT_DAYS + ' 天提醒一次，恢复时通知一次）');
    return { subject, text: lines.join('\n') };
}

async function main() {
    const repoRoot = process.argv[2] || process.cwd();
    const result = analyzeHealth(repoRoot);

    const statusIcon = result.level === 'healthy' ? '✅' : result.level === 'degraded' ? '⚠️' : '❌';
    const statusText = result.level === 'healthy' ? '健康' : result.level === 'degraded' ? '降级' : '严重';

    console.log(`${statusIcon} Kuaishou Follow: ${statusText}`);

    if (result.issues.length > 0) {
        console.log('Issues:');
        for (const issue of result.issues) {
            console.log(`  - ${issue}`);
        }
    }

    const s = result.summary;
    console.log(`Summary: ${s.totalRecent} records, ${s.failedRecent} failed (${s.failureRate}%), queue=${s.queueSize}, followed=${s.totalFollowed}, failed=${s.totalFailed}`);

    // 告警邮件（可选）：失败不影响退出码，退出码供 run-cron-health-check.sh 判定状态
    if (ALERT_EMAIL_TO) {
        try {
            const stateDir = join(repoRoot, '.harness', '.local', 'state', 'kuaishou-follow');
            const statePath = join(stateDir, ALERT_STATE_FILE);
            const prev = loadAlertState(statePath);
            const decision = decideAlert(result.level, prev, Date.now());
            console.log(`Alert decision: ${decision.send ? 'send (' + decision.reason + ')' : 'skip (' + (decision.reason || 'none') + ')'}`);
            if (decision.send) {
                const mail = buildAlertEmail(result, statusIcon, statusText, decision);
                const sent = await sendViaVault({ to: ALERT_EMAIL_TO, subject: mail.subject, text: mail.text, fromName: '快手关注健康巡检' });
                console.log(`Health alert emailed via ${sent.host} to ${ALERT_EMAIL_TO}`);
                mkdirSync(dirname(statePath), { recursive: true });
                writeFileSync(statePath, JSON.stringify({
                    level: result.level,
                    alertedAt: Date.now(),
                    count: Number(prev.count || 0) + 1,
                    lastReason: decision.reason,
                }, null, 2), 'utf-8');
            }
        } catch (error) {
            console.error(`Health alert email failed (exit code unaffected): ${error.message}`);
        }
    }

    process.exit(result.level === 'healthy' ? 0 : result.level === 'degraded' ? 1 : 2);
}

main().catch(error => {
    console.error(`Health check crashed: ${error.stack || error.message}`);
    process.exit(3);
});
