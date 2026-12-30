/**
 * dsh-scnet-connect（SCNet Connect）—— 把 SCNet 的
 * 免费模型接入 DeepSeek Harness。
 *
 * 设计
 * ----
 * SCNet 的模型网关是标准 OpenAI Chat Completions 兼容端点
 * （`https://api.scnet.cn/api/llm/v1`），因此本插件**不需要** loopback shim，
 * 也不做任何协议转换。插件做四件事：
 *
 *   1. 在设置页用手机号 + 短信验证码登录 SCNet（`$DSH_HOME/scnet-session.json`），
 *      换取并缓存「模型服务 API Key」；也支持在配置里用 `apiKey` 直接指定；
 *   2. 从可选的客户端模型目录里挑出**当前账号可用的全部免费模型**（不再写死 SCNet-Max）；
 *   3. 用 `@deepseek-ai/dsh-llm-pi-ai` 的 `PiAiAdapter` 注册一个 provider
 *      （默认 id `scnet`），每个免费模型一条模型描述符；
 *   4. 每次请求时重新解析凭据，登录会话续期/切换账号后无需重启 DSH。
 *
 * 2.3.0 起不再读取 SCNet 桌面客户端的凭据文件：客户端 4.5.0 已将桌面登录态
 * 改为加密存储，跟随它需要解密客户端内部数据，既脆弱也有合规风险；插件统一
 * 使用自己的手机号登录会话（参见 `lib/scnet-login.js`）。
 *
 * 设置界面
 * --------
 * 宿主（Host）在 `/plugins/dsh-scnet-connect/status` 暴露只读状态、在
 * `/plugins/dsh-scnet-connect/refresh` 暴露「刷新模型」；浏览器侧（`lib/client.js`）
 * 把这两条路由渲染成设置页里的一个 section（账号 / 凭据 / 模型列表 / 刷新按钮）。
 * 路由不含 key 明文，只返回掩码。
 */

import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai';
import { LlmError, resolveRetryPolicy } from '@deepseek-ai/dsh-llm';
import { createProvider } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import z from '@deepseek-ai/schemastery';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { maskKey } from './scnet-models.js';
import {
  FREE_CREDIT_EMPTY_CODE,
  createBenefitsManager,
  formatZeroCreditMessage,
  isQuotaFailure,
  normalizeKeepalive,
  validateKeepaliveInput,
} from './scnet-benefits.js';
import { createModelCatalog } from './scnet-catalog.js';
import { createRetryFriendlyFetch, withRetryFriendlyFetch, withSanitizedContext } from './scnet-fetch.js';
import { createSettingsRoute, readJsonBody, sendJson } from './scnet-http.js';
import { REQUEST_IMAGE_BUDGETS } from './scnet-image-budget.js';
import { createLoginManager } from './scnet-login.js';
import { describeRegistrationFailure } from './scnet-registration.js';
import { createUsageRecorder } from './scnet-usage.js';
import { resolveProfileName, usageFilePath } from './scnet-usage-path.js';
import { DEFAULT_BASE_URL, DEFAULT_MODEL_ID, buildModel, modelLabel } from './scnet-models.js';

/** 本插件注册的 provider 路由名（模型选择器里显示为此分组）。 */
export const PROVIDER_ID = 'scnet';
/** 模型选择器里的分组名。 */
export const PROVIDER_NAME = 'SCNet Connect';
/** 浏览器侧设置页使用的 HTTP 路由前缀。 */
export const ROUTE_PREFIX = '/plugins/dsh-scnet-connect';
/** 单条流允许的最大空闲时间。 */
const STREAM_IDLE_TIMEOUT_MS = 300_000;

export const name = 'dsh-scnet-connect';
/**
 * 只声明 `llm`。
 *
 * `attachments` / `fs` 不放进 inject：它们是**可选**服务，headless/TUI profile
 * 里可能没挂载，声明成必需会让整个插件在那些 profile 里加载失败。
 * 核心的 `llm-pi-ai` 也是同样做法（inject 只有 llm），图片相关服务在
 * `resolveAttachments` 里惰性 `ctx.get()`。
 */
export const inject = ['llm'];

/**
 * 插件配置。
 *
 * 默认值即可用：在设置页用手机号登录 SCNet 后自动注册免费模型。
 * 其余字段都只是逃生口（覆盖凭据 / 指定模型 / 调上下文预算）。
 */
export const Config = z.object({
  apiKey: z
    .string()
    .default('')
    .description('直接指定 model-service API Key（留空则使用设置页手机号登录的会话）'),
  baseUrl: z
    .string()
    .default(DEFAULT_BASE_URL)
    .description('SCNet OpenAI 兼容网关根地址'),
  modelIds: z
    .string()
    .default('')
    .description('要注册的模型 id，逗号分隔（留空 = 自动注册客户端目录里所有免费模型）'),
  modelId: z
    .string()
    .default('')
    .description('[已弃用] 等价于只有一个元素的 modelIds；留空表示自动发现'),
  modelName: z
    .string()
    .default('')
    .description('模型显示名（仅在只注册一个模型时生效；留空则用客户端目录里的名字）'),
  contextWindow: z
    .number()
    .default(0)
    .description('覆盖上下文窗口（0 = 跟随 SCNet 客户端目录 / 内置默认值；对全部模型生效）'),
  maxTokens: z
    .number()
    .default(0)
    .description('覆盖最大输出 token（0 = 跟随客户端目录 / 内置默认值；对全部模型生效）'),
  inputImages: z
    .boolean()
    .default(true)
    .description('是否向 DSH 声明这些模型接受图片输入'),
  reasoning: z
    .boolean()
    .default(true)
    .description('是否声明这些模型支持思考等级（SCNet 模型会返回 reasoning_content）'),
  verifyWithGateway: z
    .boolean()
    .default(true)
    .description('刷新模型时用网关 GET /models 校验可用性（关闭后只读本地客户端目录）'),
  retryOnTransientErrors: z
    .boolean()
    .default(true)
    .description(
      '把 SCNet「5xx 但响应体标成 invalid_request」的瞬时抖动改写成可重试的服务端错误，交给 DSH 退避重试（关闭后这类 503 会直接失败）',
    ),
  recordUsage: z
    .boolean()
    .default(true)
    .description('记录每个模型请求的 token 用量（输入/输出/缓存命中），累计值显示在设置页并保存在本机'),
  freeOnly: z
    .boolean()
    .default(true)
    .description(
      '只注册免费模型（priceLabel=free）。默认开启；关闭后会把客户端目录里的全部模型都注册出来，计费按平台规则走',
    ),
});

/**
 * 「没有凭据生命周期」的空认证面。
 *
 * `PiAiAdapterOptions.auth` 必填；不给的话 pi-ai 会自己探测环境变量，可能
 * 凭空造出一个凭据。本插件的凭据只来自登录会话 / 配置里的 apiKey，这里显式堵住。
 */
const INERT_AUTH = {
  credentials: {
    async read() {
      return undefined;
    },
    async list() {
      return [];
    },
    async modify() {
      throw new Error('dsh-scnet-connect: the scnet route has no pi-ai credential lifecycle');
    },
    async delete() {
      return undefined;
    },
  },
  authContext: {
    async env() {
      return undefined;
    },
    async fileExists() {
      return false;
    },
  },
};

/** `a,b, c` → `['a','b','c']`。 */
function parseModelIds(...values) {
  const ids = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const part of value.split(',')) {
      const id = part.trim();
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

/** 本插件的 `$DSH_HOME`（与 DSH 自身一致：环境变量优先，否则 ~/.dsh）。 */
function dshHome() {
  return process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh');
}

/**
 * 当前 profile 名（诊断/用量文件名用它区分实例）。
 *
 * 权威来源是 DSH 自己提供的 `profileContext` 服务：
 *   ctx.get('profileContext')?.name   // 启动时传入的 --profile 名
 * 拿不到（headless/无 profile 启动）时才退回环境变量。详见
 * `lib/scnet-usage-path.js` 顶部对 1.3.0「重启归零」的说明。
 */
function dshProfileName(profileContext) {
  return resolveProfileName(profileContext, process.env);
}

/**
 * @param {any} ctx cordis context
 * @param {any} config 由 Config schema 校验后的配置
 */
export async function apply(ctx, config) {
  const options = {
    apiKey: typeof config?.apiKey === 'string' ? config.apiKey : '',
    baseUrl: (typeof config?.baseUrl === 'string' && config.baseUrl.trim()) || DEFAULT_BASE_URL,
    modelIds: parseModelIds(config?.modelIds, config?.modelId),
    modelName: typeof config?.modelName === 'string' ? config.modelName : '',
    contextWindow: typeof config?.contextWindow === 'number' ? config.contextWindow : 0,
    maxTokens: typeof config?.maxTokens === 'number' ? config.maxTokens : 0,
    inputImages: config?.inputImages !== false,
    reasoning: config?.reasoning !== false,
    verifyWithGateway: config?.verifyWithGateway !== false,
    retryOnTransientErrors: config?.retryOnTransientErrors !== false,
    recordUsage: config?.recordUsage !== false,
    freeOnly: config?.freeOnly !== false,
  };

  /**
   * 设置页可写的偏好（**持久化**）。
   *
   * 目前只有「只显示免费模型」。这个开关是运行时切换的，但用户按过一次之后
   * 期望它一直生效；只放内存的话重启 DSH 就悄悄回到配置默认值，
   * 用户看到的现象是「我关掉的开关自己回来了」。
   *
   * 优先级：设置页写入的偏好 > 配置文件里的 `freeOnly` > 内置默认（true）。
   * 想回到配置文件的值，删掉 `$DSH_HOME/scnet-connect-preferences.json` 即可。
   */
  const preferencesFile = () => path.join(dshHome(), 'scnet-connect-preferences.json');
  function readPreferences() {
    try {
      const raw = JSON.parse(fs.readFileSync(preferencesFile(), 'utf8'));
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }
  function writePreferences(patch) {
    try {
      const file = preferencesFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const next = { ...readPreferences(), ...patch, updatedAt: new Date().toISOString() };
      fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    } catch {
      // 写不了不影响本次运行；只是重启后会丢这次切换。
    }
  }
  const storedPreferences = readPreferences();
  /** 生效的「只注册免费模型」：设置页写过的值优先于配置文件。 */
  const initialFreeOnly =
    typeof storedPreferences.freeOnly === 'boolean' ? storedPreferences.freeOnly : options.freeOnly;
  /** 生效的「每日自动领取免费额度」：设置页开关持久化在偏好文件里，默认关闭。 */
  const initialAutoClaimBenefits = storedPreferences.autoClaimBenefits === true;
  /** 生效的多账号路由策略：可在设置页随时切换，并持久化到偏好文件。 */
  const initialAccountRoutingMode = ['preferred-first', 'earliest-expiry-first'].includes(
    storedPreferences.accountRoutingMode,
  )
    ? storedPreferences.accountRoutingMode
    : 'preferred-first';
  /** 生效的会话保活参数：基准小时数（默认 12）与波动分钟数（默认 240，即 ±4h）。 */
  const initialKeepalive = normalizeKeepalive(storedPreferences.keepalive);

  /**
   * 「用户主动停用」开关（**持久化**）。
   *
   * 设置页点「退出登录」后置为 true：此后不再供 key（包括配置里的 apiKey），
   * 避免用户看到「退出登录了、模型还能用」。
   *
   * 必须落盘：只在内存里的话，重启 DSH / 换个进程就又活了，
   * 「退出登录」变成一次性的假动作。
   */
  const suspendedFile = () => path.join(dshHome(), 'scnet-connect-suspended.json');
  function readSuspended() {
    try {
      const raw = JSON.parse(fs.readFileSync(suspendedFile(), 'utf8'));
      return raw?.suspended === true;
    } catch {
      return false;
    }
  }
  function writeSuspended(next) {
    try {
      const file = suspendedFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(
        file,
        `${JSON.stringify({ suspended: Boolean(next), updatedAt: new Date().toISOString() }, null, 2)}\n`,
        'utf8',
      );
    } catch {
      // 写不了也不影响本次运行；只是重启后会丢状态。
    }
  }
  let suspended = readSuspended();

  const logger = {
    info: (message) => ctx.logger?.info?.(`scnet-connect: ${message}`),
    warn: (message) => ctx.logger?.warn?.(`scnet-connect: ${message}`),
    error: (message) => ctx.logger?.error?.(`scnet-connect: ${message}`),
  };

  /**
   * 当前 profile 上下文（DSH 在启动时 provide 的服务）。
   *
   * 惰性读取：headless/TUI 或没有 profile 的启动里它是 undefined，
   * 此时 `dshProfileName` 会退回环境变量。
   */
  const profileContext = () => {
    try {
      return ctx.get?.('profileContext');
    } catch {
      return undefined;
    }
  };
  /** 当前 profile 名（已规范化，可能是空串）。 */
  const currentProfile = () => dshProfileName(profileContext());

  /**
   * 诊断快照：写到 `$DSH_HOME/scnet-connect-status[.<profile>].json`。
   *
   * 目的：DSH 的 host 日志不落盘，用户（和插件作者）需要一种确认「插件是否真的
   * 被装配、provider 是否注册、凭据是否找到、注册了哪些模型」的方式。
   * 该文件不含 key 明文；卸载时会被标记为未注册，避免留下过期的 `registered: true`。
   *
   * 文件名带 profile：同一 `DSH_HOME` 下同时跑 desktop 与 tui 时，
   * 两个实例不会互相覆盖对方刚写的快照。
   */
  function statusFilePath() {
    const profile = currentProfile();
    const suffix = profile ? `.${profile}` : '';
    return path.join(dshHome(), `scnet-connect-status${suffix}.json`);
  }
  function writeStatus(fields) {
    try {
      const file = statusFilePath();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(
        file,
        `${JSON.stringify(
          {
            plugin: 'dsh-scnet-connect',
            pid: process.pid,
            profile: currentProfile() || undefined,
            updatedAt: new Date().toISOString(),
            ...fields,
          },
          null,
          2,
        )}\n`,
        'utf8',
      );
    } catch {
      // 诊断文件写失败不影响插件工作。
    }
  }
  /**
   * 卸载/退出时把「自己写的那份」快照标记为未注册。
   *
   * 不能直接删文件：headless 一次性运行在进程退出时也会走 dispose，删掉就没法事后
   * 排障；也不能无条件覆盖：同一 DSH_HOME 下另一个 profile 的实例可能刚写过新快照。
   * 因此只在文件里的 pid 是本进程时才改写，卸载后留下的是一份诚实的
   * `registered: false`，不会像以前那样永远显示「插件已注册」。
   */
  function markStatusDisposed() {
    try {
      const file = statusFilePath();
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw?.pid !== process.pid) return;
      fs.writeFileSync(
        file,
        `${JSON.stringify({ ...raw, registered: false, disposedAt: new Date().toISOString() }, null, 2)}\n`,
        'utf8',
      );
    } catch {
      // 文件不存在/不可读：没有需要标记的快照。
    }
  }

  const usage = createUsageRecorder({
    file: usageFilePath(dshHome(), currentProfile(), logger),
    enabled: options.recordUsage,
    logger,
  });

  /**
   * 从 harness 的 `usage` chunk 记录一次调用。
   *
   * 为什么监听 `llm/stream` 而不是在 provider 的 API 层记录：
   * harness 的 `TokenUsage.inputTokens` 是**未命中缓存**的部分，缓存命中单独在
   * `cacheReadTokens` 里。provider 层的 pi-ai usage 口径与 harness 不同，直接
   * 累加会把「输入总量」算少一个数量级（实测 23,723 vs 1,769,161）。
   * `llm/stream` 给出的是 harness 最终采用的数字，与 DSH 自己的轮次统计一致。
   * 只统计 `provider === scnet` 的调用，其他 provider 不归本插件管。
   *
   * 一次调用可能吐出多个 `usage` chunk（中间进度 + 终态累计值）：取最后一个，
   * 每次调用只记一次。
   *
   * 用 `try/finally` 而不是「循环正常结束才记」：流中途报错、被中断（上游掐断、
   * 用户点停止）时同样会产生 token 消耗，以前这些调用完全不计，统计会偏低。
   * 只要循环里见过带 token 的 usage，finally 里就记一次。
   */
  if (options.recordUsage) {
    ctx.on?.('llm/stream', (streamOptions, next) => {
      const iterable = next();
      if (!streamOptions || streamOptions.provider !== PROVIDER_ID) return iterable;
      return (async function* recordUsage() {
        let last;
        try {
          for await (const chunk of iterable) {
            if (chunk && chunk.type === 'usage' && chunk.usage) last = chunk.usage;
            yield chunk;
          }
        } finally {
          if (last) {
            try {
              usage.record({ model: streamOptions.model, usage: last });
            } catch {
              // 统计失败不影响对话。
            }
          }
        }
      })();
    });
  }

  /** 免客户端登录：多账号会话文件 + 平台 API Key（按账号缓存 6 天）。 */
  const login = createLoginManager({ logger, env: process.env });

  /** 按请求隔离的当前路由账号上下文（并发对话互不串号）。 */
  const activeAccountContext = new AsyncLocalStorage();

  /** 活动福利（每日免费领 3000 万 Tokens）、免费额度与多账号选号管理器。 */
  const benefits = createBenefitsManager({
    getAccounts: () => (suspended ? [] : login.getAccountCredentials()),
    autoClaim: initialAutoClaimBenefits,
    accountRoutingMode: initialAccountRoutingMode,
    keepalive: initialKeepalive,
    logger,
  });

  /**
   * 统一凭据解析：返回 `{ key, source, accountId?, error? }`，**从不抛异常**。
   *
   * 来源优先级：路由上下文指定的账号（`activeAccountContext` 多账号选号）>
   * 插件配置的 `apiKey`（手工逃生口）> 设置页手机号登录首选会话。
   * 若当前请求已由多账号路由器指定了 `accountId`（例如首选账号免费余量耗尽、
   * 自动切到最快到期备用账号），必须使用该账号的 Key，不能被静态 `apiKey` 截胡。
   */
  async function resolveCredential(accountIdOverride) {
    if (suspended) {
      return {
        key: '',
        source: 'unavailable',
        error: '已退出登录（本插件已停用）。在设置页重新登录，或点「恢复使用」后再试。',
      };
    }

    const targetAccountId = accountIdOverride || activeAccountContext.getStore()?.accountId;
    if (!targetAccountId) {
      const overrideKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : '';
      if (overrideKey) return { key: overrideKey, source: 'config' };
    }
    const key = await login.ensureKey(undefined, targetAccountId);
    if (key) return { key, source: 'login', accountId: targetAccountId || login.preferredAccountId() };
    const snapshot = login.snapshot();
    return {
      key: '',
      source: 'unavailable',
      error: snapshot.error || '还没有完成登录：请在设置页用手机号登录 SCNet。',
      login: snapshot,
    };
  }

  /**
   * 模型目录用的 key：配置 apiKey 优先，其次登录会话（必要时现换，可能打一次平台）。
   *
   * 网关校验只是「锦上添花」，拿不到 key 时目录退回本地/内置，不影响使用。
   * 这里允许 `await`：登录缓存的 key 过期时，`/refresh`（用户主动动作）应当
   * 换一个新 key 再校验，否则会拿过期 key 去请求网关、误报「校验失败」。
   */
  const catalogApiKey = async () => {
    if (suspended) return '';
    const overrideKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : '';
    if (overrideKey) return overrideKey;
    if (login.hasSession()) {
      try {
        const key = await login.ensureKey();
        if (key) return key;
      } catch {
        // 换 key 失败：退回缓存值（可能已过期），让网关校验如实失败。
      }
    }
    return login.currentKey() || '';
  };

  const gatewayCachePath = path.join(dshHome(), 'scnet-connect-gateway-models.json');

  const catalog = createModelCatalog({
    baseUrl: options.baseUrl,
    modelIds: options.modelIds,
    resolveApiKey: catalogApiKey,
    verifyWithGateway: options.verifyWithGateway,
    freeOnly: initialFreeOnly,
    gatewayCachePath,
  });

  const buildModels = () => {
    const entries = catalog.models();
    return entries.map((meta) =>
      buildModel({
        modelId: meta.id,
        // 只有一个模型时才允许用 modelName 覆盖（多个模型共用一个显示名没有意义）。
        modelName:
          entries.length === 1 && options.modelName
            ? options.modelName
            : modelLabel(meta, meta.id),
        baseUrl: options.baseUrl,
        meta,
        // provider 名从常量来，避免描述符里再写一份字面量。
        provider: PROVIDER_ID,
        contextWindow: options.contextWindow,
        maxTokens: options.maxTokens,
        inputImages: options.inputImages,
        reasoning: options.reasoning,
      }),
    );
  };

  /**
   * 上游「瞬时抖动」的归一化 fetch（见 `lib/scnet-fetch.js`）。
   *
   * 两类都归到 DSH 认得的可重试 code，交给它既有的退避重试吸收：
   *
   *  1. 5xx 却自称 `invalid_request_error`（code 10008/10009）——
   *     会被判成 `INVALID_REQUEST`（不可重试），改写成 `api_error` 落到 `SERVER`；
   *  2. SSE 流中途 `{"error":{"message":"The response stream was interrupted…"}}`
   *     ——原文一条分类正则都不命中，落到兜底 `PI_AI_ERROR`（不可重试），
   *     追加一句 `stream ended before …` 落到 `TRANSPORT`。
   */
  const retryFriendlyFetch = createRetryFriendlyFetch({
    onNormalize: ({ status, code, message, invalidParamRetry }) => {
      logger.warn(
        invalidParamRetry
          ? `上游以 400/${code} 拒绝了一次请求（疑似抖动），已按可重试的服务端错误处理，交给 DSH 重试一次：${message ?? ''}`.trim()
          : `上游返回 ${status}（code=${code ?? '-'}），已按可重试的服务端错误处理：${message ?? ''}`.trim(),
      );
    },
    onInterrupt: ({ message }) => {
      logger.warn(`上游在流中途中断响应，已按可重试的传输错误处理：${message}`);
    },
    // A：网关 401 → 清缓存 Key（保留 Cookie）→ 走完整链路重取 → 重发本请求一次。
    // 拿不到新 Key（会话也失效）时原样返回 401，如实报错要求重登。
    onUnauthorized: async ({ signal } = {}) => {
      if (suspended) return undefined;
      const routedAccountId = activeAccountContext.getStore()?.accountId;
      if (!routedAccountId && typeof options.apiKey === 'string' && options.apiKey.trim()) {
        return undefined;
      }
      const accountId = routedAccountId || login.preferredAccountId();
      if (!accountId) return undefined;
      await login.invalidateKey(signal, accountId);
      const refreshedKey = (await login.ensureKey(signal, accountId)) || undefined;
      if (!disposed) writeStatus(await buildStatus());
      return refreshedKey;
    },
  });

  const buildProfile = () => {
    const models = buildModels();
    const baseApi = openAICompletionsApi();
    // 净化层与「重试」是两件事：关闭 retryOnTransientErrors 只是不要错误改写，
    // 不能连 context 净化一起关掉——否则 pi-ai 的 undefined.length 崩溃会复现。
    const api = options.retryOnTransientErrors
      ? withRetryFriendlyFetch(baseApi, retryFriendlyFetch)
      : withSanitizedContext(baseApi);
    const provider = {
      ...createProvider({
        id: PROVIDER_ID,
        name: PROVIDER_NAME,
        auth: {
          apiKey: {
            name: 'SCNet model-service API key（设置页手机号登录或插件配置 apiKey）',
            /**
             * 这里**必须**返回一个对象，不能返回 `undefined`。
             *
             * DSH 的 `resolveProviderAuth` 把本方法的返回值当作最终结果
             * （`readCredential` 之后直接 `return resolveApiKey(...)`），
             * 返回 `undefined` 会让 `applyAuth` 抛
             * `Provider is not configured: scnet` —— 那句话会被误读成
             * 「插件没配好」，掩盖真正的原因（没凭据）。
             *
             * 因此拿不到 key 时返回不带 `apiKey` 的 auth，让错误落在协议层：
             * pi-ai 的 openai-completions 会报缺少 Authorization，
             * 我们的启动日志/设置页同时给出「去登录」的指引。
             */
            async resolve() {
              const resolved = await resolveCredential();
              if (!resolved.key && resolved.error) {
                // 带上真实原因（例如「平台会话已过期，请重新登录」），
                // 否则用户只会看到一句无从下手的「No API key」。
                logger.warn(`本轮请求没有可用凭据：${resolved.error}`);
              }
              return {
                auth: resolved.key ? { apiKey: resolved.key } : {},
                source: resolved.source === 'login' ? 'scnet-login' : 'scnet-config',
              };
            },
          },
        },
        models,
        api,
      }),
      // 模型目录可能随客户端目录更新，每次读取都重建。
      getModels: () => buildModels(),
    };

    return new Map([
      [
        PROVIDER_ID,
        {
          provider: PROVIDER_ID,
          displayName: PROVIDER_NAME,
          streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
          retryPolicy: resolveRetryPolicy(undefined, 'dsh-scnet-connect retryPolicy'),
          configuredMaxTokens: new Map(),
          modelErrors: new Map(),
          ...REQUEST_IMAGE_BUDGETS,
          piProvider: provider,
        },
      ],
    ]);
  };

  let profiles = buildProfile();
  let disposed = false;

  /**
   * 重新读取模型目录并替换 provider 的模型表，同时通知 DSH 刷新已注册模型。
   *
   * 只改本地闭包 `profiles` 不够：DSH 模型选择器（`ModelDirectoryResolver`）
   * 会缓存 `session.modelCatalog()`，只有 Host 侧通过 `registration.replace`
   * 广播 `llm/adapters-updated` 时，前端和各服务才会立刻同步最新的模型列表。
   */
  const rebuild = () => {
    profiles = buildProfile();
    if (!disposed && adapterRegistered && typeof registration?.replace === 'function') {
      try {
        registration.replace([PROVIDER_ID]);
      } catch (error) {
        logger.warn(
          `通知 DSH 刷新模型列表失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return profiles;
  };

  const adapter = new PiAiAdapter({
    profiles: () => profiles,
    auth: INERT_AUTH,
    resolveApiKey: async () => (await resolveCredential()).key || undefined,
    // ---- 图片输入 ----------------------------------------------------------
    //
    // 不给这两个钩子，`PiAiAdapter` 会在请求里含图片时直接抛
    //   「pi-ai image input requires the durable attachment service」
    // —— 用户看到的就是这句话，图片根本发不出去。
    //
    // 契约（见 @deepseek-ai/dsh-llm 的 resolveImageAttachmentAccess）：
    //   resolveAttachments()      → 附件服务本身（提供 imageHostPath 等）
    //   resolveImageAccess(a,ref) → { readonlyPath } | undefined
    // 两个都用 `ctx.get()` 惰性取：headless/TUI 下没有这些服务时返回
    // undefined，adapter 会退回「无持久化附件」的明确报错，而不是崩掉。
    resolveAttachments: () => ctx.get?.('attachments'),
    resolveImageAccess: (attachments, ref) => {
      // 这里不 import 核心的 resolveImageAttachmentAccess：那是运行时内部函数，
      // 不是稳定公开 API。按同样的语义就地实现，少一个跨包耦合点。
      const hostPath = attachments?.imageHostPath?.(ref);
      if (hostPath === undefined) return undefined;
      const readonlyPath = ctx.get?.('fs')?.processPathFromHostPath?.(hostPath);
      return readonlyPath === undefined ? undefined : { readonlyPath };
    },
  });

  /**
   * SCNet-Max 多账号免费余量路由与保护：
   *   1. 调用 SCNet-Max 前，通过 `benefits.resolveRouteForScnetMax` 选号（策略可在设置页切换）：
   *      - 「首选优先」：首选账号可用且 SCNet-Max 免费余量 > 0 → 直接用首选账号；首选余量 <= 0 →
   *        自动从其余有余量账号中选出「生效 SCNet-Max 额度包最快到期」的账号；
   *      - 「最快到期优先」：忽略首选账号，每次都从所有有余量账号中选出最快到期者；
   *      - 所有账号余量均 <= 0 → 直接抛出专属码 `SCNET_FREE_CREDIT_EMPTY` 中文领取提示
   *        （不触发 DSH 重试，不被 DSH 前端对 `QUOTA` 码的固定文案覆盖，也不误扣余额);
   *   2. 用 `AsyncLocalStorage` 将选中账号绑定到本次异步流（并发对话不串号）；
   *   3. 若源端对当前账号返回配额/余额不足且尚未吐出内容，立即标记该账号耗尽并自动切到下一个
   *      最快到期账号重试；若已无备用账号则抛出中文领取提示。
   *   4. 非 SCNet-Max 付费模型不自动切号，严格按首选账号执行。
   */
  const guardScnetMaxStream = (rawStream, modelId) => {
    if (typeof modelId !== 'string' || modelId.toLowerCase() !== DEFAULT_MODEL_ID.toLowerCase()) {
      return rawStream;
    }
    const buildFreeCreditError = (hint) =>
      LlmError.fromFailure({
        code: FREE_CREDIT_EMPTY_CODE,
        message: hint,
      });

    return async function* guardedStream(streamOptions) {
      const triedIds = new Set();
      const maxAttempts = Math.max(1, login.listAccounts().length);

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const route = await benefits.resolveRouteForScnetMax({
          maxAgeMs: 60_000,
          zeroRecheckMs: 5_000,
          excludeIds: triedIds,
          signal: streamOptions?.signal,
        });

        if (route.snapshot.available && route.reason === 'all-exhausted') {
          const hint = formatZeroCreditMessage(route.snapshot);
          logger.warn(`已拦截 ${modelId} 请求（所有已登录账号 SCNet-Max 免费余量均为 0）：${hint}`);
          throw buildFreeCreditError(hint);
        }

        const selectedId = route.selectedAccountId || undefined;
        if (selectedId) {
          triedIds.add(selectedId);
          if (route.failover) {
            logger.info(
              route.mode === 'earliest-expiry-first'
                ? `账号路由策略为「最快到期优先」，本次使用最快到期账号 ${route.selectedLabel || selectedId}`
                : `首选账号 SCNet-Max 免费余量不足，已自动切换至最快到期账号 ${route.selectedLabel || selectedId}`,
              `（余 ${route.scnetMaxBalance ?? '-'} Tokens${route.earliestExpireTime ? `，到期 ${route.earliestExpireTime}` : ''}）`,
            );
          }
        }

        const store = selectedId ? { accountId: selectedId } : {};
        const iterable = activeAccountContext.run(store, () => rawStream(streamOptions));
        const iterator = iterable[Symbol.asyncIterator]();
        let emittedContent = false;
        let shouldFailover = false;

        try {
          while (true) {
            const step = await activeAccountContext.run(store, () => iterator.next());
            if (step.done) break;
            const chunk = step.value;
            if (chunk?.type === 'finish' && chunk.reason?.kind === 'error' && isQuotaFailure(chunk.reason.failure)) {
              if (selectedId) {
                benefits.markAccountExhausted(selectedId);
                void benefits.refresh({ autoClaimIfEnabled: false, accountId: selectedId }).catch(() => {});
              }
              const remainingCandidates = login
                .listAccounts()
                .filter((a) => !triedIds.has(a.id) && a.phase !== 'expired');
              if (!emittedContent && remainingCandidates.length > 0) {
                logger.warn(
                  `账号 ${route.selectedLabel || selectedId} 上游返回配额/余额不足，尝试自动切换到下一个最快到期账号…`,
                );
                shouldFailover = true;
                break;
              }
              const hint = formatZeroCreditMessage(benefits.snapshot());
              logger.warn(`上游返回配额/余额错误，已转换为领取提示：${chunk.reason.failure?.message ?? ''}`);
              throw buildFreeCreditError(hint);
            }
            if (
              chunk?.type === 'text-delta' ||
              chunk?.type === 'reasoning-delta' ||
              chunk?.type === 'tool-call-delta' ||
              chunk?.type === 'block-start'
            ) {
              emittedContent = true;
            }
            yield chunk;
          }
        } catch (error) {
          if (error instanceof LlmError && error.code === FREE_CREDIT_EMPTY_CODE) {
            throw error;
          }
          if (isQuotaFailure(error)) {
            if (selectedId) {
              benefits.markAccountExhausted(selectedId);
              void benefits.refresh({ autoClaimIfEnabled: false, accountId: selectedId }).catch(() => {});
            }
            const remainingCandidates = login
              .listAccounts()
              .filter((a) => !triedIds.has(a.id) && a.phase !== 'expired');
            if (!emittedContent && remainingCandidates.length > 0) {
              logger.warn(
                `账号 ${route.selectedLabel || selectedId} 触发配额/余额异常，尝试自动切换到下一个最快到期账号…`,
              );
              shouldFailover = true;
            } else {
              const hint = formatZeroCreditMessage(benefits.snapshot());
              logger.warn(
                `模型调用触发配额/余额异常，已转换为领取提示：${error instanceof Error ? error.message : String(error)}`,
              );
              throw buildFreeCreditError(hint);
            }
          } else {
            throw error;
          }
        } finally {
          if (shouldFailover && typeof iterator.return === 'function') {
            await iterator.return().catch(() => {});
          }
        }

        if (!shouldFailover) return;
      }

      const hint = formatZeroCreditMessage(benefits.snapshot());
      throw buildFreeCreditError(hint);
    };
  };

  if (typeof adapter.prepareCall === 'function') {
    const basePrepareCall = adapter.prepareCall.bind(adapter);
    adapter.prepareCall = async (provider, model, signal) => {
      const prepared = await basePrepareCall(provider, model, signal);
      if (!prepared || typeof prepared.stream !== 'function') return prepared;
      return {
        ...prepared,
        stream: guardScnetMaxStream(prepared.stream.bind(prepared), model),
      };
    };
  }
  if (typeof adapter.stream === 'function') {
    const baseStream = adapter.stream.bind(adapter);
    adapter.stream = (streamOptions) => guardScnetMaxStream(baseStream, streamOptions?.model)(streamOptions);
  }

  // ---- 启动自检：把凭据与模型状态写进日志，但不泄露 key --------------------
  // 启动时只读本地（配置 apiKey / 已缓存的登录 key），不打网络；
  // 首次换 key 推迟到「第一次请求」或设置页点登录时。
  const credentialInfo = describeCredentialState();
  if (credentialInfo.source === 'unavailable') {
    if (login.hasSession()) {
      logger.info('已有登录会话，但还没有缓存模型 Key；需要时会在请求中换 Key。');
    } else {
      logger.info('尚未登录 SCNet：请在设置页「SCNet Connect」用手机号登录（或在配置里指定 apiKey）。');
    }
  } else {
    logger.info(
      `已发现模型服务凭据（${credentialInfo.source === 'config' ? '来自插件配置' : '来自设置页登录'}，key=${credentialInfo.maskedKey}）`,
    );
  }

  /**
   * 当前生效凭据的**本地快照**。
   *
   * 这里刻意不调用 `login.ensureKey()`：状态读取/插件启动不应该打平台接口。
   * 免客户端登录的 Key 缺失或过期时，只如实报告「需要检查登录」，真正的
   * 换 Key 发生在模型请求、`/login/submit`、`/validate` 或 `/refresh` 里。
   *
   * 之前 `buildStatus()` 会 await `describeCredential()` → `ensureKey()`：
   * 登录 Key 过期时，插件 apply 和每次打开设置页都要等 2–3 个平台请求，
   * 每个 20s 超时，最坏能把启动拖住几十秒。状态必须是本地的。
   */
  function describeCredentialState() {
    if (suspended) {
      return {
        source: 'unavailable',
        error: '已退出登录（本插件已停用）。在设置页重新登录，或点「恢复使用」后再试。',
      };
    }

    const overrideKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : '';
    if (overrideKey) return { source: 'config', maskedKey: maskKey(overrideKey) };

    const loginState = login.snapshot();
    const loginKey = login.currentKey();
    if (loginKey) return { source: 'login', maskedKey: maskKey(loginKey) };
    if (login.hasSession()) {
      return {
        source: 'unavailable',
        error:
          loginState.error ||
          '免客户端登录会话存在，但还没有换取模型 Key；请在设置页点「检查登录」或重新登录一次。',
      };
    }
    return {
      source: 'unavailable',
      error: loginState.error || '还没有完成登录：请在设置页用手机号登录 SCNet。',
    };
  }

  /** 一处生成完整状态，启动写盘与 HTTP 路由共用。 */
  let registration;
  /**
   * 注册是否成功。
   *
   * 不用 `Boolean(registration)` 代替：`registerAdapter` 的返回值形态是宿主内部
   * 约定（当前是 disposer，可能是 undefined），把「返回 undefined」判成注册失败
   * 会让设置页白白显示红框。
   */
  let adapterRegistered = false;
  /** 注册失败原因（undefined = 注册成功）。设置页与诊断快照都读它。 */
  let registrationError;
  /** 名字冲突时的结构化修复建议（见 lib/scnet-registration.js）。 */
  let registrationConflict;
  async function buildStatus(registered = adapterRegistered) {
    const snapshot = catalog.snapshot();
    const credential = registered ? describeCredentialState() : credentialInfo;
    const models = buildModels();
    const loginState = login.snapshot();
    const account = loginState.account ? { ...loginState.account, source: 'login' } : null;
    return {
      plugin: 'dsh-scnet-connect',
      updatedAt: new Date().toISOString(),
      registered,
      // 注册失败时把原因带出来：只显示「插件未注册」用户无从下手，
      // 旧版更糟——注册失败会提前 return，连设置页路由都没挂上（issue #1 的 HTTP 404）。
      error: registrationError ?? undefined,
      conflict: registrationConflict ?? undefined,
      profile: currentProfile() || undefined,
      provider: PROVIDER_ID,
      providerName: PROVIDER_NAME,
      baseUrl: options.baseUrl,
      suspended,
      account,
      login: {
        phase: loginState.phase,
        source: loginState.source,
        account: loginState.account,
        preferredAccountId: loginState.preferredAccountId,
        accounts: loginState.accounts,
        maskedKey: loginState.maskedKey,
        keyedAt: loginState.keyedAt,
        expiresAt: loginState.expiresAt,
        lastValidatedAt: loginState.lastValidatedAt,
        pending: loginState.pending,
        error: loginState.error,
        // 平台原始失败信息（码 + 原文）。界面只用中文提示，这里是排查依据：
        // 「短信登录却回 Username or password is incorrect」这类问题，
        // 没有原始码就只能靠猜。
        lastFailure: loginState.lastFailure,
        loginPageUrl: loginState.loginPageUrl,
        sessionFile: login.sessionFilePath(),
      },
      catalog: {
        source: snapshot.source,
        path: snapshot.path,
        modifiedAt: snapshot.modifiedAt ? new Date(snapshot.modifiedAt).toISOString() : undefined,
        explicitModels: catalog.explicitIds,
        freeOnly: catalog.freeOnly,
        gateway: snapshot.gateway,
        error: snapshot.error,
      },
      models: models.map((model) => {
        // `buildModel()` 是给 provider 用的描述符，不带价格/工具能力字段；
        // 它们来自 catalog 元数据，必须在这里补，否则设置页会把
        // 免费的 SCNet-Max 标成「计费」、把不支持工具的模型标成可用。
        const meta = snapshot.models.find(
          (entry) => entry.id.toLowerCase() === model.id.toLowerCase(),
        );
        return {
          id: model.id,
          name: model.name,
          contextWindow: model.contextWindow,
          maxTokens: model.maxTokens,
          input: model.input,
          reasoning: model.reasoning,
          priceLabel: meta?.priceLabel,
          toolCalling: meta?.toolCalling,
        };
      }),
      usage: usage.snapshot(),
      benefits: benefits.snapshot(),
      credential,
    };
  }

  /**
   * `/status` 的后台账号校验：合并并发请求、绝不阻塞响应。
   * 平台单次请求超时 20s，若同步 await 会让徽标 10s 超时后一直保留旧账号。
   */
  let statusValidationInflight;
  function validateAccountsInBackground() {
    if (statusValidationInflight || !login.hasSession()) return;
    statusValidationInflight = login
      .validate(undefined)
      .then(async () => {
        if (!disposed) writeStatus(await buildStatus());
      })
      .catch((error) => {
        logger.warn(`后台检查登录状态失败：${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        statusValidationInflight = undefined;
      });
  }

  // ---- 注册 provider -----------------------------------------------------
  try {
    registration = ctx.llm.registerAdapter([PROVIDER_ID], adapter);
    adapterRegistered = true;
    registrationError = undefined;
    registrationConflict = undefined;
    const status = await buildStatus();
    logger.info(
      `已注册 provider "${PROVIDER_ID}"（${PROVIDER_NAME}），模型：${status.models
        .map((m) => `${m.id}（ctx ${m.contextWindow} / max ${m.maxTokens}）`)
        .join('、')}`,
    );
    writeStatus(status);
    // 已关闭「只显示免费模型」时，启动后后台拉取一次实时网关模型列表并同步注册进 DSH，
    // 避免免客户端用户在无缓存或平台新上模型时停留在旧列表。
    if (!catalog.freeOnly && catalog.explicitIds.length === 0 && !suspended && options.verifyWithGateway) {
      void (async () => {
        try {
          await catalog.refresh();
          if (!disposed) {
            rebuild();
            const refreshed = await buildStatus();
            writeStatus(refreshed);
            logger.info(`启动后台同步实时模型完成（${refreshed.models.length} 个模型）`);
          }
        } catch (refreshError) {
          logger.warn(
            `启动后台同步实时模型失败：${refreshError instanceof Error ? refreshError.message : String(refreshError)}`,
          );
        }
      })();
    }
    // 有免客户端登录会话时，启动后后台检查全部账号的活动福利与免费额度（开启自动领取则自动领）。
    if (!suspended && login.hasSession()) {
      void (async () => {
        try {
          await benefits.refresh({ autoClaimIfEnabled: true });
          if (!disposed) {
            writeStatus(await buildStatus());
          }
        } catch (benefitsError) {
          logger.warn(
            `启动后台检查活动福利失败：${benefitsError instanceof Error ? benefitsError.message : String(benefitsError)}`,
          );
        }
      })();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    adapterRegistered = false;
    registrationError = message;
    registrationConflict = describeRegistrationFailure(message, PROVIDER_ID);
    logger.error(`注册 provider 失败：${message}`);
    if (registrationConflict) {
      // 最常见的启动失败：另一个 provider 先占用了同一个路由名。
      // 这里**不能 return**——否则设置页路由也不会注册，用户只看到 HTTP 404，
      // 真正的原因（名字冲突）被完全藏起来。继续把设置页挂上，把诊断显示出来。
      logger.error(registrationConflict.hint);
      for (const step of registrationConflict.steps) logger.error(`  · ${step}`);
    } else {
      logger.error('设置页仍可打开以查看诊断；修复后重载插件即可重新注册。');
    }
    // buildStatus 若在异常路径上再抛，不能让它掩盖注册失败、更不能中断启动：
    // 退回到最小快照，设置页路由照挂。
    try {
      writeStatus(await buildStatus());
    } catch (statusError) {
      logger.warn(
        `写入诊断快照失败：${statusError instanceof Error ? statusError.message : String(statusError)}`,
      );
      writeStatus({
        registered: false,
        provider: PROVIDER_ID,
        baseUrl: options.baseUrl,
        error: message,
      });
    }
  }

  // ---- 设置页数据面：只读状态 + 刷新模型 ----------------------------------
  // `webServer` 只有 GUI/Web profile 才有，headless/TUI 下 ctx.inject 不会触发。
  // ---- 设置页数据面 ------------------------------------------------------
  // 路由一律返回 JSON；密文（key、Cookie）永远不出现在响应里。
  //
  //   GET  /status              只读快照（含免客户端登录状态）
  //   POST /refresh             刷新模型目录
  //   POST /login/captcha       取一张图形验证码（data URL）
  //   POST /login/sms           发送手机验证码
  //   POST /login/submit        提交短信验证码完成登录
  //   POST /logout              退出免客户端登录
  //   POST /validate            探一次平台会话是否还有效
  ctx.inject?.(['webServer', 'connection'], (child) => {
    if (typeof child.connection.admit !== 'function'
      && typeof child.connection.requestRejection !== 'function') {
      logger.warn('DSH connection 未提供准入校验能力，设置页管理路由将返回 503');
    }
    child.effect(() => {
      const disposers = [];

      /** 注册一条 POST-only JSON 路由，统一错误处理。 */
      function route(path, handler, { methods = ['POST'] } = {}) {
        return child.webServer.register(createSettingsRoute(child.connection, `${ROUTE_PREFIX}${path}`, handler, {
          methods,
          onError: (message) => logger.warn(`${path} 处理失败：${message}`),
        }));
      }

      /** 登录动作结束后统一回一套「状态 + 动作结果」。 */
      const loginResponse = (action) => async (res) => {
        const status = await buildStatus();
        writeStatus(status);
        // 新账号登录后排一次保活（把新账号纳入独立随机计时）。
        scheduleKeepalive();
        // 登录状态变了，模型目录的网关校验也可能要重来。
        sendJson(res, 200, { ...action, status });
      };

      try {
        disposers.push(
          route(
            '/status',
            async (req, res) => {
              // 立即返回本地快照（毫秒级），后台合并校验平台会话；校验结果写回快照文件，
              // 前端下一轮轮询即可拿到。避免同步 await 平台请求（单次最长 20s）拖垮调用方超时。
              sendJson(res, 200, await buildStatus(), { head: req.method === 'HEAD' });
              if (req.method !== 'HEAD') validateAccountsInBackground();
            },
            { methods: ['GET', 'HEAD'] },
          ),
        );

        disposers.push(
          route('/refresh', async (req, res) => {
            await catalog.refresh();
            rebuild();
            const status = await buildStatus();
            writeStatus(status);
            logger.info(`模型目录已刷新（${status.models.map((m) => m.id).join('、')}）`);
            sendJson(res, 200, status);
          }),
        );

        // 运行时切换「只显示免费模型」：不需要改配置、不需要重启，且会记住。
        disposers.push(
          route('/catalog/free-only', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const next = body.freeOnly !== false;
            catalog.setFreeOnly(next);
            writePreferences({ freeOnly: next });
            await catalog.refresh();
            rebuild();
            const status = await buildStatus();
            writeStatus(status);
            logger.info(`只显示免费模型：${next ? '开' : '关'}（${status.models.length} 个模型）`);
            sendJson(res, 200, { ok: true, status });
          }),
        );

        disposers.push(
          route('/login/captcha', async (req, res) => {
            const result = await login.captcha();
            sendJson(res, result.ok ? 200 : 502, result);
          }),
        );

        disposers.push(
          route('/login/sms', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const result = await login.sendSmsCode(body.phone, body.captcha);
            sendJson(res, result.ok ? 200 : 400, result);
          }),
        );

        disposers.push(
          route('/login/submit', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const result = await login.loginWithSms({
              phone: typeof body.phone === 'string' ? body.phone : undefined,
              smsCode: typeof body.smsCode === 'string' ? body.smsCode : undefined,
              captcha: typeof body.captcha === 'string' ? body.captcha : undefined,
              setAsPreferred: body.setAsPreferred === true,
            });
            if (result.ok) {
              // 登录成功即恢复供 key。
              suspended = false;
              writeSuspended(false);
              await catalog.refresh();
              rebuild();
              await benefits.refresh({ autoClaimIfEnabled: true, accountId: result.accountId }).catch(() => {});
            }
            await loginResponse(
              // `via` 会把「这次是登录还是顺手注册了新账号」带到设置页。
              result.ok
                ? { ok: true, accountId: result.accountId, via: result.via }
                : { ok: false, error: result.error },
            )(res);
          }),
        );

        // 切换首选账号（不删除其他账号，仅调整首选顺序）。
        disposers.push(
          route('/accounts/prefer', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : '';
            const result = login.setPreferredAccount(accountId);
            if (result.ok) {
              await benefits.refresh({ autoClaimIfEnabled: false, accountId }).catch(() => {});
            }
            const status = await buildStatus();
            writeStatus(status);
            sendJson(res, result.ok ? 200 : 400, { ...result, status });
          }),
        );

        // 单独移除一个已登录账号；若所有账号均已移除，则进入未登录态并暂停供 key。
        disposers.push(
          route('/accounts/remove', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : '';
            const result = await login.removeAccount(accountId);
            nextRenewAtByAccount.delete(accountId);
            benefits.pruneAccounts(login.listAccounts().map((a) => a.id));
            if (result.ok && result.remaining === 0) {
              suspended = true;
              writeSuspended(true);
            }
            scheduleKeepalive();
            rebuild();
            const status = await buildStatus();
            writeStatus(status);
            sendJson(res, result.ok ? 200 : 400, { ...result, status });
          }),
        );

        disposers.push(
          route('/logout', async (req, res) => {
            await login.signOut();
            nextRenewAtByAccount.clear();
            scheduleKeepalive();
            benefits.clear();
            // 退出后连同配置里的 apiKey 一起停用，避免「退出登录了模型还能用」。
            suspended = true;
            writeSuspended(true);
            rebuild();
            const status = await buildStatus();
            writeStatus(status);
            logger.info('已退出登录：本插件暂停供 key');
            sendJson(res, 200, { ok: true, status });
          }),
        );

        // 恢复使用：重新允许按当前登录会话 / 配置 apiKey 供 key。
        disposers.push(
          route('/resume', async (req, res) => {
            suspended = false;
            writeSuspended(false);
            scheduleKeepalive();
            rebuild();
            const status = await buildStatus();
            writeStatus(status);
            logger.info('已恢复使用');
            sendJson(res, 200, { ok: true, status });
          }),
        );

        disposers.push(
          route('/validate', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const accountId = typeof body.accountId === 'string' && body.accountId.trim() ? body.accountId.trim() : undefined;
            const result = await login.validate(undefined, accountId);
            if (result.ok || result.anyOk) {
              await benefits.refresh({ autoClaimIfEnabled: false, accountId }).catch(() => {});
            }
            const status = await buildStatus();
            writeStatus(status);
            sendJson(res, 200, { ...result, status });
          }),
        );

        // 活动福利与免费额度：刷新状态、一键领取（单账号或全部账号）、切换每日自动领取。
        disposers.push(
          route('/benefits/refresh', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const accountId = typeof body.accountId === 'string' && body.accountId.trim() ? body.accountId.trim() : undefined;
            const result = await benefits.refresh({ autoClaimIfEnabled: false, accountId });
            const status = await buildStatus();
            writeStatus(status);
            sendJson(res, 200, { ...result, status });
          }),
        );

        disposers.push(
          route('/benefits/claim', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const activityId = typeof body.activityId === 'string' ? body.activityId.trim() : undefined;
            const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : undefined;
            const result = await benefits.claim(activityId || undefined, undefined, accountId || undefined);
            const status = await buildStatus();
            writeStatus(status);
            sendJson(res, 200, { ...result, status });
          }),
        );

        disposers.push(
          route('/benefits/auto-claim', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const enabled = body.enabled === true;
            benefits.setAutoClaim(enabled);
            writePreferences({ autoClaimBenefits: enabled });
            let refreshResult;
            if (enabled && !suspended && login.hasSession()) {
              refreshResult = await benefits.refresh({ autoClaimIfEnabled: true });
            }
            const status = await buildStatus();
            writeStatus(status);
            logger.info(`活动福利自动领取：${enabled ? '开' : '关'}`);
            sendJson(res, 200, {
              ok: true,
              enabled,
              autoClaimed: refreshResult?.autoClaimed ?? [],
              status,
            });
          }),
        );

        disposers.push(
          route('/accounts/routing-mode', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const mode = typeof body.mode === 'string' ? body.mode : '';
            if (mode !== 'preferred-first' && mode !== 'earliest-expiry-first') {
              const status = await buildStatus();
              sendJson(res, 400, {
                ok: false,
                error: '无效的账号路由策略：请选择「首选优先」或「最快到期优先」',
                status,
              });
              return;
            }
            const normalizedMode = benefits.setAccountRoutingMode(mode);
            writePreferences({ accountRoutingMode: normalizedMode });
            const status = await buildStatus();
            writeStatus(status);
            logger.info(`多账号路由策略：${normalizedMode}`);
            sendJson(res, 200, {
              ok: true,
              mode: normalizedMode,
              status,
            });
          }),
        );

        disposers.push(
          route('/accounts/keepalive', async (req, res) => {
            const body = await readJsonBody(req);
            if (body === null) {
              sendJson(res, 413, { error: '请求体过大' });
              return;
            }
            const validated = validateKeepaliveInput(body);
            if (!validated.ok) {
              const status = await buildStatus();
              sendJson(res, 400, { ok: false, error: validated.error, status });
              return;
            }
            const normalized = benefits.setKeepalive(validated.value);
            writePreferences({ keepalive: normalized });
            const status = await buildStatus();
            writeStatus(status);
            logger.info(
              `会话保活参数：${normalized.intervalHours} 小时 ± ${normalized.jitterMinutes} 分钟（每账号独立随机）`,
            );
            // 配置变了立刻按新参数重算所有账号排期。
            nextRenewAtByAccount.clear();
            scheduleKeepalive();
            sendJson(res, 200, { ok: true, keepalive: normalized, status });
          }),
        );
      } catch (error) {
        // 热重载时旧路由可能还没释放；不因为路由冲突影响 provider 本身的注册。
        logger.warn(`设置页路由注册失败：${error instanceof Error ? error.message : String(error)}`);
      }

      return () => {
        for (const off of disposers) {
          try {
            off?.();
          } catch {
            // ignore
          }
        }
      };
    });
  });

  // ---- B：会话保活定时器（Cookie 滑动续期 + Key 定期保活）--------------------
  // resolveSession 每次都带 refresh=true，平台会顺带续发 Cookie；Key 缺失或
  // 临期（6 天 TTL 剩 1 小时）时顺带重取（平台对同一账号返回同一个活动 Key）。
  // 续期间隔 = 基准小时 ± 波动分钟（设置页可配，默认 12h ± 240min），**每个账号
  // 独立随机**，避免多账号同时打平台；unref、suspended/无账号时跳过，跑完重排。
  // 启动 60s 后首跑，避免与启动时的模型目录/福利请求抢平台。
  // Node setTimeout 32 位有符号整数上限（约 24.85 天），超出后会溢出为 1ms 导致空转。
  const MAX_KEEPALIVE_TIMEOUT_MS = 2_147_483_647;
  let keepaliveTimer;
  /** 每个账号下一次续期的时间戳（按账号独立波动）。 */
  const nextRenewAtByAccount = new Map();
  let keepaliveFirstRun = true;

  function randomRenewDelayMs() {
    const baseMs = benefits.keepalive.intervalHours * 60 * 60 * 1000;
    const jitterMs = benefits.keepalive.jitterMinutes * 60 * 1000;
    // 在 [基准-波动, 基准+波动] 内均匀随机；下限 5 分钟，避免极端配置排到「下一 tick」。
    return Math.max(5 * 60 * 1000, baseMs + (Math.random() * 2 - 1) * jitterMs);
  }

  function scheduleKeepalive() {
    if (keepaliveTimer) {
      clearTimeout(keepaliveTimer);
      keepaliveTimer = undefined;
    }
    if (disposed || suspended) return;
    const now = Date.now();
    const currentAccounts = login.listAccounts();
    const validIds = new Set(currentAccounts.map((a) => a.id));
    for (const id of [...nextRenewAtByAccount.keys()]) {
      if (!validIds.has(id)) nextRenewAtByAccount.delete(id);
    }
    let earliest = Infinity;
    for (let i = 0; i < currentAccounts.length; i += 1) {
      const account = currentAccounts[i];
      if (!nextRenewAtByAccount.has(account.id)) {
        // 首跑错峰 60s + 5s*index；之后每个账号各自在基准±波动内随机。
        nextRenewAtByAccount.set(
          account.id,
          now + (keepaliveFirstRun ? 60_000 + i * 5_000 : randomRenewDelayMs()),
        );
      }
      earliest = Math.min(earliest, nextRenewAtByAccount.get(account.id));
    }
    keepaliveFirstRun = false;
    if (!Number.isFinite(earliest)) return; // 无账号：等登录后 loginResponse 重排。
    const waitMs = Math.min(MAX_KEEPALIVE_TIMEOUT_MS, Math.max(0, earliest - now));
    keepaliveTimer = setTimeout(() => {
      keepaliveTimer = undefined;
      void (async () => {
        if (disposed || suspended || !login.hasSession()) return;
        const firedAt = Date.now();
        if (firedAt < earliest) {
          scheduleKeepalive();
          return;
        }
        const accountIds = login.listAccounts().map((a) => a.id);
        let anyUpdated = false;
        for (const id of [...nextRenewAtByAccount.keys()]) {
          if (nextRenewAtByAccount.get(id) <= firedAt) {
            nextRenewAtByAccount.set(id, firedAt + randomRenewDelayMs());
            try {
              const result = await login.keepAlive(undefined, id);
              if (result?.ok) {
                anyUpdated = true;
                if (result.renewed) logger.info(`会话保活完成：账号 ${id} 已重取模型 Key`);
              }
            } catch (error) {
              logger.warn(`会话保活失败（账号 ${id}）：${error instanceof Error ? error.message : String(error)}`);
            }
          }
        }
        // 清理已删除账号的排期记录。
        for (const id of [...nextRenewAtByAccount.keys()]) {
          if (!accountIds.includes(id)) nextRenewAtByAccount.delete(id);
        }
        if (anyUpdated && !disposed) {
          writeStatus(await buildStatus());
        }
        scheduleKeepalive();
      })();
    }, waitMs);
    keepaliveTimer.unref?.();
  }
  scheduleKeepalive();

  ctx.effect?.(() => () => {
    disposed = true;
    adapterRegistered = false;
    try {
      registration?.();
    } catch {
      // 卸载时 registration 可能已经不在了，忽略。
    }
    // 清理活动福利跨日定时器。
    try {
      benefits.dispose();
    } catch {
      // 忽略清理异常。
    }
    // 统计先落盘：dispose 之后不会再有机会补写。
    try {
      usage.dispose();
    } catch {
      // 统计失败不影响卸载。
    }
    // 清理会话保活定时器。
    try {
      if (keepaliveTimer) clearTimeout(keepaliveTimer);
    } catch {
      // 忽略清理异常。
    }
    // 卸载/退出后不要留下「registered: true」的陈旧诊断快照（否则按它为据排障会误导）。
    markStatusDisposed();
  });

  ctx.on?.('dispose', () => logger.info('插件已卸载'));
}

export { DEFAULT_BASE_URL, DEFAULT_MODEL_ID };
