/**
 * SCNet 活动福利、免费额度与多账号自动选号
 * ------------------------------------------------------------------
 * 2026-12-08 起 SCNet 将 SCNet-Max 免费政策调整为「每日免费领 3000 万 Tokens」
 * （领取后 7 天内有效）。本模块对接 SCNet 平台（www.scnet.cn/acx）的活动福利与
 * 免费额度统计接口，并支持多账号池的统一管理与智能选号：
 *
 *   1. `POST /acx/operation/market/activity/published/list`
 *      列出已启用的客户端活动，仅保留每日免费领 SCNet-Max Tokens 活动。
 *   2. `POST /acx/market/coupon/redeem-status`
 *      查询单个/批量活动今日是否已领取（`status === 20` 已领，`status === 0` 未领）。
 *   3. `POST /acx/market/coupon/claim-and-redeem`
 *      领取并兑换活动福利，随后立刻复查 `redeem-status` 确认最终到账状态。
 *   4. `GET /acx/user/customer/group/curuser-group-list` +
 *      `POST /acx/charge/account/llmapi/resource/list/statistics`
 *      查询当前账号剩余免费 Tokens 与生效中的额度包明细（含精确到期时间）。
 *
 * 多账号选号策略（针对 `SCNet-Max`）：
 *   1. 若用户选定的首选账号可用且 `SCNet-Max` 免费余量 > 0 → 优先使用首选账号；
 *   2. 否则从其余可用且 `SCNet-Max` 免费余量 > 0 的账号中，选择「生效 SCNet-Max
 *      额度包最早到期（expireTime 最小）」的账号（不篡改用户的首选设置）；
 *   3. 若所有已登录账号的 `SCNet-Max` 免费余量均 <= 0 → 拦截请求并给出中文领取提示。
 *
 * 安全约束：任何返回给设置页/快照的对象都绝不含 Cookie、Token 或 Key 明文。
 */

import { PLATFORM_BASE_URL, normalizeCookies, platformRequest } from './scnet-platform.js';
import { DEFAULT_MODEL_ID } from './scnet-models.js';

/** 免费额度控制台页面地址（给用户查看明细或无 Cookie 时跳转用）。 */
export const FREE_CREDIT_CONSOLE_URL = `${PLATFORM_BASE_URL}/ui/console/index.html#/llm/free-credit`;

const MAX_ACTIVITY_PAGES = 10;
const ACTIVITY_PAGE_SIZE = 20;
const REQUEST_TIMEOUT_MS = 20_000;
const CREDITS_TIMEOUT_MS = 15_000;
const CLAIM_COOLDOWN_AFTER_MIDNIGHT_MS = 5_000;

/** 平台实名认证直达页面（2026-12-29 起，领取每日免费额度前需先完成实名认证）。 */
export const REAL_NAME_VERIFY_URL =
  'https://www.scnet.cn/ui/console/index.html#/personal/system-safe?entry=identity';

/** 平台实名认证提示（2026-12-29 起，领取每日免费额度前需先完成实名认证）。 */
export const REAL_NAME_REQUIRED_MESSAGE = '每日签到免费额度需要先完成实名认证';

/** 判断平台文案/错误码是否表示需要实名认证。 */
export function isRealNameRequiredMessage(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  return /实名认证|实名验证|实名信息|请先实名|完成实名|未实名|real[\s_-]*name|identity[\s_-]*(?:verif|auth)/i.test(value);
}

/** 默认单账号键（兼容旧单账号 `getCookies` 调用方）。 */
const DEFAULT_ACCOUNT_KEY = 'default';

/** 北京时间自然日（YYYY-MM-DD）：平台每日活动按东八区 0 点重置。 */
export function shanghaiDateKey(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));
}

/** 距离下一个北京时间 00:00:05 的毫秒数（用于常驻跨日定时刷新/自动领取）。 */
export function msUntilNextShanghaiMidnight(now = Date.now()) {
  const dayMs = 86_400_000;
  const offsetMs = 8 * 3_600_000;
  const remaining = dayMs - ((now + offsetMs) % dayMs);
  return Math.max(1_000, remaining + CLAIM_COOLDOWN_AFTER_MIDNIGHT_MS);
}

/** 只放行 http/https 链接，过滤 javascript: 等非法协议。 */
export function safeActivityLink(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim(), PLATFORM_BASE_URL);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    // 忽略非法 URL
  }
  return undefined;
}

/**
 * 解析平台时间字符串为毫秒时间戳。
 * 平台返回的 `2026-12-15T23:59:59` / `2026-12-15 23:59:59` 不带时区后缀，按东八区（+08:00）解析。
 */
export function parsePlatformTimestamp(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const s = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s)
    ? `${s.replace(' ', 'T')}+08:00`
    : s;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * 解析 `redeem-status` 单条返回：
 *   - 布尔值直接返回；
 *   - 对象中 `status === 20` 表示已领取，`status === 0` 表示未领取；
 *   - 其它未知状态返回 `undefined`。
 */
export function parseClaimedStatus(entry) {
  if (typeof entry === 'boolean') return entry;
  if (!entry || typeof entry !== 'object') return undefined;
  if (entry.status === 0) return false;
  if (entry.status === 20) return true;
  return undefined;
}

function isSuccessCode(code) {
  if (code === undefined || code === null) return false;
  const s = String(code);
  return s === '0' || s === '200';
}

function parseNonNegativeNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return undefined;
}

function cleanText(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * 调用 `/acx/...` 活动接口并统一解包。
 */
async function callAcx(path, { method = 'POST', cookies, body, signal, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const validCookies = normalizeCookies(cookies);
  if (!validCookies) return { ok: false, reason: 'no-session', error: '还没有平台登录会话' };
  try {
    const result = await platformRequest(`/acx${path}`, {
      method,
      cookies: validCookies,
      body,
      signal,
      timeoutMs,
    });
    if (result.status === 401) {
      return { ok: false, reason: 'expired', error: '平台登录会话已过期，请重新登录' };
    }
    const payload = result.body;
    if (
      result.status !== 200 ||
      !payload ||
      typeof payload !== 'object' ||
      payload.code === undefined ||
      payload.code === null
    ) {
      const fallbackMsg =
        (payload && typeof payload === 'object' && (payload.message || payload.msg)) || `HTTP ${result.status}`;
      return { ok: false, reason: 'invalid-response', error: String(fallbackMsg) };
    }
    if (String(payload.code) === '401') {
      return { ok: false, reason: 'expired', error: '平台登录会话已过期，请重新登录' };
    }
    if (!isSuccessCode(payload.code)) {
      return {
        ok: false,
        reason: 'rejected',
        code: String(payload.code),
        error: String(payload.message || payload.msg || `平台返回错误（code=${payload.code}）`),
      };
    }
    return { ok: true, data: payload.data };
  } catch (error) {
    return {
      ok: false,
      reason: 'network',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** 归一化单条活动记录，只保留界面需要展示的安全字段。 */
function normalizeActivity(record) {
  if (!record || typeof record !== 'object') return undefined;
  const id = cleanText(record.marketActivityId);
  if (!id || record.status !== 'enable') return undefined;
  const eligibilityReason = cleanText(record.eligibilityReason);
  const needsRealName = isRealNameRequiredMessage(eligibilityReason);
  return {
    id,
    name: cleanText(record.activityName) || id,
    title: cleanText(record.activityGoals) || cleanText(record.activityName) || id,
    description: cleanText(record.plainActivityContent),
    badge: cleanText(record.contentLinkExtra),
    notice: cleanText(record.contentLinkExtra2),
    startTime: cleanText(record.activityTime),
    endTime: cleanText(record.endTime),
    hasResource: record.hasResource === true,
    eligible: record.eligible === true && !needsRealName,
    eligibilityReason,
    needsRealName,
    linkUrl: safeActivityLink(record.contentLinkUrl),
    linkText: cleanText(record.contentLinkText),
  };
}

/**
 * 判断一条活动是否为「每日免费领 Token（SCNet-Max）」活动。
 *
 * 插件只保留每日免费领取 SCNet-Max Tokens 活动，过滤双十一等其他促销活动；
 * 按语义特征匹配而非写死 activityId，避免平台续期换 ID 后失效。
 */
export function isDailyTokenActivity(activity) {
  if (!activity || activity.hasResource !== true) return false;
  const badge = activity.badge || '';
  const name = activity.name || '';
  const title = activity.title || '';
  const desc = activity.description || '';
  if (badge.includes('每日')) return true;
  const heading = `${name} ${title}`;
  if (heading.includes('每日') && (/token/i.test(heading) || heading.includes('免费') || heading.includes('积分'))) {
    return true;
  }
  if (/scnet-max/i.test(desc) && (desc.includes('每日') || desc.includes('领取'))) {
    return true;
  }
  return false;
}

/**
 * 计算某个指定模型（默认 `SCNet-Max`）当前生效中的免费余量。
 *
 * 账号里可能同时存在其他模型的专属量包（例如双十一送的 `GLM-5.3-Flash` 1 亿），
 * 这些量包不能用于 `SCNet-Max`，因此不能拿 `credits.totalBalance` 代替单模型余量。
 *
 * @param {{ activeList?: Array<{ model?: string, balance?: number }> } | null | undefined} credits
 * @param {string} [modelId]
 * @returns {number | undefined} 无统计数据时返回 `undefined`，否则返回该模型生效余额之和
 */
export function modelFreeBalance(credits, modelId = DEFAULT_MODEL_ID) {
  if (!credits || !Array.isArray(credits.activeList)) return undefined;
  const target = String(modelId || DEFAULT_MODEL_ID).trim().toLowerCase();
  let sum = 0;
  for (const item of credits.activeList) {
    if (!item || typeof item.model !== 'string') continue;
    if (item.model.trim().toLowerCase() !== target) continue;
    const bal = parseNonNegativeNumber(item.balance);
    if (bal !== undefined) sum += bal;
  }
  return sum;
}

/**
 * 计算某个指定模型（默认 `SCNet-Max`）所有「余额 > 0 的生效额度包」中最早的到期时间。
 *
 * 用于多账号自动切号：优先消耗最快到期的有效免费 Token，避免过期浪费。
 *
 * @param {{ activeList?: Array<{ model?: string, balance?: number, expireTime?: string }> } | null | undefined} credits
 * @param {string} [modelId]
 * @returns {{ ms: number, expireTime: string | undefined }}
 */
export function earliestModelExpiry(credits, modelId = DEFAULT_MODEL_ID) {
  if (!credits || !Array.isArray(credits.activeList)) {
    return { ms: Infinity, expireTime: undefined };
  }
  const target = String(modelId || DEFAULT_MODEL_ID).trim().toLowerCase();
  let earliestMs = Infinity;
  let earliestRaw;
  for (const item of credits.activeList) {
    if (!item || typeof item.model !== 'string') continue;
    if (item.model.trim().toLowerCase() !== target) continue;
    const bal = parseNonNegativeNumber(item.balance);
    if (bal === undefined || bal <= 0) continue;
    const ms = parsePlatformTimestamp(item.expireTime);
    if (ms !== undefined && ms < earliestMs) {
      earliestMs = ms;
      earliestRaw = item.expireTime;
    }
  }
  return { ms: earliestMs, expireTime: earliestRaw };
}

/**
 * 为 `SCNet-Max` 请求选择最优账号（纯函数）：
 *   1. 若首选账号可用且 `SCNet-Max` 免费余量 > 0 → 选首选账号（`preferred`）；
 *   2. 否则在其余可用且 `SCNet-Max` 免费余量 > 0 的账号中，按「最早到期时间升序 → 余额升序 → id 字典序」
 *      选出最快到期账号（`failover-earliest-expiry`）；
 *   3. 若所有可用账号均确认余量 <= 0 → 返回 `selected: null`（`all-exhausted`）；
 *   4. 若没有任何账号有正余量但存在未查到余量的可用账号 → 退回首选可用账号（`fallback-unknown-credits`），不误拦。
 *
 * @param {{
 *   preferredAccountId?: string,
 *   excludeIds?: Iterable<string>,
 *   accountStates: Array<{
 *     id: string,
 *     label?: string,
 *     usable?: boolean,
 *     scnetMaxBalance?: number,
 *     earliestExpiryMs?: number,
 *     earliestExpireTime?: string,
 *   }>,
 * }} input
 */
export const ACCOUNT_ROUTING_MODES = Object.freeze({
  PREFERRED_FIRST: 'preferred-first',
  EARLIEST_EXPIRY_FIRST: 'earliest-expiry-first',
});

/** 默认会话保活参数：基准 12 小时，波动 ±240 分钟（±4 小时）。 */
export const DEFAULT_KEEPALIVE = Object.freeze({
  intervalHours: 12,
  jitterMinutes: 240,
});

/** 规范化持久化的会话保活参数；越界或非法值安全回落到默认值。 */
export function normalizeKeepalive(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const hours = Number(raw.intervalHours);
  const jitter = Number(raw.jitterMinutes);
  return {
    intervalHours: Number.isFinite(hours) && hours >= 1 && hours <= 720 ? Math.floor(hours) : DEFAULT_KEEPALIVE.intervalHours,
    jitterMinutes: Number.isFinite(jitter) && jitter >= 0 && jitter <= 24 * 60 ? Math.floor(jitter) : DEFAULT_KEEPALIVE.jitterMinutes,
  };
}

/** 校验设置页提交的会话保活参数；非法时返回中文错误信息。 */
export function validateKeepaliveInput(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const hours = Number(raw.intervalHours);
  const jitter = Number(raw.jitterMinutes);
  if (
    !Number.isFinite(hours) ||
    hours < 1 ||
    hours > 720 ||
    !Number.isFinite(jitter) ||
    jitter < 0 ||
    jitter > 24 * 60
  ) {
    return {
      ok: false,
      error: '请填写有效的续期参数：基准 1–720 小时，波动 0–1440 分钟',
    };
  }
  return {
    ok: true,
    value: {
      intervalHours: Math.floor(hours),
      jitterMinutes: Math.floor(jitter),
    },
  };
}

/** 规范化持久化的账号路由策略；未知值安全回落到首选优先。 */
export function normalizeAccountRoutingMode(value) {
  return value === ACCOUNT_ROUTING_MODES.EARLIEST_EXPIRY_FIRST
    ? ACCOUNT_ROUTING_MODES.EARLIEST_EXPIRY_FIRST
    : ACCOUNT_ROUTING_MODES.PREFERRED_FIRST;
}

/**
 * 为 `SCNet-Max` 请求选择最优账号（纯函数）：
 *   - `preferred-first`：首选账号可用且余量 > 0 时使用首选，否则切最快到期的可用免费额度账号；
 *   - `earliest-expiry-first`：忽略首选，在所有可用且余量 > 0 的账号中始终选择最快到期者；
 *   - 所有账号余量均 <= 0 → `all-exhausted`；无正余额账号但存在未查询余额 → 选择首选/首个未知账号避免误拦。
 *
 * @param {{ preferredAccountId?: string, mode?: string, excludeIds?: Iterable<string>, accountStates: Array<{id:string,label?:string,usable?:boolean,scnetMaxBalance?:number,earliestExpiryMs?:number,earliestExpireTime?:string}> }} input
 */
export function selectAccountForScnetMax({ preferredAccountId, mode, excludeIds, accountStates = [] } = {}) {
  const routingMode = normalizeAccountRoutingMode(mode);
  const excluded = new Set(excludeIds || []);
  const usable = accountStates.filter((a) => a && a.usable !== false && !excluded.has(a.id));
  if (usable.length === 0) {
    return { selected: null, reason: 'no-usable-account', failover: false, mode: routingMode };
  }

  const preferred = preferredAccountId ? usable.find((a) => a.id === preferredAccountId) : usable[0];
  if (
    routingMode === ACCOUNT_ROUTING_MODES.PREFERRED_FIRST &&
    preferred &&
    typeof preferred.scnetMaxBalance === 'number' &&
    preferred.scnetMaxBalance > 0
  ) {
    return { selected: preferred, reason: 'preferred', failover: false, mode: routingMode };
  }

  const withPositive = usable.filter((a) => typeof a.scnetMaxBalance === 'number' && a.scnetMaxBalance > 0);
  if (withPositive.length > 0) {
    const sorted = [...withPositive].sort((a, b) => {
      const expA = typeof a.earliestExpiryMs === 'number' ? a.earliestExpiryMs : Infinity;
      const expB = typeof b.earliestExpiryMs === 'number' ? b.earliestExpiryMs : Infinity;
      if (expA !== expB) return expA - expB;
      if (a.scnetMaxBalance !== b.scnetMaxBalance) return a.scnetMaxBalance - b.scnetMaxBalance;
      return String(a.id).localeCompare(String(b.id));
    });
    const picked = sorted[0];
    const failover = Boolean(preferredAccountId && picked.id !== preferredAccountId);
    return {
      selected: picked,
      reason:
        routingMode === ACCOUNT_ROUTING_MODES.EARLIEST_EXPIRY_FIRST
          ? 'earliest-expiry-first'
          : failover
            ? 'failover-earliest-expiry'
            : 'preferred',
      failover,
      mode: routingMode,
    };
  }

  const unknown = usable.filter((a) => typeof a.scnetMaxBalance !== 'number');
  if (unknown.length > 0) {
    const picked =
      routingMode === ACCOUNT_ROUTING_MODES.PREFERRED_FIRST &&
      preferred &&
      typeof preferred.scnetMaxBalance !== 'number'
        ? preferred
        : unknown[0];
    const failover = Boolean(preferredAccountId && picked.id !== preferredAccountId);
    return {
      selected: picked,
      reason: 'fallback-unknown-credits',
      failover,
      mode: routingMode,
    };
  }

  return { selected: null, reason: 'all-exhausted', failover: false, mode: routingMode };
}

/**
 * 当免费余量 <= 0 或上游报额度不足时，生成面向用户的中文领取提示。
 *
 * @param {any} snap
 */
export function formatZeroCreditMessage(snap) {
  if (!snap || !snap.available) {
    return 'SCNet-Max 当前免费额度不足，请前往「设置 → SCNet Connect」完成免客户端登录后领取每日免费 3000 万 Tokens，再重新发送。';
  }
  const accountCount = Array.isArray(snap.accounts) ? snap.accounts.length : 1;
  const totalClaimable =
    typeof snap.totalClaimableCount === 'number' ? snap.totalClaimableCount : snap.claimableCount || 0;
  const totalClaimed =
    typeof snap.totalClaimedCount === 'number' ? snap.totalClaimedCount : snap.claimedCount || 0;
  const needsRealName =
    snap.needsRealName === true ||
    (typeof snap.totalNeedsRealName === 'number' && snap.totalNeedsRealName > 0) ||
    (Array.isArray(snap.accounts) && snap.accounts.some((a) => a && a.needsRealName));

  if (accountCount > 1) {
    if (totalClaimable > 0) {
      return `所有已登录账号的 SCNet-Max 免费余量均为 0（有 ${totalClaimable} 个账号今日可领 3000 万 Tokens），请前往「设置 → SCNet Connect」一键领取后再使用。`;
    }
    if (needsRealName) {
      return '所有已登录账号的 SCNet-Max 免费余量均为 0；每日签到免费额度需要先完成实名认证。';
    }
    if (totalClaimed > 0) {
      return `所有已登录账号（共 ${accountCount} 个）今日的 SCNet-Max 免费额度均已用尽，请明日领取或添加新账号，也可切换其他模型。`;
    }
    return '所有已登录账号的 SCNet-Max 免费余量均为 0，请前往「设置 → SCNet Connect」领取每日免费 3000 万 Tokens 或添加新账号后再使用。';
  }

  if (totalClaimable > 0) {
    return 'SCNet-Max 当前免费余量为 0，请前往「设置 → SCNet Connect」点击「立即领取」每日免费 3000 万 Tokens 后再使用。';
  }
  if (needsRealName) {
    return 'SCNet-Max 当前免费余量为 0；每日签到免费额度需要先完成实名认证。';
  }
  if (totalClaimed > 0) {
    return 'SCNet-Max 今日免费额度已用尽（当前免费余量为 0），请明日前往「设置 → SCNet Connect」再次领取每日免费 3000 万 Tokens，或切换其他模型。';
  }
  return 'SCNet-Max 当前免费余量为 0，请前往「设置 → SCNet Connect」领取每日免费 3000 万 Tokens 后再使用。';
}

/**
 * SCNet-Max 免费余量为 0 时使用的专属错误码。
 *
 * 不能复用 DSH 内置的 `QUOTA`（`QUOTA_EXCEEDED_CODE`）：DSH 前端 `MessageItem`
 * 会把 `QUOTA` / `ACCOUNT_QUOTA` 统一替换成固定文案「当前请求的额度已用尽」，
 * 把自定义领取指引彻底吞掉。用专属非重试码可确保聊天区原样展示中文领取提示，
 * 且不会命中 DSH 的自动重试集合。
 */
export const FREE_CREDIT_EMPTY_CODE = 'SCNET_FREE_CREDIT_EMPTY';

/** 判断上游或 DSH 错误是否属于免费额度/余额耗尽（不误判 429 限流或普通 403）。 */
export function isQuotaFailure(failureOrError) {
  if (!failureOrError) return false;
  const detail = failureOrError.failure || failureOrError;
  const code = String(detail.code || '').toUpperCase();
  if (
    code === 'QUOTA' ||
    code === 'ACCOUNT_QUOTA' ||
    code === 'QUOTA_EXCEEDED' ||
    code === 'ACCOUNT_QUOTA_EXCEEDED' ||
    code === 'INSUFFICIENT_BALANCE' ||
    code === 'INSUFFICIENT_QUOTA' ||
    code === 'QUOTA_EXHAUSTED' ||
    code === 'BALANCE_EXHAUSTED' ||
    code === 'BILLING_HARD_LIMIT_REACHED' ||
    code === 'BILLING_NOT_ACTIVE'
  ) {
    return true;
  }
  const status = detail.status ?? failureOrError.status;
  if (status === 402) return true;
  const message = String(detail.message || failureOrError.message || '');
  return /insufficient[\s_-]*(?:balance|quota|credit|fund)|quota[\s_-]*(?:exceeded|exhausted)|balance[\s_-]*(?:exhausted|depleted)|out of credit|billing_(?:hard_limit_reached|not_active)|payment required|arrears|余额不足|余额耗尽|欠费|免费额度已用尽|免费额度(?:不足|耗尽|用完)|额度(?:已)?(?:用尽|用完|耗尽|不足)|余量不足|无可用额度/i.test(
    message,
  );
}

/**
 * 拉取启用中的每日免费 Token 活动列表（分页聚合，过滤无关活动）。
 *
 * @param {{ cookies: any, signal?: AbortSignal }} options
 */
export async function fetchPublishedActivities({ cookies, signal } = {}) {
  const all = [];
  const seen = new Set();
  for (let page = 1; page <= MAX_ACTIVITY_PAGES; page += 1) {
    const res = await callAcx('/operation/market/activity/published/list', {
      method: 'POST',
      cookies,
      body: {
        activityName: '',
        activityType: 'clientActivity',
        createBy: '',
        endTime: '',
        page,
        size: ACTIVITY_PAGE_SIZE,
        startTime: '',
        status: 'enable',
        timeType: 'activityTime',
      },
      signal,
    });
    if (!res.ok) return res;
    const data = res.data;
    if (!data || !Array.isArray(data.records)) {
      return { ok: false, reason: 'invalid-response', error: '活动列表数据格式异常' };
    }
    for (const raw of data.records) {
      const normalized = normalizeActivity(raw);
      if (!normalized || !isDailyTokenActivity(normalized) || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      all.push(normalized);
    }
    const pages = Number(data.pages);
    if (!Number.isFinite(pages) || pages <= 0 || page >= pages) break;
  }
  return { ok: true, activities: all };
}

/**
 * 查询单个活动今日是否已领取。
 *
 * @param {{ cookies: any, activityId: string, signal?: AbortSignal }} options
 */
export async function fetchSingleRedeemStatus({ cookies, activityId, signal } = {}) {
  const id = cleanText(activityId);
  if (!id) return { ok: false, reason: 'invalid-request', error: '缺少活动 ID' };
  const res = await callAcx('/market/coupon/redeem-status', {
    method: 'POST',
    cookies,
    body: { activityCode: id },
    signal,
  });
  if (!res.ok) return res;
  const data = res.data;
  if (data && typeof data === 'object' && Array.isArray(data.activityStatusList)) {
    const match = data.activityStatusList.find((item) => item?.activityCode === id);
    const claimed = parseClaimedStatus(match);
    if (claimed === undefined) {
      return { ok: false, reason: 'invalid-response', error: '活动领取状态数据不完整' };
    }
    return { ok: true, claimed };
  }
  if (data && typeof data === 'object' && data.activityCode && data.activityCode !== id) {
    return { ok: false, reason: 'invalid-response', error: '活动领取状态与请求活动不匹配' };
  }
  const claimed = parseClaimedStatus(data);
  if (claimed === undefined) {
    return { ok: false, reason: 'invalid-response', error: '无法解析活动领取状态' };
  }
  return { ok: true, claimed };
}

/**
 * 批量查询多个活动的领取状态（缺失项自动退回单个查询补齐）。
 */
export async function fetchRedeemStatusBatch({ cookies, activityIds, signal } = {}) {
  const ids = [...new Set((Array.isArray(activityIds) ? activityIds : []).map(cleanText).filter(Boolean))];
  const statuses = new Map();
  const errors = new Map();
  if (ids.length === 0) return { ok: true, statuses, errors };

  if (ids.length > 1) {
    const batch = await callAcx('/market/coupon/redeem-status', {
      method: 'POST',
      cookies,
      body: { activityCodeList: ids, activityCode: ids[0] },
      signal,
    });
    if (!batch.ok) {
      if (batch.reason === 'expired' || batch.reason === 'no-session') return batch;
    } else if (batch.data && typeof batch.data === 'object' && Array.isArray(batch.data.activityStatusList)) {
      const allowed = new Set(ids);
      for (const item of batch.data.activityStatusList) {
        const code = cleanText(item?.activityCode);
        const claimed = parseClaimedStatus(item);
        if (code && allowed.has(code) && claimed !== undefined) {
          statuses.set(code, claimed);
        }
      }
    } else {
      const claimed = parseClaimedStatus(batch.data);
      if (claimed !== undefined) statuses.set(ids[0], claimed);
    }
  }

  const remaining = ids.filter((id) => !statuses.has(id));
  if (remaining.length > 0) {
    const results = await Promise.all(
      remaining.map(async (id) => ({ id, res: await fetchSingleRedeemStatus({ cookies, activityId: id, signal }) })),
    );
    for (const { id, res } of results) {
      if (res.ok) {
        statuses.set(id, res.claimed);
      } else {
        if (res.reason === 'expired' || res.reason === 'no-session') return res;
        errors.set(id, res.error || '查询领取状态失败');
      }
    }
  }

  return { ok: true, statuses, errors };
}

/**
 * 领取并兑换单个活动，随后立刻复查 `redeem-status` 确认最终到账状态。
 */
export async function claimActivityOnce({ cookies, activityId, signal } = {}) {
  const id = cleanText(activityId);
  if (!id || id.length > 128) {
    return { ok: false, outcome: 'invalid', reason: 'invalid-request', error: '无效的活动 ID' };
  }
  const claimRes = await callAcx('/market/coupon/claim-and-redeem', {
    method: 'POST',
    cookies,
    body: { activityCode: id },
    signal,
  });
  if (!claimRes.ok && (claimRes.reason === 'expired' || claimRes.reason === 'no-session')) {
    return { ok: false, outcome: 'failed', reason: claimRes.reason, error: claimRes.error };
  }

  const verify = await fetchSingleRedeemStatus({ cookies, activityId: id, signal });
  if (verify.ok && verify.claimed === true) {
    return { ok: true, outcome: 'claimed', claimed: true };
  }
  if (
    !claimRes.ok &&
    isRealNameRequiredMessage([claimRes.code, claimRes.error, claimRes.message].filter(Boolean).join(' '))
  ) {
    return {
      ok: false,
      outcome: 'real-name-required',
      reason: 'real-name-required',
      claimed: verify.ok ? verify.claimed : undefined,
      error: REAL_NAME_REQUIRED_MESSAGE,
      platformMessage: claimRes.error,
    };
  }
  if (!claimRes.ok && claimRes.reason === 'rejected' && verify.ok && verify.claimed === false) {
    return {
      ok: false,
      outcome: 'rejected',
      reason: 'rejected',
      claimed: false,
      error: claimRes.error || '领取失败',
    };
  }
  if (!verify.ok && (verify.reason === 'expired' || verify.reason === 'no-session')) {
    return { ok: false, outcome: 'failed', reason: verify.reason, error: verify.error };
  }
  return {
    ok: false,
    outcome: 'unconfirmed',
    reason: claimRes.ok ? 'unconfirmed' : claimRes.reason,
    error: claimRes.ok
      ? '领取请求已提交，但暂未确认到账，请稍后刷新查看'
      : claimRes.error || '领取结果待确认，请稍后刷新查看',
  };
}

/**
 * 查询当前账号的免费 Tokens 额度统计（含 `scnetMaxBalance` 与 `earliestScnetMaxExpireTime`）。
 */
export async function fetchFreeCreditStatistics({ cookies, signal } = {}) {
  const groupRes = await callAcx('/user/customer/group/curuser-group-list?start=0&limit=9999', {
    method: 'GET',
    cookies,
    signal,
    timeoutMs: CREDITS_TIMEOUT_MS,
  });
  if (!groupRes.ok) return groupRes;
  const groups = Array.isArray(groupRes.data) ? groupRes.data : [];
  const leader = groups.find((g) => g && g.isGroupLeader === 'Leader') || groups[0];
  const accountId =
    leader?.accountId !== undefined && leader?.accountId !== null ? String(leader.accountId).trim() : '';
  if (!accountId) {
    return { ok: false, reason: 'no-account', error: '未找到可用的账号 ID' };
  }

  const statRes = await callAcx('/charge/account/llmapi/resource/list/statistics', {
    method: 'POST',
    cookies,
    body: { accountId },
    signal,
    timeoutMs: CREDITS_TIMEOUT_MS,
  });
  if (!statRes.ok) return statRes;
  const data = statRes.data;
  const totalBalance = parseNonNegativeNumber(data?.totalBalance);
  const totalPurchaseCount = parseNonNegativeNumber(data?.totalPurchaseCount);
  const totalUsed = parseNonNegativeNumber(data?.totalUsed);
  const rawList = Array.isArray(data?.list)
    ? data.list
    : Array.isArray(data?.records)
      ? data.records
      : null;
  if (
    totalBalance === undefined ||
    totalPurchaseCount === undefined ||
    totalUsed === undefined ||
    !rawList
  ) {
    return { ok: false, reason: 'invalid-response', error: '免费额度统计数据格式异常' };
  }

  const activeList = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    if (item.status !== 'enable') continue;
    const balance = parseNonNegativeNumber(item.balance);
    const purchaseCount = parseNonNegativeNumber(item.purchaseCount);
    if (balance === undefined || purchaseCount === undefined) continue;
    activeList.push({
      id: String(item.id || ''),
      model: cleanText(item.resourceId) || '未知模型',
      balance,
      purchaseCount,
      validTime: cleanText(item.validTime),
      expireTime: cleanText(item.expireTime),
    });
  }

  const scnetMaxBalance = modelFreeBalance({ activeList }, DEFAULT_MODEL_ID) ?? 0;
  const earliest = earliestModelExpiry({ activeList }, DEFAULT_MODEL_ID);

  return {
    ok: true,
    credits: {
      totalBalance,
      totalPurchaseCount,
      totalUsed,
      scnetMaxBalance,
      earliestScnetMaxExpireTime: earliest.expireTime,
      earliestScnetMaxExpiryMs: Number.isFinite(earliest.ms) ? earliest.ms : undefined,
      activeList,
      totalRecords: rawList.length,
    },
  };
}

function createEmptyAccountState() {
  return {
    activities: [],
    credits: null,
    creditsError: undefined,
    checkedAt: undefined,
    checkedDay: undefined,
    error: undefined,
    reason: undefined,
    lastClaim: undefined,
    inflightRefresh: undefined,
    claimingIds: new Set(),
    exhaustedOverride: false,
    realNameRequired: false,
    realNameHint: undefined,
  };
}

/**
 * 多账号活动福利与免费额度管理器（内存态 + 并发合并 + 跨日全账号自动刷新/领取 + 最快到期选号）。
 *
 * 同时兼容单账号 `getCookies` 与多账号 `getAccounts`（返回 `[{ id, label, preferred, cookies, hasKey, phase }]`）。
 * `snapshot()` 始终同步返回，确保 `/status` 路由不会被平台网络延迟阻塞。
 */
export function createBenefitsManager(options = {}) {
  const getAccountsOption = typeof options.getAccounts === 'function' ? options.getAccounts : undefined;
  const getCookiesOption = typeof options.getCookies === 'function' ? options.getCookies : undefined;
  const logger = options.logger ?? { info() {}, warn() {} };
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const enableTimer = options.enableTimer !== false;

  let autoClaim = options.autoClaim === true;
  /** @type {Map<string, ReturnType<typeof createEmptyAccountState>>} */
  const states = new Map();
  let epoch = 0;
  let dailyTimer;
  let disposed = false;

  function resolveAccountList() {
    if (getAccountsOption) {
      const list = getAccountsOption();
      if (!Array.isArray(list)) return [];
      return list
        .filter((item) => item && typeof item.id === 'string' && item.id.trim())
        .map((item) => ({
          id: item.id.trim(),
          label: item.label || item.id.trim(),
          preferred: item.preferred === true,
          phase: item.phase || 'authorized',
          sessionExpired: item.sessionExpired === true,
          hasKey: item.hasKey !== false,
          cookies: normalizeCookies(item.cookies),
        }));
    }
    if (getCookiesOption) {
      const cookies = normalizeCookies(getCookiesOption());
      if (!cookies) return [];
      return [
        {
          id: DEFAULT_ACCOUNT_KEY,
          label: '当前账号',
          preferred: true,
          phase: 'authorized',
          hasKey: true,
          cookies,
        },
      ];
    }
    return [];
  }

  function getOrCreateState(accountId) {
    let state = states.get(accountId);
    if (!state) {
      state = createEmptyAccountState();
      states.set(accountId, state);
    }
    return state;
  }

  function preferredOf(list) {
    if (list.length === 0) return undefined;
    return list.find((a) => a.preferred) || list[0];
  }

  function decorateActivity(account, state, activity) {
    const claimed = activity.claimed;
    const claiming = state.claimingIds.has(activity.id);
    const needsRealName = Boolean((activity.needsRealName || state.realNameRequired) && claimed !== true);
    const canClaim = Boolean(
      account.cookies &&
        activity.hasResource &&
        activity.eligible &&
        !needsRealName &&
        claimed === false &&
        !claiming,
    );
    return {
      ...activity,
      needsRealName,
      realNameHint: needsRealName
        ? (state.realNameHint || REAL_NAME_REQUIRED_MESSAGE)
        : undefined,
      canClaim,
      claiming,
    };
  }

  function effectiveScnetMaxBalance(state) {
    if (state.exhaustedOverride) return 0;
    return modelFreeBalance(state.credits, DEFAULT_MODEL_ID);
  }

  function buildAccountSnapshot(account) {
    const state = states.get(account.id) || createEmptyAccountState();
    const decorated = state.activities.map((a) => decorateActivity(account, state, a));
    const claimableCount = decorated.filter((a) => a.canClaim).length;
    const claimedCount = decorated.filter((a) => a.hasResource && a.claimed === true).length;
    const scnetBal = effectiveScnetMaxBalance(state);
    const earliest =
      scnetBal !== undefined && scnetBal > 0
        ? earliestModelExpiry(state.credits, DEFAULT_MODEL_ID)
        : { ms: Infinity, expireTime: undefined };
    const usable = Boolean(
      account.hasKey &&
        account.phase !== 'expired' &&
        (account.cookies || account.sessionExpired === true),
    );
    const realNameActivity = decorated.find((a) => a.needsRealName);
    const needsRealName = Boolean(state.realNameRequired || realNameActivity);
    const realNameHint = needsRealName
      ? (state.realNameHint || REAL_NAME_REQUIRED_MESSAGE)
      : undefined;
    return {
      accountId: account.id,
      label: account.label,
      preferred: account.preferred,
      available: Boolean(account.cookies),
      hasKey: account.hasKey,
      sessionExpired: account.sessionExpired === true,
      usable,
      checkedAt: state.checkedAt,
      checkedDay: state.checkedDay,
      error: state.error,
      reason: state.reason,
      activities: decorated,
      claimableCount,
      claimedCount,
      needsRealName,
      realNameHint,
      credits: state.credits
        ? {
            ...state.credits,
            scnetMaxBalance: scnetBal ?? state.credits.scnetMaxBalance,
          }
        : null,
      creditsError: state.creditsError,
      scnetMaxBalance: scnetBal,
      earliestExpireTime: earliest.expireTime,
      earliestExpiryMs: Number.isFinite(earliest.ms) ? earliest.ms : undefined,
      lastClaim: state.lastClaim,
    };
  }

  let accountRoutingMode = normalizeAccountRoutingMode(options.accountRoutingMode);
  let keepalive = normalizeKeepalive(options.keepalive);

  function computeRouting(accountSnapshots, preferredAccountId, excludeIds) {
    const decision = selectAccountForScnetMax({
      mode: accountRoutingMode,
      preferredAccountId,
      excludeIds,
      accountStates: accountSnapshots.map((s) => ({
        id: s.accountId,
        label: s.label,
        usable: s.usable,
        scnetMaxBalance: s.scnetMaxBalance,
        earliestExpiryMs: s.earliestExpiryMs,
        earliestExpireTime: s.earliestExpireTime,
      })),
    });
    return {
      mode: decision.mode || accountRoutingMode,
      preferredAccountId,
      selectedAccountId: decision.selected?.id ?? null,
      selectedLabel: decision.selected?.label,
      reason: decision.reason,
      failover: decision.failover,
      scnetMaxBalance: decision.selected?.scnetMaxBalance,
      earliestExpireTime: decision.selected?.earliestExpireTime,
    };
  }

  function snapshot() {
    const list = resolveAccountList();
    const today = shanghaiDateKey(nowFn());
    const pref = preferredOf(list);
    const accountSnapshots = list.map(buildAccountSnapshot);
    const prefSnap = pref
      ? accountSnapshots.find((s) => s.accountId === pref.id) || accountSnapshots[0]
      : undefined;

    const totalClaimableCount = accountSnapshots.reduce((sum, s) => sum + s.claimableCount, 0);
    const totalClaimedCount = accountSnapshots.reduce((sum, s) => sum + s.claimedCount, 0);
    const totalScnetMaxBalance = accountSnapshots.reduce(
      (sum, s) => sum + (typeof s.scnetMaxBalance === 'number' ? s.scnetMaxBalance : 0),
      0,
    );
    const totalNeedsRealName = accountSnapshots.filter((s) => s.needsRealName).length;
    const routing = computeRouting(accountSnapshots, pref?.id);

    return {
      available: list.some((a) => Boolean(a.cookies)),
      autoClaim,
      accountRoutingMode,
      checkedAt: prefSnap?.checkedAt,
      checkedDay: prefSnap?.checkedDay,
      today,
      error: prefSnap?.error,
      reason: prefSnap?.reason || (list.length === 0 ? 'no-session' : undefined),
      activities: prefSnap?.activities || [],
      claimableCount: prefSnap?.claimableCount || 0,
      claimedCount: prefSnap?.claimedCount || 0,
      totalClaimableCount,
      totalClaimedCount,
      totalScnetMaxBalance,
      totalNeedsRealName,
      needsRealName: totalNeedsRealName > 0,
      realNameHint: accountSnapshots.find((s) => s.needsRealName)?.realNameHint,
      credits: prefSnap?.credits ?? null,
      creditsError: prefSnap?.creditsError,
      lastClaim: prefSnap?.lastClaim,
      accounts: accountSnapshots,
      routing,
      consoleUrl: FREE_CREDIT_CONSOLE_URL,
      keepalive: { ...keepalive },
    };
  }

  function scheduleDaily() {
    if (!enableTimer || disposed) return;
    if (dailyTimer) {
      clearTimeout(dailyTimer);
      dailyTimer = undefined;
    }
    const delay = msUntilNextShanghaiMidnight(nowFn());
    dailyTimer = setTimeout(() => {
      dailyTimer = undefined;
      if (disposed) return;
      if (resolveAccountList().some((a) => Boolean(a.cookies))) {
        void refresh({ autoClaimIfEnabled: true }).catch(() => {});
      }
      scheduleDaily();
    }, delay);
    dailyTimer.unref?.();
  }

  async function refreshCreditsOnly(account, state, startedEpoch, signal) {
    const creditRes = await fetchFreeCreditStatistics({ cookies: account.cookies, signal });
    if (startedEpoch !== epoch || disposed) return;
    if (creditRes.ok) {
      state.credits = creditRes.credits;
      state.creditsError = undefined;
      state.exhaustedOverride = false;
    } else if (creditRes.reason !== 'expired' && creditRes.reason !== 'no-session') {
      state.creditsError = creditRes.error;
    }
  }

  async function claimOneForAccount(account, activityId, signal) {
    const id = cleanText(activityId);
    if (!id) {
      return { ok: false, outcome: 'invalid', accountId: account.id, error: '缺少活动 ID', benefits: snapshot() };
    }
    if (!account.cookies) {
      return {
        ok: false,
        outcome: 'failed',
        accountId: account.id,
        reason: 'no-session',
        error: '需要免客户端登录（短信登录）后才能在插件内领取活动福利',
        benefits: snapshot(),
      };
    }
    const state = getOrCreateState(account.id);
    if (state.claimingIds.has(id)) {
      return { ok: false, outcome: 'busy', accountId: account.id, error: '该活动正在领取中，请稍候', benefits: snapshot() };
    }

    const startedEpoch = epoch;
    state.claimingIds.add(id);
    try {
      const res = await claimActivityOnce({ cookies: account.cookies, activityId: id, signal });
      if (startedEpoch !== epoch || disposed) {
        return {
          ok: false,
          outcome: 'cancelled',
          accountId: account.id,
          error: '登录状态已变更，本次领取已取消',
          benefits: snapshot(),
        };
      }
      const target = state.activities.find((a) => a.id === id);
      const title = target?.title || id;
      const at = new Date(nowFn()).toISOString();

      if (res.ok) {
        if (target) {
          target.claimed = true;
          target.statusError = undefined;
          target.needsRealName = false;
        }
        state.error = undefined;
        state.reason = undefined;
        state.exhaustedOverride = false;
        state.realNameRequired = false;
        state.realNameHint = undefined;
        state.lastClaim = { activityId: id, title, ok: true, outcome: 'claimed', at };
        logger.info(`活动福利领取成功（${account.label}）：${title}（${id}）`);
        await refreshCreditsOnly(account, state, startedEpoch, signal);
        return {
          ok: true,
          outcome: 'claimed',
          accountId: account.id,
          label: account.label,
          activityId: id,
          title,
          benefits: snapshot(),
        };
      }

      if (res.reason === 'expired') {
        state.reason = 'expired';
        state.error = res.error;
      }
      if (target && res.claimed === false) {
        target.claimed = false;
      }
      const realNameRequired = res.outcome === 'real-name-required' || res.reason === 'real-name-required';
      if (realNameRequired) {
        state.realNameRequired = true;
        state.realNameHint = res.error || REAL_NAME_REQUIRED_MESSAGE;
        if (target) {
          target.needsRealName = true;
          target.eligibilityReason = res.error || REAL_NAME_REQUIRED_MESSAGE;
        }
      }
      state.lastClaim = {
        activityId: id,
        title,
        ok: false,
        outcome: res.outcome,
        reason: res.reason,
        error: res.error,
        platformMessage: res.platformMessage,
        at,
      };
      if (realNameRequired) {
        logger.info(`活动福利领取需要实名认证（${account.label} / ${title}）：${res.error || REAL_NAME_REQUIRED_MESSAGE}`);
      } else {
        logger.warn(`活动福利领取未完成（${account.label} / ${title}）：${res.error || res.outcome}`);
      }
      return {
        ok: false,
        outcome: res.outcome,
        reason: res.reason,
        accountId: account.id,
        label: account.label,
        activityId: id,
        title,
        error: res.error,
        platformMessage: res.platformMessage,
        benefits: snapshot(),
      };
    } finally {
      state.claimingIds.delete(id);
    }
  }

  async function refreshAccount(account, { autoClaimIfEnabled = false, signal } = {}) {
    const state = getOrCreateState(account.id);
    if (!account.cookies) {
      state.activities = [];
      state.credits = null;
      state.creditsError = undefined;
      state.reason = 'no-session';
      state.error = undefined;
      state.checkedAt = new Date(nowFn()).toISOString();
      state.checkedDay = shanghaiDateKey(nowFn());
      return { ok: false, accountId: account.id, reason: 'no-session', autoClaimed: [] };
    }
    if (state.inflightRefresh) return state.inflightRefresh;

    const startedEpoch = epoch;
    state.inflightRefresh = (async () => {
      try {
        const [listRes, creditRes] = await Promise.all([
          fetchPublishedActivities({ cookies: account.cookies, signal }),
          fetchFreeCreditStatistics({ cookies: account.cookies, signal }),
        ]);
        if (startedEpoch !== epoch || disposed) {
          return { ok: false, accountId: account.id, reason: 'cancelled', autoClaimed: [] };
        }

        if (creditRes.ok) {
          state.credits = creditRes.credits;
          state.creditsError = undefined;
          state.exhaustedOverride = false;
        } else if (creditRes.reason === 'expired') {
          state.credits = null;
          state.creditsError = undefined;
        } else {
          state.creditsError = creditRes.error;
        }

        if (!listRes.ok) {
          state.reason = listRes.reason;
          state.error = listRes.error;
          if (listRes.reason === 'expired') {
            state.activities = [];
            state.credits = null;
          }
          state.checkedAt = new Date(nowFn()).toISOString();
          state.checkedDay = shanghaiDateKey(nowFn());
          return { ok: false, accountId: account.id, reason: listRes.reason, error: listRes.error, autoClaimed: [] };
        }

        const resourceIds = listRes.activities.filter((a) => a.hasResource).map((a) => a.id);
        const statusRes = await fetchRedeemStatusBatch({
          cookies: account.cookies,
          activityIds: resourceIds,
          signal,
        });
        if (startedEpoch !== epoch || disposed) {
          return { ok: false, accountId: account.id, reason: 'cancelled', autoClaimed: [] };
        }
        if (!statusRes.ok) {
          state.reason = statusRes.reason;
          state.error = statusRes.error;
          if (statusRes.reason === 'expired') {
            state.activities = [];
            state.credits = null;
          }
          state.checkedAt = new Date(nowFn()).toISOString();
          state.checkedDay = shanghaiDateKey(nowFn());
          return { ok: false, accountId: account.id, reason: statusRes.reason, error: statusRes.error, autoClaimed: [] };
        }

        state.activities = listRes.activities.map((activity) => ({
          ...activity,
          claimed: activity.hasResource ? statusRes.statuses.get(activity.id) : undefined,
          statusError: activity.hasResource ? statusRes.errors.get(activity.id) : undefined,
        }));
        // 每次刷新都按平台最新资格重新判断，实名认证完成后即可恢复正常领取。
        state.realNameRequired = false;
        state.realNameHint = undefined;
        state.reason = undefined;
        state.error = undefined;
        state.checkedAt = new Date(nowFn()).toISOString();
        state.checkedDay = shanghaiDateKey(nowFn());

        const autoClaimed = [];
        if (autoClaimIfEnabled && autoClaim) {
          const targets = state.activities.filter(
            (a) => a.hasResource && a.eligible && !a.needsRealName && a.claimed === false,
          );
          for (const target of targets) {
            if (startedEpoch !== epoch || disposed) break;
            const r = await claimOneForAccount(account, target.id, signal);
            autoClaimed.push({
              accountId: account.id,
              label: account.label,
              activityId: target.id,
              title: target.title,
              ok: r.ok,
              outcome: r.outcome,
              reason: r.reason,
              error: r.error,
            });
            // 实名认证是账号级前置条件，命中后本轮不再尝试该账号的其它活动。
            if (r.outcome === 'real-name-required') break;
          }
        }

        return { ok: true, accountId: account.id, autoClaimed };
      } finally {
        state.inflightRefresh = undefined;
      }
    })();

    return state.inflightRefresh;
  }

  /**
   * 刷新活动列表、领取状态与免费额度统计。
   * 传 `accountId` 时只刷新该账号；不传时并发刷新全部已登录账号。
   */
  async function refresh({ autoClaimIfEnabled = false, accountId, signal } = {}) {
    const list = resolveAccountList();
    // 清理已移除账号的残留缓存。
    const validSet = new Set(list.map((a) => a.id));
    for (const key of states.keys()) {
      if (!validSet.has(key)) states.delete(key);
    }

    if (list.length === 0) {
      return { ok: false, reason: 'no-session', autoClaimed: [], benefits: snapshot() };
    }

    const targets = cleanText(accountId)
      ? list.filter((a) => a.id === cleanText(accountId))
      : list;
    if (targets.length === 0) {
      return { ok: false, reason: 'not-found', error: '未找到指定账号', autoClaimed: [], benefits: snapshot() };
    }

    const results = await Promise.all(
      targets.map((account) => refreshAccount(account, { autoClaimIfEnabled, signal })),
    );
    const anyOk = results.some((r) => r.ok);
    const firstErr = results.find((r) => !r.ok)?.error;
    const firstReason = results.find((r) => !r.ok)?.reason;
    const autoClaimed = results.flatMap((r) => r.autoClaimed || []);

    return {
      ok: anyOk,
      ...(anyOk ? {} : { reason: firstReason, error: firstErr }),
      autoClaimed,
      benefits: snapshot(),
    };
  }

  /**
   * 领取活动福利：
   *   - 传 `accountId` + `activityId`：领取指定账号的指定活动；
   *   - 仅传 `accountId`：刷新并领取该账号全部可领活动；
   *   - 传 `activityId` 但省略 `accountId`：兼容旧调用，领取首选账号的指定活动；
   *   - 两者均省略：一键刷新并领取**全部已登录账号**的可领每日活动！
   */
  async function claim(activityId, signal, accountId) {
    const list = resolveAccountList();
    if (list.length === 0) {
      return {
        ok: false,
        outcome: 'failed',
        reason: 'no-session',
        error: '需要免客户端登录（短信登录）后才能在插件内领取活动福利',
        results: [],
        benefits: snapshot(),
      };
    }

    const cleanActId = cleanText(activityId);
    const cleanAccId = cleanText(accountId);

    if (cleanActId) {
      const targetAccount = cleanAccId ? list.find((a) => a.id === cleanAccId) : preferredOf(list);
      if (!targetAccount) {
        return { ok: false, outcome: 'invalid', error: '未找到指定账号', benefits: snapshot() };
      }
      const state = getOrCreateState(targetAccount.id);
      if (!state.checkedAt && targetAccount.cookies) {
        await refreshAccount(targetAccount, { autoClaimIfEnabled: false, signal }).catch(() => {});
      }
      return claimOneForAccount(targetAccount, cleanActId, signal);
    }

    // 未指定 activityId：按指定账号或全部账号批量领取
    const targetAccounts = cleanAccId ? list.filter((a) => a.id === cleanAccId) : list;
    if (targetAccounts.length === 0) {
      return { ok: false, outcome: 'invalid', error: '未找到指定账号', results: [], benefits: snapshot() };
    }

    await Promise.all(
      targetAccounts.map((acc) => refreshAccount(acc, { autoClaimIfEnabled: false, signal }).catch(() => {})),
    );

    const results = [];
    for (const acc of targetAccounts) {
      const state = getOrCreateState(acc.id);
      const claimable = state.activities.filter((a) => a.hasResource && a.eligible && a.claimed === false);
      for (const act of claimable) {
        const r = await claimOneForAccount(acc, act.id, signal);
        results.push({
          accountId: acc.id,
          label: acc.label,
          activityId: act.id,
          title: act.title,
          ok: r.ok,
          outcome: r.outcome,
          error: r.error,
        });
      }
    }

    if (results.length === 0) {
      return {
        ok: true,
        outcome: 'nothing-to-claim',
        results: [],
        benefits: snapshot(),
      };
    }

    const allOk = results.every((r) => r.ok);
    const firstErr = results.find((r) => !r.ok)?.error;
    return {
      ok: allOk,
      outcome: allOk ? 'claimed' : 'partial-or-failed',
      error: firstErr,
      results,
      benefits: snapshot(),
    };
  }

  function isStateStale(state, now, today, { maxAgeMs, zeroRecheckMs }) {
    const checkedMs = state.checkedAt ? Date.parse(state.checkedAt) : NaN;
    const ageMs = Number.isFinite(checkedMs) ? now - checkedMs : Infinity;
    const bal = effectiveScnetMaxBalance(state);
    const isZero = bal !== undefined && bal <= 0;
    return (
      state.credits === null ||
      state.checkedDay !== today ||
      ageMs > maxAgeMs ||
      (isZero && ageMs > zeroRecheckMs)
    );
  }

  /**
   * 兼容旧单账号调用方：刷新首选账号余量并返回快照。
   */
  async function ensureCreditsFresh({ maxAgeMs = 60_000, zeroRecheckMs = 5_000, signal } = {}) {
    const list = resolveAccountList();
    const pref = preferredOf(list);
    if (!pref?.cookies) return snapshot();
    const state = getOrCreateState(pref.id);
    const now = nowFn();
    const today = shanghaiDateKey(now);
    if (isStateStale(state, now, today, { maxAgeMs, zeroRecheckMs })) {
      await refreshAccount(pref, { autoClaimIfEnabled: false, signal }).catch(() => {});
    }
    return snapshot();
  }

  /**
   * 为 `SCNet-Max` 请求做智能选号（首选优先；首选余量 <= 0 时自动刷新备用账号并选最快到期账号）。
   *
   * 性能保证：
   *   - 首选账号缓存新鲜且有余量时，零网络开销直接返回；
   *   - 仅当首选账号余量 <= 0（或被排除）时，才并发刷新尚未新鲜的备用账号，确保选号准确；
   *   - 「最快到期优先」不做首选短路：并发刷新全部候选账号后再比较到期时间，保证选号准确。
   */
  async function resolveRouteForScnetMax({
    maxAgeMs = 60_000,
    zeroRecheckMs = 5_000,
    excludeIds,
    signal,
  } = {}) {
    const list = resolveAccountList();
    if (list.length === 0) {
      return {
        mode: accountRoutingMode,
        selectedAccountId: null,
        reason: 'no-usable-account',
        failover: false,
        snapshot: snapshot(),
      };
    }

    const excluded = new Set(excludeIds || []);
    const now = nowFn();
    const today = shanghaiDateKey(now);
    const pref = preferredOf(list);

    // 1. 「首选优先」先检查首选账号；「最快到期优先」则跳过此短路并比较所有账号。
    if (
      accountRoutingMode === ACCOUNT_ROUTING_MODES.PREFERRED_FIRST &&
      pref &&
      !excluded.has(pref.id) &&
      pref.cookies &&
      pref.hasKey &&
      pref.phase !== 'expired'
    ) {
      const prefState = getOrCreateState(pref.id);
      if (isStateStale(prefState, now, today, { maxAgeMs, zeroRecheckMs })) {
        await refreshAccount(pref, { autoClaimIfEnabled: false, signal }).catch(() => {});
      }
      const prefBal = effectiveScnetMaxBalance(prefState);
      if (typeof prefBal === 'number' && prefBal > 0 && prefState.reason !== 'expired') {
        const snap = snapshot();
        const routing = computeRouting(snap.accounts, pref.id, excluded);
        return { ...routing, snapshot: snap };
      }
    }

    // 2. 首选账号余量 <= 0 或不可用：并发刷新其余候选账号，选出最快到期的可用账号
    const candidates = list.filter(
      (acc) =>
        (accountRoutingMode === ACCOUNT_ROUTING_MODES.EARLIEST_EXPIRY_FIRST || acc.id !== pref?.id) &&
        !excluded.has(acc.id) &&
        acc.cookies &&
        acc.hasKey &&
        acc.phase !== 'expired',
    );
    const staleCandidates = candidates.filter((acc) => {
      const st = getOrCreateState(acc.id);
      return isStateStale(st, now, today, { maxAgeMs, zeroRecheckMs });
    });
    if (staleCandidates.length > 0) {
      await Promise.all(
        staleCandidates.map((acc) => refreshAccount(acc, { autoClaimIfEnabled: false, signal }).catch(() => {})),
      );
    }

    const snap = snapshot();
    const routing = computeRouting(snap.accounts, pref?.id, excluded);
    return { ...routing, snapshot: snap };
  }

  /** 当源端对某账号返回配额/余额不足时，立即在内存将其 SCNet-Max 余量标为 0，便于立刻切号。 */
  function markAccountExhausted(accountId) {
    const id = cleanText(accountId);
    if (!id) return;
    const state = getOrCreateState(id);
    state.exhaustedOverride = true;
    if (state.credits) {
      state.credits = {
        ...state.credits,
        scnetMaxBalance: 0,
        earliestScnetMaxExpireTime: undefined,
        earliestScnetMaxExpiryMs: undefined,
      };
    }
  }

  function setAutoClaim(next) {
    autoClaim = Boolean(next);
    return autoClaim;
  }

  function setAccountRoutingMode(next) {
    accountRoutingMode = normalizeAccountRoutingMode(next);
    return accountRoutingMode;
  }

  function setKeepalive(next) {
    keepalive = normalizeKeepalive(next);
    return keepalive;
  }

  function pruneAccounts(validIds) {
    const allowed = new Set(Array.isArray(validIds) ? validIds : []);
    for (const key of states.keys()) {
      if (!allowed.has(key)) states.delete(key);
    }
  }

  function clear() {
    epoch += 1;
    states.clear();
  }

  function dispose() {
    disposed = true;
    epoch += 1;
    if (dailyTimer) {
      clearTimeout(dailyTimer);
      dailyTimer = undefined;
    }
  }

  scheduleDaily();

  return {
    snapshot,
    refresh,
    ensureCreditsFresh,
    resolveRouteForScnetMax,
    markAccountExhausted,
    claim,
    setAutoClaim,
    setAccountRoutingMode,
    setKeepalive,
    get accountRoutingMode() {
      return accountRoutingMode;
    },
    get keepalive() {
      return keepalive;
    },
    get autoClaim() {
      return autoClaim;
    },
    pruneAccounts,
    clear,
    dispose,
  };
}
