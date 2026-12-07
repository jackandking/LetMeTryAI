import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    buildFollowRuntimePaths,
    createFollowRecord,
    createPendingCandidate,
    ensureFollowRuntime,
    savePendingQueue
} from './kuaishou-follow-workflow.js';
import {
    detectPageCondition,
    getPageBodyText,
    planHourlyExecution,
    runDailyIngestion,
    runHourlyFollowWorker
} from './kuaishou-follow-daily.js';

test('planHourlyExecution stops immediately when daily cap is exhausted', () => {
    const history = [
        createFollowRecord({
            creatorId: '1',
            status: 'followed',
            now: '2026-04-12T01:00:00.000Z'
        }),
        createFollowRecord({
            creatorId: '2',
            status: 'followed',
            now: '2026-04-12T01:01:00.000Z'
        })
    ];

    const plan = planHourlyExecution({
        queue: [],
        history,
        dateKey: '2026-04-12',
        batchSize: 10,
        dailyCap: 2,
        now: '2026-04-12T06:00:00.000Z'
    });

    assert.equal(plan.stopReason, 'daily-cap-reached');
    assert.equal(plan.remainingCap, 0);
    assert.equal(plan.selected.length, 0);
});

test('planHourlyExecution selects a round-robin hourly batch within remaining cap', () => {
    const queue = [
        createPendingCandidate({
            profileId: 'elder-love',
            profileName: '爱老人',
            appId: 'ks-1',
            planDate: '2026-04-10',
            record: { openId: 'open-1', authorName: 'A1', videoUrl: 'https://www.kuaishou.com/short-video/a1' },
            now: '2026-04-12T05:00:00.000Z'
        }),
        createPendingCandidate({
            profileId: 'parent-tools',
            profileName: '家长爱',
            appId: 'ks-2',
            planDate: '2026-04-10',
            record: { openId: 'open-2', authorName: 'B1', videoUrl: 'https://www.kuaishou.com/short-video/b1' },
            now: '2026-04-12T05:00:01.000Z'
        }),
        createPendingCandidate({
            profileId: 'womanai',
            profileName: '女人爱',
            appId: 'ks-3',
            planDate: '2026-04-10',
            record: { openId: 'open-3', authorName: 'C1', videoUrl: 'https://www.kuaishou.com/short-video/c1' },
            now: '2026-04-12T05:00:02.000Z'
        })
    ];

    const history = [
        createFollowRecord({
            creatorId: 'done-1',
            status: 'followed',
            now: '2026-04-12T01:00:00.000Z'
        })
    ];

    const plan = planHourlyExecution({
        queue,
        history,
        dateKey: '2026-04-12',
        batchSize: 10,
        dailyCap: 3,
        now: '2026-04-12T06:00:00.000Z'
    });

    assert.equal(plan.stopReason, '');
    assert.equal(plan.remainingCap, 2);
    assert.deepEqual(plan.selected.map(item => item.profileId), ['elder-love', 'parent-tools']);
});

test('runDailyIngestion sends a report after every ingestion run', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'kuaishou-follow-ingest-'));

    try {
        const configFile = join(tempRoot, 'app-config.local.json');
        writeFileSync(configFile, '[]', 'utf-8');
        const calls = [];

        const summary = await runDailyIngestion({
            repoRoot: tempRoot,
            configFile,
            env: { KUAISHOU_FOLLOW_REPORT_TO: 'test@example.com' },
            now: new Date('2026-04-12T06:00:00.000Z'),
            sendReport: async args => {
                calls.push(args);
                return { sentAt: '2026-04-12T06:00:05.000Z' };
            }
        });

        assert.equal(summary.appCount, 0);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].dateKey, '2026-04-12');
        assert.equal(calls[0].force, true);
    } finally {
        rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('runHourlyFollowWorker sends a report after queue-empty runs', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'kuaishou-follow-hourly-'));

    try {
        const paths = buildFollowRuntimePaths(tempRoot);
        ensureFollowRuntime(paths);
        savePendingQueue(paths.queueFile, []);
        const calls = [];

        const summary = await runHourlyFollowWorker({
            repoRoot: tempRoot,
            env: { KUAISHOU_FOLLOW_REPORT_TO: 'test@example.com' },
            now: new Date('2026-04-12T06:00:00.000Z'),
            sendReport: async args => {
                calls.push(args);
                return { sentAt: '2026-04-12T06:00:05.000Z' };
            }
        });

        assert.equal(summary.stopReason, 'queue-empty');
        assert.equal(calls.length, 1);
        assert.equal(calls[0].dateKey, '2026-04-12');
        assert.equal(calls[0].force, true);
    } finally {
        rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('getPageBodyText includes captcha iframe text so rate-limit keywords can match', async () => {
    const mainFrame = {
        locator: () => ({ innerText: async () => '视频正文' })
    };
    const captchaFrame = {
        url: () => 'https://captcha-gray.zt.kuaishou.com/iframe/index.html?captchaSession=xxx',
        locator: () => ({ innerText: async () => '请完成安全验证 向右拖动滑块填充拼图' })
    };
    const page = {
        locator: () => ({ innerText: async () => '视频正文' }),
        frames: () => [mainFrame, captchaFrame]
    };

    const text = await getPageBodyText(page);
    assert.match(text, /请完成安全验证/);
    assert.equal(detectPageCondition(text), 'rate-limited');
});

test('getPageBodyText treats captcha iframe URL as signal when text unreadable', async () => {
    const captchaFrame = {
        url: () => 'https://captcha-gray.zt.kuaishou.com/iframe/index.html',
        locator: () => ({ innerText: async () => { throw new Error('cross-origin'); } })
    };
    const page = {
        locator: () => ({ innerText: async () => '' }),
        frames: () => [captchaFrame]
    };

    const text = await getPageBodyText(page);
    assert.equal(detectPageCondition(text), 'rate-limited');
});

test('getPageBodyText without captcha frame does not false-positive', async () => {
    const page = {
        locator: () => ({ innerText: async () => '正常视频页面' }),
        frames: () => []
    };
    const text = await getPageBodyText(page);
    assert.equal(text, '正常视频页面');
    assert.equal(detectPageCondition(text), '');
});

test('createFollowRecord carries actorId with default fallback', async () => {
    const { createFollowRecord } = await import('./kuaishou-follow-workflow.js');
    const museum = createFollowRecord({ actorId: 'museum', creatorId: 'abc', status: 'followed' });
    const fallback = createFollowRecord({ creatorId: 'abc', status: 'followed' });
    assert.equal(museum.actorId, 'museum');
    assert.equal(fallback.actorId, 'default');
});

test('planHourlyExecution filters queue by profileId when provided', () => {
    const mk = (profileId, key) => ({
        queueKey: key, profileId, authorOpenId: key, authorName: key,
        videoUrl: `https://www.kuaishou.com/short-video/${key}`,
        attemptCount: 0, deferUntil: '', createdAt: '2026-12-08T00:00:00.000Z'
    });
    const queue = [
        mk('nanrenbao', 'aaa'),
        mk('museum', 'bbb'),
        mk('museum', 'ccc'),
        mk('womanai', 'ddd')
    ];
    const all = planHourlyExecution({ queue, history: [], dateKey: '2026-12-08', batchSize: 10 });
    assert.equal(all.selected.length, 4); // 未指定 profile = 原行为

    const scoped = planHourlyExecution({
        queue, history: [], dateKey: '2026-12-08', batchSize: 10, profileId: 'museum'
    });
    assert.equal(scoped.selected.length, 2);
    assert.ok(scoped.selected.every(c => c.profileId === 'museum'));
});

test('planHourlyExecution isolates daily quota by actorId', () => {
    const mk = (key) => ({
        queueKey: key, profileId: 'museum', authorOpenId: key, authorName: key,
        videoUrl: `https://www.kuaishou.com/short-video/${key}`,
        attemptCount: 0, deferUntil: '', createdAt: '2026-12-08T00:00:00.000Z'
    });
    const queue = [mk('aaa'), mk('bbb')];
    // default 已用满 100，但 museum 无记录
    const history = [{ status: 'followed', processedAt: '2026-12-08T01:00:00.000Z', actorId: 'default' }];
    const museumPlan = planHourlyExecution({
        queue, history, dateKey: '2026-12-08', batchSize: 10,
        dailyCap: 1, profileId: 'museum', actorId: 'museum'
    });
    assert.equal(museumPlan.selected.length, 1, 'museum 不应继承 default 的额度占用');

    const museumHistory = [{ status: 'followed', processedAt: '2026-12-08T01:00:00.000Z', actorId: 'museum' }];
    const capped = planHourlyExecution({
        queue, history: museumHistory, dateKey: '2026-12-08', batchSize: 10,
        dailyCap: 1, profileId: 'museum', actorId: 'museum'
    });
    assert.equal(capped.stopReason, 'daily-cap-reached', 'museum 自己的额度应生效');
});
