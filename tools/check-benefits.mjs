#!/usr/bin/env node
// 活动福利（每日免费领 3000 万 Tokens）与免费额度统计的离线回归：
//   1. 纯工具函数：parseClaimedStatus、safeActivityLink、shanghaiDateKey、msUntilNextShanghaiMidnight；
//   2. 活动列表分页、状态过滤、批量 + 单个 redeem-status 补齐；
//   3. 领取并复查（成功、平台业务拒绝、复查待确认、401 会话过期）；
//   4. 免费额度统计（Leader accountId 选择、仅保留 status=enable 生效明细）；
//   5. 管理器行为：无会话降级、手动领取后刷新额度、autoClaim 开启自动领取/关闭不自动领取、登出清空。

import assert from 'node:assert/strict';

import {
  claimActivityOnce,
  createBenefitsManager,
  earliestModelExpiry,
  fetchFreeCreditStatistics,
  formatZeroCreditMessage,
  isDailyTokenActivity,
  isQuotaFailure,
  isRealNameRequiredMessage,
  modelFreeBalance,
  msUntilNextShanghaiMidnight,
  normalizeAccountRoutingMode,
  normalizeKeepalive,
  parseClaimedStatus,
  REAL_NAME_REQUIRED_MESSAGE,
  REAL_NAME_VERIFY_URL,
  safeActivityLink,
  selectAccountForScnetMax,
  shanghaiDateKey,
  validateKeepaliveInput,
} from '../lib/scnet-benefits.js';

let failures = 0;
async function check(label, fn) {
  try {
    await fn();
    console.log(`  ✓ ${label}`);
  } catch (error) {
    failures += 1;
    console.log(`  ✗ ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const originalFetch = globalThis.fetch;

try {
  console.log('1. 纯工具函数');
  await check('parseClaimedStatus 支持布尔与 0/20 状态码', () => {
    assert.equal(parseClaimedStatus(true), true);
    assert.equal(parseClaimedStatus(false), false);
    assert.equal(parseClaimedStatus({ status: 20 }), true);
    assert.equal(parseClaimedStatus({ status: 0 }), false);
    assert.equal(parseClaimedStatus({ status: 10 }), undefined);
    assert.equal(parseClaimedStatus(null), undefined);
  });
  await check('safeActivityLink 只放行 http/https', () => {
    assert.equal(safeActivityLink('https://www.scnet.cn/a'), 'https://www.scnet.cn/a');
    assert.equal(safeActivityLink('/ui/console/index.html'), 'https://www.scnet.cn/ui/console/index.html');
    assert.equal(safeActivityLink('javascript:alert(1)'), undefined);
    assert.equal(safeActivityLink(''), undefined);
  });
  await check('shanghaiDateKey 按东八区换日', () => {
    // UTC 2026-12-07 16:30:00 = 北京时间 2026-12-08 00:30:00
    assert.equal(shanghaiDateKey(Date.UTC(2026, 11, 7, 16, 30, 0)), '2026-12-08');
    // UTC 2026-12-07 15:59:59 = 北京时间 2026-12-07 23:59:59
    assert.equal(shanghaiDateKey(Date.UTC(2026, 11, 7, 15, 59, 59)), '2026-12-07');
  });
  await check('msUntilNextShanghaiMidnight 计算合理', () => {
    // 北京时间 23:59:00 → 距 00:00:05 应为 65s
    const ms = msUntilNextShanghaiMidnight(Date.UTC(2026, 11, 7, 15, 59, 0));
    assert.equal(ms, 65_000);
  });
  await check('isDailyTokenActivity 只保留每日免费 Token 活动，剔除双十一等其他活动', () => {
    assert.equal(
      isDailyTokenActivity({
        hasResource: true,
        badge: '每日领取',
        name: '客户端每日领取Token活动',
        title: '每日免费领 3000 万 Tokens',
        description: '适用于SCNet-Max模型，领取后7天内有效。',
      }),
      true,
    );
    assert.equal(
      isDailyTokenActivity({
        hasResource: true,
        name: '客户端双十一活动',
        title: '超算互联网11.11  年终钜惠',
        description: '新用户登录客户端免费领取 GLM-5.3-Flash 1亿Tokens 专属量包',
      }),
      false,
    );
    assert.equal(isDailyTokenActivity({ hasResource: false, badge: '每日领取' }), false);
  });
  await check('formatZeroCreditMessage 与 isQuotaFailure 行为正确', () => {
    assert.match(formatZeroCreditMessage({ available: true, claimableCount: 1, claimedCount: 0 }), /立即领取/);
    assert.match(formatZeroCreditMessage({ available: true, claimableCount: 0, claimedCount: 1 }), /已用尽/);
    assert.match(formatZeroCreditMessage({ available: false }), /免客户端登录/);
    assert.equal(isQuotaFailure({ code: 'QUOTA', message: 'quota' }), true);
    assert.equal(isQuotaFailure({ code: 'ACCOUNT_QUOTA', message: 'quota' }), true);
    assert.equal(isQuotaFailure({ code: 'QUOTA_EXCEEDED', message: 'quota' }), true);
    assert.equal(isQuotaFailure({ status: 402, message: 'Payment Required' }), true);
    assert.equal(isQuotaFailure({ message: 'Insufficient balance' }), true);
    assert.equal(isQuotaFailure({ code: 'INSUFFICIENT_BALANCE', message: 'balance' }), true);
    assert.equal(isQuotaFailure({ code: 'BILLING_HARD_LIMIT_REACHED', message: 'limit' }), true);
    assert.equal(isQuotaFailure({ status: 403, message: '免费额度已用完' }), true);
    assert.equal(isQuotaFailure({ status: 429, message: '免费额度不足，请明日领取' }), true);
    assert.equal(isQuotaFailure({ status: 400, failure: { message: 'SCNet-Max 免费额度耗尽' } }), true);
    assert.equal(isQuotaFailure({ status: 429, message: 'Too many requests, rate limit' }), false);
    assert.equal(isQuotaFailure({ status: 403, message: 'permission denied' }), false);
    assert.equal(isQuotaFailure({ message: 'Internal Server Error' }), false);
  });
  await check('实名认证提示识别与零余量文案使用短提示', () => {
    assert.equal(isRealNameRequiredMessage('请在「设置-账户」完成实名认证后领取。'), true);
    assert.equal(isRealNameRequiredMessage('real-name verification required'), true);
    assert.equal(isRealNameRequiredMessage('仅限活动期间内注册的用户参与'), false);
    assert.equal(REAL_NAME_REQUIRED_MESSAGE, '每日签到免费额度需要先完成实名认证');
    assert.equal(REAL_NAME_VERIFY_URL, 'https://www.scnet.cn/ui/console/index.html#/personal/system-safe?entry=identity');
    const single = formatZeroCreditMessage({
      available: true,
      claimableCount: 0,
      claimedCount: 0,
      accounts: [{ needsRealName: true }],
    });
    assert.ok(single.includes(REAL_NAME_REQUIRED_MESSAGE));
    assert.equal(single.includes('http'), false);
    const multi = formatZeroCreditMessage({
      available: true,
      totalClaimableCount: 0,
      totalClaimedCount: 0,
      totalNeedsRealName: 2,
      accounts: [{ needsRealName: true }, { needsRealName: true }],
    });
    assert.ok(multi.includes(REAL_NAME_REQUIRED_MESSAGE));
    assert.equal(multi.includes('http'), false);
  });
  await check('modelFreeBalance 只统计目标模型余量，不把其他模型量包算进 SCNet-Max', () => {
    const creditsWithOtherModelOnly = {
      totalBalance: 100_000_000,
      activeList: [{ model: 'GLM-5.3-Flash', balance: 100_000_000 }],
    };
    assert.equal(modelFreeBalance(creditsWithOtherModelOnly, 'SCNet-Max'), 0);
    assert.equal(modelFreeBalance(creditsWithOtherModelOnly, 'GLM-5.3-Flash'), 100_000_000);
    const creditsWithBoth = {
      totalBalance: 130_000_000,
      activeList: [
        { model: 'GLM-5.3-Flash', balance: 100_000_000 },
        { model: 'SCNet-Max', balance: 30_000_000 },
      ],
    };
    assert.equal(modelFreeBalance(creditsWithBoth, 'scnet-max'), 30_000_000);
    assert.equal(modelFreeBalance(null, 'SCNet-Max'), undefined);
  });

  console.log('\n2. 刷新列表 + 批量状态 + 手动领取 + 额度同步');
  let claimed = false;
  let claimCalls = 0;
  let seenTokenHeader = '';
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (init.headers?.Token) seenTokenHeader = init.headers.Token;

    if (u.endsWith('/acx/operation/market/activity/published/list')) {
      return jsonResponse({
        code: '0',
        data: {
          records: [
            {
              marketActivityId: '8pL1aTrZ',
              activityName: '客户端每日领取Token活动',
              status: 'enable',
              activityTime: '2026-12-08 00:00:00',
              endTime: '2026-12-31 23:59:59',
              activityGoals: '每日免费领 3000 万 Tokens',
              plainActivityContent: '适用于SCNet-Max模型，领取后7天内有效。',
              contentLinkExtra: '每日领取',
              contentLinkExtra2: '免费额度用尽后可切换模型',
              hasResource: true,
              eligible: true,
              eligibilityReason: '面向所有用户',
            },
            {
              marketActivityId: 'wfdR9TsM',
              activityName: '双十一活动',
              status: 'enable',
              activityGoals: '新用户专享',
              hasResource: true,
              eligible: false,
              eligibilityReason: '仅限活动期间内注册的用户参与',
              contentLinkUrl: 'https://www.scnet.cn/home/subject/double11/index.html',
              contentLinkText: '更多详情',
            },
            {
              marketActivityId: 'disabled-1',
              status: 'disable',
              hasResource: true,
              eligible: true,
            },
          ],
          total: 3,
          current: 1,
          pages: 1,
        },
      });
    }
    if (u.endsWith('/acx/market/coupon/redeem-status')) {
      if (Array.isArray(body?.activityCodeList)) {
        return jsonResponse({
          code: '0',
          data: {
            activityStatusList: [
              { activityCode: '8pL1aTrZ', status: claimed ? 20 : 0 },
              { activityCode: 'wfdR9TsM', status: 0 },
            ],
          },
        });
      }
      return jsonResponse({
        code: '0',
        data: { activityCode: body?.activityCode, status: claimed && body?.activityCode === '8pL1aTrZ' ? 20 : 0 },
      });
    }
    if (u.endsWith('/acx/market/coupon/claim-and-redeem')) {
      claimCalls += 1;
      assert.equal(body?.activityCode, '8pL1aTrZ');
      claimed = true;
      return jsonResponse({ code: '0', msg: 'success', data: true });
    }
    if (u.includes('/acx/user/customer/group/curuser-group-list')) {
      return jsonResponse({
        code: '0',
        data: [
          { isGroupLeader: 'Member', accountId: '111' },
          { isGroupLeader: 'Leader', accountId: '222' },
        ],
      });
    }
    if (u.endsWith('/acx/charge/account/llmapi/resource/list/statistics')) {
      assert.equal(body?.accountId, '222');
      return jsonResponse({
        code: '0',
        data: {
          totalBalance: claimed ? '30000000' : '0',
          totalPurchaseCount: claimed ? '30000000' : '0',
          totalUsed: '0',
          list: [
            {
              id: 'old-1',
              resourceId: 'GLM-5-Base',
              purchaseCount: '10000000',
              balance: '10000000',
              status: 'disable',
            },
            ...(claimed
              ? [
                  {
                    id: 'new-1',
                    resourceId: 'SCNet-Max',
                    purchaseCount: '30000000',
                    balance: '30000000',
                    status: 'enable',
                    expireTime: '2026-12-15T23:59:59',
                  },
                ]
              : []),
          ],
        },
      });
    }
    throw new Error(`unexpected url: ${u}`);
  };

  let cookies = { jsessionid: 'sid-1', Token: 'tok-secret-1' };
  const manager = createBenefitsManager({
    getCookies: () => cookies,
    autoClaim: false,
    enableTimer: false,
  });

  await check('refresh 只保留每日免费 Token 活动、过滤双十一与停用项并统计免费余量', async () => {
    const res = await manager.refresh({ autoClaimIfEnabled: true });
    assert.equal(res.ok, true);
    assert.equal(claimCalls, 0); // autoClaim=false 不自动领
    assert.equal(seenTokenHeader, 'tok-secret-1');
    const snap = manager.snapshot();
    assert.equal(snap.available, true);
    assert.equal(snap.activities.length, 1);
    assert.equal(snap.activities[0].id, '8pL1aTrZ');
    assert.equal(snap.claimableCount, 1);
    assert.equal(snap.activities[0].canClaim, true);
    assert.equal(snap.credits.totalBalance, 0);
    assert.equal(snap.credits.activeList.length, 0);
    // 快照绝不能包含任何 Cookie/Token 密文
    assert.equal(JSON.stringify(snap).includes('tok-secret-1'), false);
    assert.equal(JSON.stringify(snap).includes('sid-1'), false);
  });

  await check('手动 claim 后标记已领取并刷新 3000 万免费余量', async () => {
    const res = await manager.claim('8pL1aTrZ');
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'claimed');
    assert.equal(claimCalls, 1);
    const snap = manager.snapshot();
    assert.equal(snap.claimableCount, 0);
    assert.equal(snap.claimedCount, 1);
    assert.equal(snap.activities[0].claimed, true);
    assert.equal(snap.credits.totalBalance, 30_000_000);
    assert.equal(snap.credits.activeList.length, 1);
    assert.equal(snap.credits.activeList[0].model, 'SCNet-Max');
  });

  console.log('\n3. 开启 autoClaim 自动领取 + 无会话与登出清理');
  claimed = false;
  claimCalls = 0;
  manager.setAutoClaim(true);
  await check('开启 autoClaim 后 refresh 自动领取符合条件的活动', async () => {
    const res = await manager.refresh({ autoClaimIfEnabled: true });
    assert.equal(res.ok, true);
    assert.equal(claimCalls, 1);
    assert.equal(res.autoClaimed.length, 1);
    assert.equal(res.autoClaimed[0].ok, true);
    assert.equal(manager.snapshot().credits.totalBalance, 30_000_000);
  });

  await check('再次 refresh 不重复领取已领活动', async () => {
    await manager.refresh({ autoClaimIfEnabled: true });
    assert.equal(claimCalls, 1);
  });

  await check('退出登录 clear 后立即清空活动和余量', () => {
    cookies = undefined;
    manager.clear();
    const snap = manager.snapshot();
    assert.equal(snap.available, false);
    assert.equal(snap.activities.length, 0);
    assert.equal(snap.credits, null);
    assert.equal(snap.claimableCount, 0);
  });

  console.log('\n4. 边界：平台拒绝 / 复查未确认 / 401 会话过期');
  await check('平台业务拒绝且复查未领取时返回 rejected 与平台原话', async () => {
    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/claim-and-redeem')) {
        return jsonResponse({ code: '5001', msg: '今日额度已领完' });
      }
      return jsonResponse({ code: '0', data: { activityCode: '8pL1aTrZ', status: 0 } });
    };
    const r = await claimActivityOnce({ cookies: { jsessionid: 'a', Token: 'b' }, activityId: '8pL1aTrZ' });
    assert.equal(r.ok, false);
    assert.equal(r.outcome, 'rejected');
    assert.equal(r.error, '今日额度已领完');
  });

  await check('领取接口返回实名认证要求时返回 real-name-required 与短提示', async () => {
    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/claim-and-redeem')) {
        return jsonResponse({ code: '5002', msg: '请在「设置-账户」完成实名认证后领取。' });
      }
      return jsonResponse({ code: '0', data: { activityCode: '8pL1aTrZ', status: 0 } });
    };
    const r = await claimActivityOnce({ cookies: { jsessionid: 'a', Token: 'b' }, activityId: '8pL1aTrZ' });
    assert.equal(r.ok, false);
    assert.equal(r.outcome, 'real-name-required');
    assert.equal(r.reason, 'real-name-required');
    assert.equal(r.error, REAL_NAME_REQUIRED_MESSAGE);
    assert.equal(r.platformMessage, '请在「设置-账户」完成实名认证后领取。');
  });

  await check('活动资格要求实名认证时：标记需实名、自动领取跳过', async () => {
    let claimCalls = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/acx/operation/market/activity/published/list')) {
        return jsonResponse({
          code: '0',
          data: {
            records: [
              {
                marketActivityId: 'realname-act',
                activityName: '客户端每日领取Token活动',
                status: 'enable',
                activityGoals: '每日免费领 3000 万 Tokens',
                plainActivityContent: '适用于SCNet-Max模型',
                contentLinkExtra: '每日领取',
                hasResource: true,
                eligible: false,
                eligibilityReason: '请在「设置-账户」完成实名认证后领取。',
              },
            ],
            pages: 1,
          },
        });
      }
      if (u.endsWith('/acx/market/coupon/redeem-status')) {
        return jsonResponse({ code: '0', data: { activityCode: 'realname-act', status: 0 } });
      }
      if (u.endsWith('/acx/market/coupon/claim-and-redeem')) {
        claimCalls += 1;
        return jsonResponse({ code: '0', data: true });
      }
      if (u.includes('/acx/user/customer/group/curuser-group-list')) {
        return jsonResponse({ code: '0', data: [{ isGroupLeader: 'Leader', accountId: '222' }] });
      }
      if (u.endsWith('/acx/charge/account/llmapi/resource/list/statistics')) {
        return jsonResponse({ code: '0', data: { totalBalance: '0', totalPurchaseCount: '0', totalUsed: '0', list: [] } });
      }
      throw new Error(`unexpected url: ${u}`);
    };
    const manager = createBenefitsManager({
      getCookies: () => ({ jsessionid: 'sid-1', Token: 'tok-secret-1' }),
      autoClaim: true,
      enableTimer: false,
    });
    const res = await manager.refresh({ autoClaimIfEnabled: true });
    assert.equal(res.ok, true);
    assert.equal(claimCalls, 0);
    const snap = manager.snapshot();
    assert.equal(snap.totalNeedsRealName, 1);
    assert.equal(snap.needsRealName, true);
    assert.equal(snap.accounts[0].needsRealName, true);
    assert.equal(snap.activities[0].needsRealName, true);
    assert.equal(snap.activities[0].canClaim, false);
    assert.equal(snap.totalClaimableCount, 0);
    const msg = formatZeroCreditMessage(snap);
    assert.ok(msg.includes(REAL_NAME_REQUIRED_MESSAGE));
    assert.equal(msg.includes('http'), false);
    manager.dispose();
  });

  await check('活动显示可领但领取接口要求实名认证：自动领取返回 real-name-required 并记录账号状态', async () => {
    let claimCalls = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/acx/operation/market/activity/published/list')) {
        return jsonResponse({
          code: '0',
          data: {
            records: [
              {
                marketActivityId: 'realname-act',
                activityName: '客户端每日领取Token活动',
                status: 'enable',
                activityGoals: '每日免费领 3000 万 Tokens',
                contentLinkExtra: '每日领取',
                hasResource: true,
                eligible: true,
                eligibilityReason: '面向所有用户',
              },
            ],
            pages: 1,
          },
        });
      }
      if (u.endsWith('/acx/market/coupon/redeem-status')) {
        return jsonResponse({ code: '0', data: { activityCode: 'realname-act', status: 0 } });
      }
      if (u.endsWith('/acx/market/coupon/claim-and-redeem')) {
        claimCalls += 1;
        return jsonResponse({ code: '5002', msg: '请在「设置-账户」完成实名认证后领取。' });
      }
      if (u.includes('/acx/user/customer/group/curuser-group-list')) {
        return jsonResponse({ code: '0', data: [{ isGroupLeader: 'Leader', accountId: '222' }] });
      }
      if (u.endsWith('/acx/charge/account/llmapi/resource/list/statistics')) {
        return jsonResponse({ code: '0', data: { totalBalance: '0', totalPurchaseCount: '0', totalUsed: '0', list: [] } });
      }
      throw new Error(`unexpected url: ${u}`);
    };
    const manager = createBenefitsManager({
      getCookies: () => ({ jsessionid: 'sid-1', Token: 'tok-secret-1' }),
      autoClaim: true,
      enableTimer: false,
    });
    const res = await manager.refresh({ autoClaimIfEnabled: true });
    assert.equal(res.ok, true);
    assert.equal(claimCalls, 1);
    assert.equal(res.autoClaimed.length, 1);
    assert.equal(res.autoClaimed[0].ok, false);
    assert.equal(res.autoClaimed[0].outcome, 'real-name-required');
    assert.equal(res.autoClaimed[0].error, REAL_NAME_REQUIRED_MESSAGE);
    const snap = manager.snapshot();
    assert.equal(snap.accounts[0].needsRealName, true);
    assert.equal(snap.totalNeedsRealName, 1);
    assert.equal(snap.activities[0].canClaim, false);
    assert.equal(snap.lastClaim.outcome, 'real-name-required');
    assert.equal(snap.lastClaim.platformMessage, '请在「设置-账户」完成实名认证后领取。');
    manager.dispose();
  });

  await check('领取接口超时/未确认但复查已领取时判定成功', async () => {
    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/claim-and-redeem')) {
        throw new Error('timeout');
      }
      return jsonResponse({ code: '0', data: { activityCode: '8pL1aTrZ', status: 20 } });
    };
    const r = await claimActivityOnce({ cookies: { jsessionid: 'a', Token: 'b' }, activityId: '8pL1aTrZ' });
    assert.equal(r.ok, true);
    assert.equal(r.outcome, 'claimed');
  });

  await check('HTTP 401 时识别为 expired', async () => {
    globalThis.fetch = async () => jsonResponse({ code: '401', msg: '用户未登录!' }, 401);
    const r = await claimActivityOnce({ cookies: { jsessionid: 'a', Token: 'b' }, activityId: '8pL1aTrZ' });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'expired');
  });

  console.log('\n5. 多账号选号（首选优先 + 最快到期自动切号）与全账号一键/自动领取');
  await check('earliestModelExpiry 只看 SCNet-Max 且余额 > 0 的最早到期包', () => {
    const res = earliestModelExpiry({
      activeList: [
        { model: 'GLM-5.3-Flash', balance: 100_000_000, expireTime: '2026-12-09T23:59:59' },
        { model: 'SCNet-Max', balance: 0, expireTime: '2026-12-10T23:59:59' },
        { model: 'SCNet-Max', balance: 30_000_000, expireTime: '2026-12-15T23:59:59' },
        { model: 'SCNet-Max', balance: 10_000_000, expireTime: '2026-12-12T23:59:59' },
      ],
    });
    assert.equal(res.expireTime, '2026-12-12T23:59:59');
  });

  await check('selectAccountForScnetMax：首选有余量选首选；首选归零自动切最快到期账号', () => {
    const t12 = Date.parse('2026-12-12T23:59:59+08:00');
    const t14 = Date.parse('2026-12-14T23:59:59+08:00');
    const t15 = Date.parse('2026-12-15T23:59:59+08:00');

    // 首选 A 有余量 → 选 A
    const r1 = selectAccountForScnetMax({
      preferredAccountId: 'A',
      accountStates: [
        { id: 'A', label: 'A', usable: true, scnetMaxBalance: 5_000_000, earliestExpiryMs: t15 },
        { id: 'B', label: 'B', usable: true, scnetMaxBalance: 30_000_000, earliestExpiryMs: t12 },
      ],
    });
    assert.equal(r1.selected?.id, 'A');
    assert.equal(r1.reason, 'preferred');
    assert.equal(r1.failover, false);

    // 首选 A 余量为 0 → 在 B(14日)、C(12日)、D(12日但余额更大) 中选最快到期且余额较小的 C
    const r2 = selectAccountForScnetMax({
      preferredAccountId: 'A',
      accountStates: [
        { id: 'A', label: 'A', usable: true, scnetMaxBalance: 0, earliestExpiryMs: Infinity },
        { id: 'B', label: 'B', usable: true, scnetMaxBalance: 30_000_000, earliestExpiryMs: t14 },
        { id: 'D', label: 'D', usable: true, scnetMaxBalance: 25_000_000, earliestExpiryMs: t12 },
        { id: 'C', label: 'C', usable: true, scnetMaxBalance: 10_000_000, earliestExpiryMs: t12 },
      ],
    });
    assert.equal(r2.selected?.id, 'C');
    assert.equal(r2.reason, 'failover-earliest-expiry');
    assert.equal(r2.failover, true);

    // 全部余量为 0 → all-exhausted
    const r3 = selectAccountForScnetMax({
      preferredAccountId: 'A',
      accountStates: [
        { id: 'A', label: 'A', usable: true, scnetMaxBalance: 0 },
        { id: 'B', label: 'B', usable: true, scnetMaxBalance: 0 },
      ],
    });
    assert.equal(r3.selected, null);
    assert.equal(r3.reason, 'all-exhausted');
  });

  await check('账号路由策略：首选优先 vs 最快到期优先（忽略首选）', () => {
    const t11 = Date.parse('2026-12-11T23:59:59+08:00');
    const t12 = Date.parse('2026-12-12T23:59:59+08:00');
    const t15 = Date.parse('2026-12-15T23:59:59+08:00');

    const states = [
      // 首选 A 有余量，但到期最晚
      { id: 'A', label: 'A', usable: true, scnetMaxBalance: 5_000_000, earliestExpiryMs: t15 },
      { id: 'B', label: 'B', usable: true, scnetMaxBalance: 30_000_000, earliestExpiryMs: t12 },
      { id: 'C', label: 'C', usable: true, scnetMaxBalance: 10_000_000, earliestExpiryMs: t11 },
    ];

    // 首选优先：首选有余量 → 选首选
    const preferredFirst = selectAccountForScnetMax({
      preferredAccountId: 'A',
      mode: 'preferred-first',
      accountStates: states,
    });
    assert.equal(preferredFirst.selected?.id, 'A');
    assert.equal(preferredFirst.reason, 'preferred');
    assert.equal(preferredFirst.failover, false);
    assert.equal(preferredFirst.mode, 'preferred-first');

    // 最快到期优先：忽略首选 → 选最快到期的 C（12月11日）
    const earliestFirst = selectAccountForScnetMax({
      preferredAccountId: 'A',
      mode: 'earliest-expiry-first',
      accountStates: states,
    });
    assert.equal(earliestFirst.selected?.id, 'C');
    assert.equal(earliestFirst.reason, 'earliest-expiry-first');
    assert.equal(earliestFirst.failover, true);
    assert.equal(earliestFirst.mode, 'earliest-expiry-first');

    // 最快到期优先：首选本身就是最快到期 → 仍算首选，非故障转移
    const earliestIsPreferred = selectAccountForScnetMax({
      preferredAccountId: 'C',
      mode: 'earliest-expiry-first',
      accountStates: states,
    });
    assert.equal(earliestIsPreferred.selected?.id, 'C');
    assert.equal(earliestIsPreferred.failover, false);

    // 最快到期优先：全部耗尽 → all-exhausted
    const exhausted = selectAccountForScnetMax({
      preferredAccountId: 'A',
      mode: 'earliest-expiry-first',
      accountStates: [
        { id: 'A', label: 'A', usable: true, scnetMaxBalance: 0 },
        { id: 'B', label: 'B', usable: true, scnetMaxBalance: 0 },
      ],
    });
    assert.equal(exhausted.selected, null);
    assert.equal(exhausted.reason, 'all-exhausted');

    // 未知/非法策略值安全回落到首选优先
    assert.equal(normalizeAccountRoutingMode('earliest-expiry-first'), 'earliest-expiry-first');
    assert.equal(normalizeAccountRoutingMode('preferred-first'), 'preferred-first');
    assert.equal(normalizeAccountRoutingMode('bogus'), 'preferred-first');
    assert.equal(normalizeAccountRoutingMode(undefined), 'preferred-first');
    const fallback = selectAccountForScnetMax({
      preferredAccountId: 'A',
      mode: 'bogus',
      accountStates: states,
    });
    assert.equal(fallback.mode, 'preferred-first');
    assert.equal(fallback.selected?.id, 'A');
  });

  await check('多账号管理器：resolveRouteForScnetMax 自动切最快到期、markAccountExhausted 二次切号、一键全领', async () => {
    const accountData = {
      A: {
        claimed: false,
        balance: 0,
        expireTime: undefined,
      },
      B: {
        claimed: false,
        balance: 30_000_000,
        expireTime: '2026-12-15T23:59:59',
      },
      C: {
        claimed: true,
        balance: 15_000_000,
        expireTime: '2026-12-11T23:59:59',
      },
    };
    const claimLog = [];
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const token = init.headers?.Token || '';
      const accId = token.replace('tok-', '');
      const state = accountData[accId];
      if (!state) throw new Error(`unknown token: ${token}`);

      if (u.endsWith('/acx/operation/market/activity/published/list')) {
        return jsonResponse({
          code: '0',
          data: {
            records: [
              {
                marketActivityId: '8pL1aTrZ',
                activityName: '客户端每日领取Token活动',
                status: 'enable',
                activityGoals: '每日免费领 3000 万 Tokens',
                plainActivityContent: '适用于SCNet-Max模型，领取后7天内有效。',
                contentLinkExtra: '每日领取',
                hasResource: true,
                eligible: true,
              },
            ],
            total: 1,
            current: 1,
            pages: 1,
          },
        });
      }
      if (u.endsWith('/acx/market/coupon/redeem-status')) {
        return jsonResponse({ code: '0', data: { activityCode: '8pL1aTrZ', status: state.claimed ? 20 : 0 } });
      }
      if (u.endsWith('/acx/market/coupon/claim-and-redeem')) {
        claimLog.push(accId);
        state.claimed = true;
        state.balance += 30_000_000;
        state.expireTime = state.expireTime || '2026-12-15T23:59:59';
        return jsonResponse({ code: '0', msg: 'success', data: true });
      }
      if (u.includes('/acx/user/customer/group/curuser-group-list')) {
        return jsonResponse({ code: '0', data: [{ isGroupLeader: 'Leader', accountId: `acc-${accId}` }] });
      }
      if (u.endsWith('/acx/charge/account/llmapi/resource/list/statistics')) {
        return jsonResponse({
          code: '0',
          data: {
            totalBalance: String(state.balance),
            totalPurchaseCount: String(state.balance),
            totalUsed: '0',
            list:
              state.balance > 0
                ? [
                    {
                      id: `pkg-${accId}`,
                      resourceId: 'SCNet-Max',
                      balance: String(state.balance),
                      purchaseCount: String(state.balance),
                      status: 'enable',
                      expireTime: state.expireTime,
                    },
                  ]
                : [],
          },
        });
      }
      throw new Error(`unexpected url: ${u}`);
    };

    const multi = createBenefitsManager({
      getAccounts: () => [
        { id: 'A', label: '账号A', preferred: true, hasKey: true, cookies: { jsessionid: 's-A', Token: 'tok-A' } },
        { id: 'B', label: '账号B', preferred: false, hasKey: true, cookies: { jsessionid: 's-B', Token: 'tok-B' } },
        { id: 'C', label: '账号C', preferred: false, hasKey: true, cookies: { jsessionid: 's-C', Token: 'tok-C' } },
      ],
      autoClaim: false,
      enableTimer: false,
    });

    // 首选 A 余量为 0 → 自动选择最快到期的 C（12月11日 < 12月15日），且不改首选
    const route1 = await multi.resolveRouteForScnetMax();
    assert.equal(route1.selectedAccountId, 'C');
    assert.equal(route1.failover, true);
    assert.equal(route1.preferredAccountId, 'A');

    // 若 C 也耗尽了 → 立刻切换到次快到期的 B
    multi.markAccountExhausted('C');
    const route2 = await multi.resolveRouteForScnetMax({ excludeIds: ['C'] });
    assert.equal(route2.selectedAccountId, 'B');
    assert.equal(route2.failover, true);

    // 一键领取全部账号：应只领尚未领的 A 和 B，跳过已领的 C
    const claimAllRes = await multi.claim();
    assert.equal(claimAllRes.ok, true);
    assert.deepEqual(claimLog, ['A', 'B']);
    // 首选 A 领到 3000 万后，下次路由自动切回首选 A！
    const route3 = await multi.resolveRouteForScnetMax();
    assert.equal(route3.selectedAccountId, 'A');
    assert.equal(route3.failover, false);
    assert.equal(route3.reason, 'preferred');

    multi.dispose();
  });

  await check('多账号管理器：切换为「最快到期优先」后忽略首选账号', async () => {
    const accountData = {
      A: { claimed: true, balance: 30_000_000, expireTime: '2026-12-15T23:59:59' },
      B: { claimed: true, balance: 30_000_000, expireTime: '2026-12-14T23:59:59' },
      C: { claimed: true, balance: 15_000_000, expireTime: '2026-12-11T23:59:59' },
    };
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const accId = (init.headers?.Token || '').replace('tok-', '');
      const state = accountData[accId];
      if (!state) throw new Error(`unknown token: ${accId}`);

      if (u.endsWith('/acx/operation/market/activity/published/list')) {
        return jsonResponse({
          code: '0',
          data: {
            records: [
              {
                marketActivityId: '8pL1aTrZ',
                activityName: '客户端每日领取Token活动',
                status: 'enable',
                activityGoals: '每日免费领 3000 万 Tokens',
                plainActivityContent: '适用于SCNet-Max模型，领取后7天内有效。',
                contentLinkExtra: '每日领取',
                hasResource: true,
                eligible: true,
              },
            ],
            total: 1,
            current: 1,
            pages: 1,
          },
        });
      }
      if (u.endsWith('/acx/market/coupon/redeem-status')) {
        return jsonResponse({ code: '0', data: { activityCode: '8pL1aTrZ', status: state.claimed ? 20 : 0 } });
      }
      if (u.includes('/acx/user/customer/group/curuser-group-list')) {
        return jsonResponse({ code: '0', data: [{ isGroupLeader: 'Leader', accountId: `acc-${accId}` }] });
      }
      if (u.endsWith('/acx/charge/account/llmapi/resource/list/statistics')) {
        return jsonResponse({
          code: '0',
          data: {
            totalBalance: String(state.balance),
            totalPurchaseCount: String(state.balance),
            totalUsed: '0',
            list: [
              {
                id: `pkg-${accId}`,
                resourceId: 'SCNet-Max',
                balance: String(state.balance),
                purchaseCount: String(state.balance),
                status: 'enable',
                expireTime: state.expireTime,
              },
            ],
          },
        });
      }
      throw new Error(`unexpected url: ${u}`);
    };

    const multi = createBenefitsManager({
      getAccounts: () => [
        { id: 'A', label: '账号A', preferred: true, hasKey: true, cookies: { jsessionid: 's-A', Token: 'tok-A' } },
        { id: 'B', label: '账号B', preferred: false, hasKey: true, cookies: { jsessionid: 's-B', Token: 'tok-B' } },
        { id: 'C', label: '账号C', preferred: false, hasKey: true, cookies: { jsessionid: 's-C', Token: 'tok-C' } },
      ],
      autoClaim: false,
      enableTimer: false,
    });

    // 默认首选优先 → 选首选 A
    const preferred = await multi.resolveRouteForScnetMax();
    assert.equal(preferred.mode, 'preferred-first');
    assert.equal(preferred.selectedAccountId, 'A');
    assert.equal(preferred.failover, false);

    // 切换为最快到期优先 → 忽略首选，选最快到期的 C（12月11日）
    assert.equal(multi.setAccountRoutingMode('earliest-expiry-first'), 'earliest-expiry-first');
    assert.equal(multi.accountRoutingMode, 'earliest-expiry-first');
    const earliest = await multi.resolveRouteForScnetMax();
    assert.equal(earliest.mode, 'earliest-expiry-first');
    assert.equal(earliest.selectedAccountId, 'C');
    assert.equal(earliest.reason, 'earliest-expiry-first');
    assert.equal(earliest.failover, true);
    // 首选设置不受影响
    assert.equal(earliest.preferredAccountId, 'A');
    assert.equal(multi.snapshot().accountRoutingMode, 'earliest-expiry-first');
    assert.equal(multi.snapshot().routing.mode, 'earliest-expiry-first');

    // 非法值回落到首选优先
    assert.equal(multi.setAccountRoutingMode('nope'), 'preferred-first');
    const back = await multi.resolveRouteForScnetMax();
    assert.equal(back.selectedAccountId, 'A');

    multi.dispose();
  });

  await check('fetchFreeCreditStatistics 兼容新分页 records 格式', async () => {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/acx/user/customer/group/curuser-group-list')) {
        return jsonResponse({ code: '0', data: [{ isGroupLeader: 'Leader', accountId: '999' }] });
      }
      if (u.endsWith('/acx/charge/account/llmapi/resource/list/statistics')) {
        return jsonResponse({
          code: '0',
          data: {
            total: 2,
            pages: 1,
            totalBalance: '57587995',
            totalPurchaseCount: '60000000',
            totalUsed: '2412005',
            records: [
              {
                id: 'pkg-1',
                resourceId: 'SCNet-Max',
                purchaseCount: '30000000',
                balance: '27587995',
                status: 'enable',
                expireTime: '2026-12-24T23:59:59',
              },
              {
                id: 'pkg-2',
                resourceId: 'SCNet-Max',
                purchaseCount: '30000000',
                balance: '30000000',
                status: 'enable',
                expireTime: '2026-12-31T23:59:59',
              },
              {
                id: 'pkg-old',
                resourceId: 'SCNet-Max',
                purchaseCount: '30000000',
                balance: '30000000',
                status: 'disable',
                expireTime: '2026-12-20T23:59:59',
              },
            ],
          },
        });
      }
      throw new Error(`unexpected url: ${u}`);
    };

    const res = await fetchFreeCreditStatistics({ cookies: { jsessionid: 'sid', Token: 'tok' } });
    assert.equal(res.ok, true);
    assert.equal(res.credits.scnetMaxBalance, 57_587_995);
    assert.equal(res.credits.earliestScnetMaxExpireTime, '2026-12-24T23:59:59');
    assert.equal(res.credits.activeList.length, 2);
    assert.equal(res.credits.totalRecords, 3);
  });

  await check('keepalive 参数归一化/校验与 sessionExpired 账号路由保持可用', async () => {
    assert.deepEqual(normalizeKeepalive(undefined), { intervalHours: 12, jitterMinutes: 240 });
    assert.deepEqual(normalizeKeepalive({ intervalHours: 8.9, jitterMinutes: 30.5 }), { intervalHours: 8, jitterMinutes: 30 });
    assert.deepEqual(normalizeKeepalive({ intervalHours: 0, jitterMinutes: 2000 }), { intervalHours: 12, jitterMinutes: 240 });
    assert.equal(validateKeepaliveInput({ intervalHours: 720, jitterMinutes: 1440 }).ok, true);
    assert.equal(validateKeepaliveInput({ intervalHours: 721, jitterMinutes: 60 }).ok, false);
    assert.equal(validateKeepaliveInput({ intervalHours: 12, jitterMinutes: -1 }).ok, false);
    assert.equal(validateKeepaliveInput({ intervalHours: 12, jitterMinutes: 1441 }).ok, false);

    globalThis.fetch = async () => jsonResponse({ code: '401', msg: '用户未登录!' }, 401);
    const mgr = createBenefitsManager({
      getAccounts: () => [
        {
          id: 'A',
          label: '过期但有Key',
          preferred: true,
          phase: 'authorized',
          sessionExpired: true,
          hasKey: true,
          cookies: { jsessionid: 's-A', Token: 'tok-A' },
        },
        {
          id: 'B',
          label: '有余量',
          preferred: false,
          phase: 'authorized',
          sessionExpired: false,
          hasKey: true,
          cookies: { jsessionid: 's-B', Token: 'tok-B' },
        },
      ],
      keepalive: { intervalHours: 6, jitterMinutes: 60 },
      enableTimer: false,
    });
    assert.deepEqual(mgr.snapshot().keepalive, { intervalHours: 6, jitterMinutes: 60 });
    assert.deepEqual(mgr.setKeepalive({ intervalHours: 24, jitterMinutes: 120 }), { intervalHours: 24, jitterMinutes: 120 });
    assert.equal(mgr.snapshot().accounts[0].sessionExpired, true);
    assert.equal(mgr.snapshot().accounts[0].usable, true);
    assert.equal(mgr.snapshot().accounts[0].hasKey, true);

    // 平台返回 401（state.reason === 'expired'）但账号仍有缓存 Key 时，仍可作为兜底路由，不误报 all-exhausted
    const singleMgr = createBenefitsManager({
      getAccounts: () => [
        {
          id: 'A',
          label: '会话过期但Key仍有效',
          preferred: true,
          phase: 'authorized',
          sessionExpired: true,
          hasKey: true,
          cookies: { jsessionid: 's-A', Token: 'tok-A' },
        },
      ],
      enableTimer: false,
    });
    await singleMgr.refresh();
    const snap = singleMgr.snapshot();
    assert.equal(snap.accounts[0].reason, 'expired');
    assert.equal(snap.accounts[0].sessionExpired, true);
    assert.equal(snap.accounts[0].usable, true);
    assert.equal(snap.routing.selectedAccountId, 'A');
    assert.equal(snap.routing.reason, 'fallback-unknown-credits');

    mgr.dispose();
    singleMgr.dispose();
  });

  manager.dispose();
} finally {
  globalThis.fetch = originalFetch;
}

console.log(failures === 0 ? '\n结论：全部通过' : `\n结论：${failures} 项失败`);
process.exitCode = failures === 0 ? 0 : 1;
