#!/usr/bin/env node
// 免客户端登录的离线回归（不访问 www.scnet.cn，用全局 fetch 桩）：
//   1. 发短信/图形验证码网络异常 → 中文错误，不甩英文 500；
//   2. 未注册手机号走注册通道，成功结果保留 via=register（设置页自动注册提示依赖它）；
//   3. 登录提交抛网络异常 → phase=failed，不留在 pending。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createLoginManager } from '../lib/scnet-login.js';

const dirs = [];
function tempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scnet-login-'));
  dirs.push(dir);
  return dir;
}

function json(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers || {}) },
  });
}

const realFetch = globalThis.fetch;
let mode = 'normal';
let smsCodeReturned = '0';
let currentMockUser = { id: 7, userName: 'tester', mobilephoneNum: '138****1234', apiKey: 'sk-test-1234567890' };

globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (mode === 'throw-captcha' && url.includes('/sso/captcha.action')) {
    throw new TypeError('fetch failed');
  }
  if (mode === 'throw-sms' && url.includes('/sso/sendRegisterMessageCode.action')) {
    throw new TypeError('fetch failed');
  }
  if (mode === 'throw-submit' && (url.includes('/sso/auth/login.action') || url.includes('/sso/registerByMobilephoneNum.action'))) {
    throw new TypeError('fetch failed');
  }

  if (url.includes('/sso/captcha.action')) {
    return json({ code: '0', data: 'data:image/png;base64,AAAA' });
  }
  if (url.includes('/sso/sendRegisterMessageCode.action')) {
    return json({ code: smsCodeReturned });
  }
  if (url.includes('/sso/registerByMobilephoneNum.action') || url.includes('/sso/auth/login.action')) {
    return json({ code: '0', data: '/ac/api/auth/loginSsoRedirect.action?ticket=t1' });
  }
  if (url.includes('/ac/api/auth/loginSsoRedirect.action')) {
    const headers = new Headers();
    headers.append('set-cookie', `jsessionid=js-${currentMockUser.id}; Path=/`);
    headers.append('set-cookie', `Token=tok-${currentMockUser.id}; Path=/`);
    return new Response('', { status: 200, headers });
  }
  if (url.includes('/acx/user/users/current-user-info')) {
    if (mode === 'expired-session') return json({ code: '0', data: {} }, { status: 401 });
    if (mode === 'network-session') throw new TypeError('fetch failed');
    const headers = mode === 'renew-cookie' ? { 'set-cookie': 'jsessionid=js-renewed-303; Path=/' } : undefined;
    return json({
      code: '0',
      data: {
        id: currentMockUser.id,
        userName: currentMockUser.userName,
        mobilephoneNum: currentMockUser.mobilephoneNum,
      },
    }, headers ? { headers } : {});
  }
  if (url.includes('/acx/llm/api-key/createActivityApiKey')) {
    if (mode === 'key-rotation') {
      currentMockUser = { ...currentMockUser, apiKey: 'sk-refreshed-3333333333' };
    }
    return json({ code: '0', data: { apiKey: currentMockUser.apiKey, baseUrl: 'https://api.scnet.cn/api/llm/v1' } });
  }
  if (url.includes('/acx/user/users/logout')) {
    return json({ code: '0' });
  }
  return json({ code: '0', data: {} });
};

let failures = 0;
function check(label, actual, expected) {
  const ok = Object.is(actual, expected);
  if (!ok) failures++;
  console.log(`  ${ok ? '✓' : '✗'} ${label}: ${actual}${ok ? '' : `  (期望 ${expected})`}`);
}

try {
  console.log('1. 图形验证码网络异常');
  {
    const home = tempHome();
    const login = createLoginManager({ env: { DSH_HOME: home } });
    mode = 'throw-captcha';
    const result = await login.captcha();
    check('ok=false', result.ok, false);
    check('reason=network', result.reason, 'network');
    check('提示是中文', /网络连接异常/.test(result.message), true);
  }

  console.log('\n2. 发短信网络异常');
  {
    const home = tempHome();
    const login = createLoginManager({ env: { DSH_HOME: home } });
    mode = 'throw-sms';
    const result = await login.sendSmsCode('13812345678', 'abcd');
    check('ok=false', result.ok, false);
    check('reason=network', result.reason, 'network');
    check('提示是中文', /网络连接异常/.test(result.message), true);
  }

  console.log('\n3. 未注册号走注册通道，via 保留');
  {
    const home = tempHome();
    const login = createLoginManager({ env: { DSH_HOME: home } });
    mode = 'normal';
    smsCodeReturned = '0'; // 0 = 该号未注册
    const sms = await login.sendSmsCode('13812345678', 'abcd');
    check('发码成功', sms.ok, true);
    check('registered=false', sms.registered, false);
    const result = await login.loginWithSms({ phone: '13812345678', smsCode: '123456' });
    check('登录成功', result.ok, true);
    check('via=register', result.via, 'register');
    check('phase=authorized', result.phase, 'authorized');
    const file = login.sessionFilePath();
    check('会话文件已写', fs.existsSync(file), true);
    const session = JSON.parse(fs.readFileSync(file, 'utf8'));
    check('会话含 sk- key', typeof session.apiKey === 'string' && session.apiKey.startsWith('sk-'), true);
  }

  console.log('\n4. 登录提交网络异常不留在 pending');
  {
    const home = tempHome();
    const login = createLoginManager({ env: { DSH_HOME: home } });
    mode = 'throw-submit';
    smsCodeReturned = '1004'; // 已注册，走 login 接口
    await login.sendSmsCode('13812345678', 'abcd');
    const result = await login.loginWithSms({ phone: '13812345678', smsCode: '123456' });
    check('ok=false', result.ok, false);
    check('phase=failed', result.phase, 'failed');
    check('提示是中文', /网络连接异常/.test(result.error), true);
    check('pending 已清空', result.pending, undefined);
  }

  console.log('\n5. 多账号：旧单账号无感迁移 + 添加第二账号 + 切首选 + 单账号移除');
  {
    const home = tempHome();
    // 先写入一份旧版单账号会话文件
    const legacyFile = path.join(home, 'scnet-session.json');
    fs.writeFileSync(
      legacyFile,
      JSON.stringify({
        cookies: { jsessionid: 'js-legacy', Token: 'tok-legacy' },
        apiKey: 'sk-legacy-1111111111',
        account: { userId: '101', userName: 'accA', mobile: '138****0001' },
        source: 'web',
      }),
    );

    const login = createLoginManager({ env: { DSH_HOME: home } });
    check('旧文件迁移后账号数=1', login.listAccounts().length, 1);
    check('旧文件首选账号=101', login.preferredAccountId(), '101');
    check('首选 key 正确', login.currentKey(), 'sk-legacy-1111111111');

    // 添加第二个账号（默认不覆盖首选）
    mode = 'normal';
    smsCodeReturned = '1004';
    currentMockUser = { id: 202, userName: 'accB', mobilephoneNum: '139****0002', apiKey: 'sk-accb-2222222222' };
    await login.sendSmsCode('13912340002', 'abcd');
    const added = await login.loginWithSms({ phone: '13912340002', smsCode: '654321' });
    check('添加第二账号成功', added.ok, true);
    check('账号数=2', login.listAccounts().length, 2);
    check('默认保留原首选=101', login.preferredAccountId(), '101');
    check('可按 ID 取账号 B 的 key', login.currentKey('202'), 'sk-accb-2222222222');

    // 添加账号失败不应破坏已有账号
    mode = 'throw-submit';
    await login.sendSmsCode('13712340003', 'abcd');
    const bad = await login.loginWithSms({ phone: '13712340003', smsCode: '000000' });
    check('第三账号失败返回 ok=false', bad.ok, false);
    check('已有 2 个账号完好无损', login.listAccounts().length, 2);
    check('原首选仍为 authorized', login.snapshot().phase, 'authorized');

    // 切换首选到 202 并验证重启持久化
    mode = 'normal';
    const switched = login.setPreferredAccount('202');
    check('切首选成功', switched.ok, true);
    check('当前首选=202', login.preferredAccountId(), '202');
    const reloaded = createLoginManager({ env: { DSH_HOME: home } });
    check('重启后账号数=2', reloaded.listAccounts().length, 2);
    check('重启后首选仍为 202', reloaded.preferredAccountId(), '202');
    check('重启后首选 key=accB', reloaded.currentKey(), 'sk-accb-2222222222');

    // 移除首选账号 202，自动顺延到 101
    const rm1 = await reloaded.removeAccount('202');
    check('移除 202 成功', rm1.ok, true);
    check('剩余 1 个账号', reloaded.listAccounts().length, 1);
    check('新首选自动顺延为 101', reloaded.preferredAccountId(), '101');

    // 移除最后一个账号 101，清理文件回到 idle
    const rm2 = await reloaded.removeAccount('101');
    check('移除最后账号成功', rm2.ok, true);
    check('剩余 0 个账号', reloaded.listAccounts().length, 0);
    check('会话文件已删除', fs.existsSync(legacyFile), false);
    check('phase 回到 idle', reloaded.snapshot().phase, 'idle');
  }

  console.log('\n6. 检查登录时为过期模型 Key 换新，会话过期保留 Key（软标记）并支持保活/401 失效');
  {
    const home = tempHome();
    const file = path.join(home, 'scnet-session.json');
    const expiredKeyAccount = {
      id: '303',
      cookies: { jsessionid: 'js-303', Token: 'tok-303' },
      apiKey: 'sk-expired-3033333333',
      account: { userId: '303', userName: 'accC' },
      phase: 'authorized',
      expiresAt: '2020-01-01T00:00:00.000Z',
    };
    fs.writeFileSync(file, JSON.stringify({ version: 2, preferredAccountId: '303', accounts: [expiredKeyAccount] }));
    const login = createLoginManager({ env: { DSH_HOME: home } });
    mode = 'key-rotation';
    currentMockUser = { id: 303, userName: 'accC', mobilephoneNum: '138****0303', apiKey: 'sk-refreshed-3333333333' };
    const refreshed = await login.validate();
    check('有效平台会话校验成功', refreshed.ok, true);
    check('过期 Key 已换新', login.currentKey('303'), 'sk-refreshed-3333333333');
    check('新 Key 有效期已更新', Date.parse(login.listAccounts()[0].expiresAt) > Date.now(), true);

    // 瞬时网络抖动不应打 sessionExpired 软标记，也不破坏现有 Key
    mode = 'network-session';
    const netValidate = await login.validate();
    check('网络异常返回 ok=false', netValidate.ok, false);
    check('网络异常不打 sessionExpired', login.listAccounts()[0].sessionExpired, false);
    check('网络异常保留现有 phase=authorized', login.listAccounts()[0].phase, 'authorized');
    check('网络异常保留现有 Key', login.currentKey('303'), 'sk-refreshed-3333333333');
    const netEnsure = await login.ensureKey(undefined, '303');
    check('ensureKey 网络异常仍返回现有 Key', netEnsure, 'sk-refreshed-3333333333');
    check('ensureKey 网络异常不打 sessionExpired', login.listAccounts()[0].sessionExpired, false);

    // 平台会话 401：有缓存 Key 时保留 phase=authorized + sessionExpired=true（重启保持）
    mode = 'expired-session';
    const expired = await login.validate();
    check('平台会话 401 明确识别过期', expired.results[0].reason, 'expired');
    check('有缓存 Key 时保持 phase=authorized', login.listAccounts()[0].phase, 'authorized');
    check('有缓存 Key 时设置 sessionExpired=true', login.listAccounts()[0].sessionExpired, true);
    check('有缓存 Key 时保留 Key 不清空', login.currentKey('303'), 'sk-refreshed-3333333333');
    check('ensureKey 在会话过期时仍返回缓存 Key', await login.ensureKey(undefined, '303'), 'sk-refreshed-3333333333');
    const reloadedSoft = createLoginManager({ env: { DSH_HOME: home } });
    check('重启后 sessionExpired 软标记保持', reloadedSoft.listAccounts()[0].sessionExpired, true);
    check('重启后仍保持 authorized', reloadedSoft.listAccounts()[0].phase, 'authorized');

    // keepAlive：会话恢复后回写续发 Cookie 并清除 sessionExpired 软标记
    mode = 'renew-cookie';
    const ka = await reloadedSoft.keepAlive(undefined, '303');
    check('keepAlive 成功', ka.ok, true);
    check('keepAlive 回写续发 Cookie', reloadedSoft.currentCookies('303').jsessionid, 'js-renewed-303');
    check('keepAlive 清除 sessionExpired', reloadedSoft.listAccounts()[0].sessionExpired, false);

    // invalidateKey：清空 Key 且置 phase=failed；无 Key + 会话过期 → phase=expired
    await reloadedSoft.invalidateKey(undefined, '303');
    check('invalidateKey 清空 apiKey', reloadedSoft.currentKey('303'), undefined);
    check('invalidateKey 置 phase=failed', reloadedSoft.listAccounts()[0].phase, 'failed');
    check('invalidateKey 清除 sessionExpired', reloadedSoft.listAccounts()[0].sessionExpired, false);

    // 无 Key 时 keepAlive 重取新 Key 应恢复 phase=authorized
    mode = 'key-rotation';
    const kaRecovered = await reloadedSoft.keepAlive(undefined, '303');
    check('无 Key 时 keepAlive 重取成功', kaRecovered.ok, true);
    check('无 Key 时 keepAlive renewed=true', kaRecovered.renewed, true);
    check('无 Key 时 keepAlive 恢复 phase=authorized', reloadedSoft.listAccounts()[0].phase, 'authorized');
    check('无 Key 时 keepAlive 写入新 Key', reloadedSoft.currentKey('303'), 'sk-refreshed-3333333333');

    // 再次失效后遇到会话过期：ensureKey 返回 undefined 并置 phase=expired
    await reloadedSoft.invalidateKey(undefined, '303');
    mode = 'expired-session';
    check('无 Key 且会话过期时 ensureKey 返回 undefined', await reloadedSoft.ensureKey(undefined, '303'), undefined);
    check('无 Key 且会话过期时置 phase=expired', reloadedSoft.listAccounts()[0].phase, 'expired');
  }
} finally {
  globalThis.fetch = realFetch;
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}

console.log(failures === 0 ? '\n结论：全部通过' : `\n结论：${failures} 项失败`);
process.exitCode = failures === 0 ? 0 : 1;
