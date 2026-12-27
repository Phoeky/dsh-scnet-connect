#!/usr/bin/env node
/**
 * dsh-scnet-connect 自检脚本（不依赖 DSH 运行时，可单独跑）
 *
 * 用法：
 *   node tools/check.mjs            # 静态检查：登录会话、模型目录、模型描述符
 *   node tools/check.mjs --live     # 额外向上游发一次 GET /models（不消耗 token）
 *
 * 输出不会包含 API Key / Cookie 明文。
 */

import fs from 'node:fs';

import { DEFAULT_BASE_URL, buildModel, maskKey, modelLabel } from '../lib/scnet-models.js';
import { readClientCatalog } from '../lib/scnet-client-catalog.js';
import { BUILTIN_MODEL, fetchGatewayModels, pickFreeModels } from '../lib/scnet-catalog.js';
import { sessionFilePath } from '../lib/scnet-platform.js';

const live = process.argv.includes('--live');

function ok(message) {
  console.log(`  ✓ ${message}`);
}
function warn(message) {
  console.log(`  ! ${message}`);
}
function fail(message) {
  console.log(`  ✗ ${message}`);
}

let failures = 0;

console.log('dsh-scnet-connect 自检');
console.log('');

// ---- [1/4] 登录会话 --------------------------------------------------------
console.log('[1/4] 登录会话');
const sessionPath = sessionFilePath({ DSH_HOME: process.env.DSH_HOME });
let apiKey;
let source = '无';
if (fs.existsSync(sessionPath)) {
  try {
    const session = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    const list = Array.isArray(session.accounts) && session.accounts.length > 0 ? session.accounts : [session];
    const preferredId = session.preferredAccountId;
    const pref =
      list.find((a) => a && (a.id === preferredId || a.account?.userId === preferredId)) || list[0];
    apiKey =
      typeof pref?.apiKey === 'string' && pref.apiKey
        ? pref.apiKey
        : typeof session.apiKey === 'string' && session.apiKey
          ? session.apiKey
          : undefined;
    if (apiKey) source = 'login';
    ok(`免客户端会话=${sessionPath}（共 ${list.length} 个账号，来源 ${session.source ?? '?'}）`);
    for (const acc of list) {
      if (!acc || typeof acc !== 'object') continue;
      const name = acc.account?.userName || acc.account?.mobile || acc.id || '?';
      const keyLabel = acc.apiKey ? maskKey(acc.apiKey) : '未缓存（下次请求会自动换）';
      ok(`账号 ${name} key=${keyLabel}${acc.phase ? ` phase=${acc.phase}` : ''}`);
    }
    const expiresAt = pref?.expiresAt || session.expiresAt;
    const leftDays = expiresAt ? Math.round((Date.parse(expiresAt) - Date.now()) / 86_400_000) : undefined;
    if (leftDays !== undefined) {
      ok(leftDays >= 0 ? `缓存 key 约剩 ${leftDays} 天（过期会自动重换）` : '缓存 key 已过期（下次请求会自动重换）');
    }
  } catch (error) {
    warn(`免客户端会话文件无法解析：${error instanceof Error ? error.message : String(error)}`);
  }
} else {
  warn(`没有免客户端登录会话（${sessionPath}）；请在设置页「SCNet Connect」用手机号登录`);
}
if (!apiKey) {
  warn('当前本地没有缓存的 sk- key：请先在设置页登录（或在插件配置里指定 apiKey）');
}

// ---- [2/4] 客户端模型目录（仅元数据，不含凭据） ----------------------------
console.log('');
console.log('[2/4] 模型目录元数据');
const catalog = readClientCatalog({});
const free = pickFreeModels(catalog);
if (catalog) {
  ok(`目录=${catalog.path}`);
  ok(`共 ${catalog.models.length} 个模型，其中标记 priceLabel=free 的有 ${free.length} 个`);
  if (catalog.modifiedAt) ok(`目录更新于 ${new Date(catalog.modifiedAt).toLocaleString()}`);
  if (free.length > 0) ok(`免费模型：${free.map((m) => m.id).join('、')}`);
  else warn('目录里没有 priceLabel=free 的模型（插件会退回内置 SCNet-Max）');
} else {
  warn('未找到客户端模型目录（~/.sclaw/agent/models.json）；插件会退回内置 SCNet-Max');
}

// ---- [3/4] 模型描述符 ------------------------------------------------------
console.log('');
console.log('[3/4] 模型描述符');
const models = free.length > 0 ? free : [{ ...BUILTIN_MODEL }];
for (const meta of models) {
  const model = buildModel({
    modelId: meta.id,
    modelName: modelLabel(meta, meta.id),
    baseUrl: DEFAULT_BASE_URL,
    meta,
  });
  ok(
    `${model.id} → 名称「${model.name}」ctx=${model.contextWindow} max=${model.maxTokens} input=${model.input.join('+')} reasoning=${model.reasoning}`,
  );
}

// ---- [4/4] 上游连通性 ------------------------------------------------------
console.log('');
console.log('[4/4] 上游连通性');
if (!live) {
  warn('跳过真实请求（加 --live 才会发）');
} else if (!apiKey) {
  failures += 1;
  fail('没有缓存的可用凭据，无法测试上游（请先在设置页登录）');
} else {
  const result = await fetchGatewayModels({ baseUrl: DEFAULT_BASE_URL, apiKey });
  if (result.ok) {
    ok(`GET /models 成功，共 ${result.ids.length} 个模型`);
    const liveIds = new Set(result.ids.map((id) => id.toLowerCase()));
    const missing = models.filter((m) => !liveIds.has(m.id.toLowerCase())).map((m) => m.id);
    if (missing.length > 0) warn(`以下本地免费模型不在网关列表里：${missing.join('、')}`);
  } else {
    failures += 1;
    fail(`上游连通性失败：${result.error}`);
  }
}

console.log('');
if (failures > 0) {
  console.log(`自检失败：${failures} 项`);
  process.exitCode = 1;
} else {
  console.log(`自检通过（凭据来源：${source}）。`);
}
