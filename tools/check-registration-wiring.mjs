#!/usr/bin/env node
// 源码级契约检查：issue #1 的根因是「注册失败就提前 return」，导致设置页路由
// 根本没挂上、浏览器只拿到 404。行为单测覆盖不到 `apply()`（它依赖 DSH 运行时），
// 这里用最小代价盯住三条不变量，防止有人再把 return 加回去：
//
//   1. 注册 provider 的 catch 块里不能有裸 return；
//   2. 设置页路由（ctx.inject(['webServer'])）必须在注册块之后、无条件执行；
//   3. 状态读取不能再硬编码 registered=true。

import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8');

const registerStart = source.indexOf('// ---- 注册 provider');
const statusStart = source.indexOf('// ---- 设置页数据面');
assert.ok(registerStart > 0, '找不到「注册 provider」段落');
assert.ok(statusStart > registerStart, '设置页数据面必须在注册 provider 之后');

const registerBlock = source.slice(registerStart, statusStart);
const statusBlock = source.slice(statusStart);

let failures = 0;
function check(label, fn) {
  try {
    fn();
    console.log(`  ✓ ${label}`);
  } catch (error) {
    failures++;
    console.log(`  ✗ ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log('1. 注册失败不再中断启动');
check('注册块包含 catch', () => assert.match(registerBlock, /\} catch \(error\) \{/));
check('注册块没有裸 return（提前中断）', () => assert.doesNotMatch(registerBlock, /^\s*return;$/m));
check('catch 里仍写诊断快照', () => assert.match(registerBlock, /writeStatus\(await buildStatus\(\)\)/));

console.log('\n2. 设置页路由无条件注册');
check('路由依赖宿主连接服务', () => assert.match(statusBlock, /ctx\.inject\?\.\(\['webServer', 'connection'\]/));
check('管理路由统一使用认证包装器', () => assert.match(statusBlock, /webServer\.register\(createSettingsRoute\(child\.connection/));
check('旧准入方法只保留在兼容校验，不再中断路由挂载', () =>
  assert.doesNotMatch(statusBlock, /if\s*\([^)]*requestRejection[^)]*\)\s*return/));
check('路由注册不依赖 registration 变量', () => assert.doesNotMatch(statusBlock, /if \(registration\)/));

console.log('\n3. 状态按真实注册结果输出');
check('不再硬编码 buildStatus(true)', () => assert.doesNotMatch(source, /buildStatus\(true\)/));
check('/status 立即返回本地快照，后台合并校验账号', () => {
  assert.match(source, /\/status',[\s\S]{0,600}buildStatus\(\)[\s\S]{0,120}validateAccountsInBackground\(\)/);
  const statusRoute = source.match(/'\/status',[\s\S]*?\{ methods: \['GET', 'HEAD'\] \}/)?.[0] ?? '';
  assert.doesNotMatch(statusRoute, /await login\.validate/);
});
check('状态包含 error 字段', () => assert.match(source, /error: registrationError \?\? undefined/));
check('状态包含 conflict 字段', () => assert.match(source, /conflict: registrationConflict \?\? undefined/));

console.log('\n4. 刷新或切换模型后主动通知 DSH 刷新注册');
check('rebuild 调用 registration.replace([PROVIDER_ID])', () =>
  assert.match(source, /const rebuild = \(\) => \{[\s\S]{0,400}registration\.replace\(\[PROVIDER_ID\]\)/),
);

console.log('\n5. 路由选中的账号优先于静态配置 apiKey');
check('resolveCredential 仅在无路由 accountId 时使用 options.apiKey', () => {
  const start = source.indexOf('async function resolveCredential(');
  const block = source.slice(start, start + 900);
  assert.ok(start > 0, '找不到 resolveCredential');
  assert.match(block, /const targetAccountId = accountIdOverride \|\| activeAccountContext\.getStore\(\)\?\.accountId;[\s\S]{0,80}if \(!targetAccountId\) \{\s*const overrideKey = [^;]*options\.apiKey/);
});

console.log('\n6. 会话保活定时器与 401 自愈契约');
check('注册 /accounts/keepalive 路由且校验非法参数返回 400', () => {
  assert.match(source, /route\('\/accounts\/keepalive'/);
  assert.match(source, /validateKeepaliveInput\(body\)/);
  assert.match(source, /sendJson\(res, 400, \{ ok: false, error: validated\.error, status \}\)/);
});
check('scheduleKeepalive 对 setTimeout 延时做 32 位上限保护', () => {
  assert.match(source, /const MAX_KEEPALIVE_TIMEOUT_MS = 2_147_483_647;/);
  assert.match(source, /Math\.min\(MAX_KEEPALIVE_TIMEOUT_MS, Math\.max\(0, earliest - now\)\)/);
});
check('onUnauthorized 避开 suspended 与静态配置 apiKey', () => {
  const start = source.indexOf('onUnauthorized:');
  const block = source.slice(start, start + 500);
  assert.ok(start > 0, '找不到 onUnauthorized');
  assert.match(block, /if \(suspended\) return undefined;/);
  assert.match(block, /if \(!routedAccountId && typeof options\.apiKey === 'string' && options\.apiKey\.trim\(\)\)/);
});

console.log(failures === 0 ? '\n结论：全部通过' : `\n结论：${failures} 项失败`);
process.exitCode = failures === 0 ? 0 : 1;
