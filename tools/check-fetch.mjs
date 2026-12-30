#!/usr/bin/env node
// 验证 createRetryFriendlyFetch：真实 HTTP 形状 + 假 fetch 注入。
// 重点覆盖 400/10013 的「一次性自愈」：同一请求体只改写一次，第二次原样失败。
import {
  createRetryFriendlyFetch,
  sanitizePiContext,
  shouldNormalizeUpstreamError,
  withRetryFriendlyFetch,
  withSanitizedContext,
} from '../lib/scnet-fetch.js';

// —— 复刻自 dsh-llm-pi-ai/lib/index.js 的 classifyPiAiError（含正则顺序）——
function classifyPiAiError(message) {
  if (/\b(?:401|403)\b/.test(message)) return 'AUTH';
  if (/\b429\b|rate.?limit/i.test(message)) return 'RATE_LIMIT';
  if (/\b413\b|payload too large|request body too large/i.test(message)) return 'INVALID_REQUEST';
  if (/\b400\b|invalid.?request/i.test(message)) return 'INVALID_REQUEST';
  if (/\b5\d\d\b/.test(message)) return 'SERVER';
  if (/\btime(?:d)?\s*out\b|timeout/i.test(message)) return 'TIMEOUT';
  if (/stream ended (?:before|without)\b/i.test(message)) return 'TRANSPORT';
  return 'PI_AI_ERROR';
}

let failures = 0;
function expect(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` (期望 ${JSON.stringify(expected)})`}`);
  if (!ok) failures += 1;
}

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

console.log('1. 5xx 抖动仍然改写');
{
  const body = { error: { message: 'routing changed', type: 'invalid_request_error', code: '10008' } };
  const wrapped = createRetryFriendlyFetch({ fetchImpl: async () => jsonResponse(503, body) });
  const res = await wrapped('https://example.invalid/x', { body: '{"a":1}' });
  const parsed = await res.json();
  expect('状态保留 503', res.status, 503);
  expect('type=api_error', parsed.error.type, 'api_error');
  expect('归类 SERVER', classifyPiAiError(`503: ${JSON.stringify(parsed)}`), 'SERVER');
}

console.log('\n2. 400/10013 第一次：改写为可重试');
{
  const body = {
    error: {
      message: 'Invalid request parameters. (request_id: 4a941908b455b68c-20261110154156187)',
      type: 'invalid_request_error',
      param: null,
      code: '10013',
    },
  };
  const wrapped = createRetryFriendlyFetch({ fetchImpl: async () => jsonResponse(400, body) });
  const res = await wrapped('https://example.invalid/x', { body: '{"model":"SCNet-Max","n":1}' });
  expect('状态 400 → 500', res.status, 500);
  const parsed = await res.json();
  expect('type=api_error', parsed.error.type, 'api_error');
  expect('code 保留 10013', parsed.error.code, '10013');
  const formatted = `500: ${JSON.stringify(parsed)}`;
  expect('归类 SERVER（可重试）', classifyPiAiError(formatted), 'SERVER');
  expect('保留 request_id', formatted.includes('4a941908b455b68c-20261110154156187'), true);
  expect('不再含 "Invalid request"', /invalid.?request/i.test(formatted), false);
}

console.log('\n3. 同一请求体第二次 10013：原样透传（真参数错误立刻失败）');
{
  const body = {
    error: { message: 'Invalid request parameters. (request_id: abc)', type: 'invalid_request_error', code: '10013' },
  };
  const wrapped = createRetryFriendlyFetch({ fetchImpl: async () => jsonResponse(400, body) });
  const init = { body: '{"model":"SCNet-Max","n":2}' };
  const first = await wrapped('https://example.invalid/x', init);
  expect('第一次改写 500', first.status, 500);
  const second = await wrapped('https://example.invalid/x', init);
  expect('第二次保持 400', second.status, 400);
  const parsed = await second.json();
  expect('第二次 type 原样', parsed.error.type, 'invalid_request_error');
  // 不同请求体（新的一次调用）仍然给一次自愈机会。
  const third = await wrapped('https://example.invalid/x', { body: '{"model":"SCNet-Max","n":3}' });
  expect('不同 body 重新自愈', third.status, 500);
}

console.log('\n4. 其它状态码不被改写');
for (const [label, status, body] of [
  ['401', 401, { error: { message: 'Authentication Failed', type: 'invalid_request_error', code: '401' } }],
  ['400 但非 10013', 400, { error: { message: 'bad', type: 'invalid_request_error', code: '10006' } }],
  ['200 正常', 200, { choices: [] }],
]) {
  const wrapped = createRetryFriendlyFetch({ fetchImpl: async () => jsonResponse(status, body) });
  const res = await wrapped('https://example.invalid/x', { body: '{"model":"x"}' });
  expect(`${label} 不改写`, res.status, status);
}

console.log('\n5. 非 JSON 与空 body');
{
  const wrapped = createRetryFriendlyFetch({
    fetchImpl: async () => new Response('<html>bad gateway</html>', { status: 503 }),
  });
  const res = await wrapped('https://example.invalid/x', {});
  expect('非 JSON 原样', res.status, 503);
}
{
  const body = { error: { message: 'Invalid request parameters.', type: 'invalid_request_error', code: '10013' } };
  const wrapped = createRetryFriendlyFetch({ fetchImpl: async () => jsonResponse(400, body) });
  const res = await wrapped('https://example.invalid/x', {});
  expect('无请求体时不自愈', res.status, 400);
}

console.log('\n6. shouldNormalizeUpstreamError 边界');
expect('503+10008', shouldNormalizeUpstreamError(503, { error: { type: 'invalid_request_error', code: '10008' } }), true);
expect('503+未知码', shouldNormalizeUpstreamError(503, { error: { type: 'invalid_request_error', code: '99999' } }), false);
expect('400 永不走 5xx 分支', shouldNormalizeUpstreamError(400, { error: { type: 'invalid_request_error', code: '10008' } }), false);

console.log('\n7. withRetryFriendlyFetch 透传 fetch');
{
  let seen;
  const api = {
    stream: async (model, context, options) => {
      seen = options?.fetch;
      return 'stream-ok';
    },
    streamSimple: async (model, context, options) => {
      seen = options?.fetch;
      return 'simple-ok';
    },
  };
  const injected = async () => new Response('{}');
  const wrapped = withRetryFriendlyFetch(api, injected);
  await wrapped.stream({}, {}, undefined);
  expect('stream 注入', seen === injected, true);
  await wrapped.streamSimple({}, {}, { temperature: 1 });
  expect('streamSimple 注入', seen === injected, true);
}

console.log('\n8. 数字错误码与重建响应头回归');
expect('503+数字未知码不改写', shouldNormalizeUpstreamError(503, { error: { type: 'invalid_request_error', code: 99999 } }), false);
expect('503+数字已知码可改写', shouldNormalizeUpstreamError(503, { error: { type: 'invalid_request_error', code: 10008 } }), true);
for (const status of [400, 503]) {
  const code = status === 400 ? '10013' : '10008';
  const wrapped = createRetryFriendlyFetch({
    fetchImpl: async () => new Response(JSON.stringify({ error: { type: 'invalid_request_error', code } }), {
      status,
      headers: { 'content-encoding': 'gzip', 'transfer-encoding': 'chunked', 'content-length': '123', 'x-request-id': 'local-regression' },
    }),
  });
  const res = await wrapped('https://example.invalid/x', { body: '{"regression":true}' });
  for (const header of ['content-encoding', 'transfer-encoding', 'content-length']) {
    expect(`状态 ${status} 删除 ${header}`, res.headers.get(header), null);
  }
  expect('保留追踪头', res.headers.get('x-request-id'), 'local-regression');
  expect('响应体仍是 JSON', (await res.json()).error.type, 'api_error');
}

console.log('\n9. sanitizePiContext：修 pi-ai 的 sections undefined.length 崩溃');
{
  // 线上事故（2026-11-17）：system 消息 sections 里值为 undefined 时，
  // pi-ai utils/text.js:17 的 parts.filter(p => p.length) 会抛
  // "Cannot read properties of undefined (reading 'length')"。
  // 这里只验证净化本身；真实崩溃链已用解包出来的 pi-ai 单独验证过。

  const poisoned = {
    systemPrompt: 'sp',
    messages: [
      {
        role: 'system',
        content: [{ type: 'text', text: 'p' }],
        sections: { good: 'ok', broken: undefined, removed: null, numeric: 7 },
        timestamp: 0,
        toolsAdded: [{ name: 'pwsh' }],
      },
      { role: 'user', content: [{ type: 'text', text: 'x' }], timestamp: 1 },
    ],
    tools: [],
  };

  const cleaned = sanitizePiContext(poisoned);
  expect('只保留字符串 section', JSON.stringify(cleaned.messages[0].sections), '{"good":"ok"}');
  expect('其它字段保留', cleaned.messages[0].toolsAdded.length, 1);
  expect('user 消息不受影响', cleaned.messages[1].content[0].text, 'x');
  expect('systemPrompt 保留', cleaned.systemPrompt, 'sp');

  // 纯函数：原对象不被改写
  expect('原对象 sections 键未变', Object.keys(poisoned.messages[0].sections).length, 4);
  expect('原对象仍含 undefined', poisoned.messages[0].sections.broken, undefined);

  // 全部合法时原样返回同一引用（零开销）
  const healthy = {
    messages: [{ role: 'system', content: [{ type: 'text', text: 'p' }], sections: { a: 'x' } }],
  };
  expect('无需清洗时返回同一引用', sanitizePiContext(healthy) === healthy, true);

  // sections 清空后整个字段被移除（等价于「没有 section」）
  const allBad = {
    messages: [{ role: 'system', content: [{ type: 'text', text: 'p' }], sections: { a: undefined } }],
  };
  const cleanedAllBad = sanitizePiContext(allBad);
  expect('全非法时移除 sections 字段', 'sections' in cleanedAllBad.messages[0], false);

  // 边界输入不抛
  for (const weird of [undefined, null, {}, { messages: null }, { messages: 'x' }]) {
    expect('边界输入不抛', (() => { try { sanitizePiContext(weird); return true; } catch { return false; } })(), true);
  }
  // 非 system 角色即使带 sections 也不动
  const userWithSections = { messages: [{ role: 'user', content: 'x', sections: { a: undefined } }] };
  expect('非 system 角色不改', sanitizePiContext(userWithSections) === userWithSections, true);

  // 包装器确实把净化后的 context 交给 pi-ai
  let received;
  const api = {
    stream: async (model, context) => { received = context; return 's'; },
    streamSimple: async (model, context) => { received = context; return 's'; },
  };
  const wrapped = withRetryFriendlyFetch(api, async () => new Response('{}'));
  await wrapped.streamSimple({}, poisoned, {});
  expect('streamSimple 收到净化后的 sections', JSON.stringify(received.messages[0].sections), '{"good":"ok"}');
  await wrapped.stream({}, poisoned, {});
  expect('stream 收到净化后的 sections', JSON.stringify(received.messages[0].sections), '{"good":"ok"}');
}

console.log('\n10. sanitizePiContext：修 content 块缺失字段导致的 undefined.length');
{
  // pi-ai 1.3.0 的 estimateMessageTokens（estimate.js:42/45/48）对 assistant 消息
  // 逐块取 block.text.length / block.thinking.length / block.name.length，
  // 字段缺失即抛 "Cannot read properties of undefined (reading 'length')"；
  // content 若是字符串，for...of 会把字符当块，同样崩。
  // 这条路径发生在 fetch 之前（clampMaxTokensToContext），fetch 层拦不到。
  const U = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
  const poisonedBlocks = {
    messages: [
      {
        role: 'assistant',
        content: [
          { type: 'text' },
          { type: 'thinking' },
          { type: 'toolCall', id: 'c1', arguments: {} },
        ],
        timestamp: 0,
        usage: U,
      },
    ],
  };
  const cleanedBlocks = sanitizePiContext(poisonedBlocks);
  const blocks = cleanedBlocks.messages[0].content;
  expect('text.text 补成空串', blocks[0].text, '');
  expect('thinking.thinking 补成空串', blocks[1].thinking, '');
  expect('toolCall.name 补成空串', blocks[2].name, '');
  expect('其余字段保留', blocks[2].id, 'c1');
  expect('原对象块未被改写', poisonedBlocks.messages[0].content[0].text, undefined);

  // content 是字符串的 assistant 消息 → 包成 text 块
  const stringContent = { messages: [{ role: 'assistant', content: 'hi', timestamp: 0, usage: U }] };
  const cleanedString = sanitizePiContext(stringContent);
  expect('字符串 content 变块', JSON.stringify(cleanedString.messages[0].content), '[{"type":"text","text":"hi"}]');
  const emptyString = { messages: [{ role: 'assistant', content: '', timestamp: 0, usage: U }] };
  expect('空字符串 content 变空数组', JSON.stringify(sanitizePiContext(emptyString).messages[0].content), '[]');

  // 正常块原样返回同一引用（零开销）
  const healthyBlocks = {
    messages: [
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'ok' },
          { type: 'thinking', thinking: 't' },
          { type: 'toolCall', id: 'c', name: 'n', arguments: {} },
        ],
        timestamp: 0,
        usage: U,
      },
    ],
  };
  expect('正常块返回同一引用', sanitizePiContext(healthyBlocks) === healthyBlocks, true);

  // user / toolResult 的字符串 content 是合法形状，不能动
  const userString = { messages: [{ role: 'user', content: 'plain', timestamp: 0 }] };
  expect('user 字符串 content 不改', sanitizePiContext(userString) === userString, true);

  // withSanitizedContext：关闭重试时净化仍在
  let seen;
  const raw = {
    stream: (m, c) => { seen = c; return 's'; },
    streamSimple: (m, c) => { seen = c; return 's'; },
  };
  const sanitizedOnly = withSanitizedContext(raw);
  sanitizedOnly.streamSimple({}, poisonedBlocks, {});
  expect('withSanitizedContext 仍净化 content', seen.messages[0].content[0].text, '');
  sanitizedOnly.stream({}, poisonedBlocks, {});
  expect('withSanitizedContext.stream 也净化', seen.messages[0].content[0].text, '');
}

console.log('\n11. 401 自愈：重取 Key 重试一次，且保留 SSE 中断包装与错误归一化');
{
  // (a) 401 -> 调 onUnauthorized -> 替换 Authorization 头 -> 重试返回 200
  let calls = 0;
  let seenAuth = [];
  let seenSignal;
  const controller = new AbortController();
  const wrapped = createRetryFriendlyFetch({
    onUnauthorized: async ({ signal }) => {
      seenSignal = signal;
      return 'sk-new-key';
    },
    fetchImpl: async (input, init) => {
      calls += 1;
      seenAuth.push(new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get('authorization'));
      if (calls === 1) return jsonResponse(401, { error: { message: 'invalid key' } });
      return jsonResponse(200, { ok: true });
    },
  });
  const res = await wrapped(new Request('https://example.invalid/chat', {
    method: 'POST',
    headers: { authorization: 'Bearer sk-old-key' },
  }), { signal: controller.signal });
  expect('401 重试后返回 200', res.status, 200);
  expect('共请求 2 次', calls, 2);
  expect('请求头已替换为新 Key', seenAuth, ['Bearer sk-old-key', 'Bearer sk-new-key']);
  expect('onUnauthorized 收到 signal', seenSignal === controller.signal, true);
}
{
  // (b) 401 重试返回 200 SSE 流仍经过 withInterruptionAwareBody
  let calls = 0;
  let interrupted = false;
  const wrapped = createRetryFriendlyFetch({
    onUnauthorized: async () => 'sk-new-key',
    onInterrupt: () => { interrupted = true; },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(401, { error: { message: 'invalid key' } });
      const sse = [
        'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n',
        'data: {"error":{"message":"The response stream was interrupted.","type":"server_error"}}\n\n',
      ].join('');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const res = await wrapped('https://example.invalid/chat', { headers: { authorization: 'Bearer sk-old' } });
  const text = await res.text();
  expect('SSE 重试仍走中断改写回调', interrupted, true);
  expect('SSE 错误帧已改写为 TRANSPORT 可识别文案', /stream ended before completion/i.test(text), true);
}
{
  // (c) 401 重试返回 503/10008 仍经过错误归一化
  let calls = 0;
  const wrapped = createRetryFriendlyFetch({
    onUnauthorized: async () => 'sk-new-key',
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(401, { error: { message: 'invalid key' } });
      return jsonResponse(503, { error: { message: 'routing changed', type: 'invalid_request_error', code: '10008' } });
    },
  });
  const res = await wrapped('https://example.invalid/chat', { body: '{"a":1}' });
  const parsed = await res.json();
  expect('重试后 503 状态保留', res.status, 503);
  expect('重试后 503/10008 归一化为 api_error', parsed.error.type, 'api_error');
}
{
  // (d) onUnauthorized 返回 undefined → 原样返回 401
  let calls = 0;
  const wrapped = createRetryFriendlyFetch({
    onUnauthorized: async () => undefined,
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(401, { error: { message: 'expired' } });
    },
  });
  const res = await wrapped('https://example.invalid/chat', {});
  expect('无替代 Key 原样返回 401', res.status, 401);
  expect('只发 1 次请求', calls, 1);
}
{
  // (e) 401 重试后仍返回 401 → 只调一次 onUnauthorized，不死循环
  let calls = 0;
  let unauthCalls = 0;
  const wrapped = createRetryFriendlyFetch({
    onUnauthorized: async () => {
      unauthCalls += 1;
      return 'sk-still-bad';
    },
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(401, { error: { message: 'revoked' } });
    },
  });
  const res = await wrapped('https://example.invalid/chat', {});
  expect('持续 401 最终返回 401', res.status, 401);
  expect('onUnauthorized 仅调用 1 次', unauthCalls, 1);
  expect('共请求 2 次不死循环', calls, 2);
}

console.log(failures === 0 ? '\n全部通过' : `\n失败 ${failures} 项`);
process.exitCode = failures === 0 ? 0 : 1;
