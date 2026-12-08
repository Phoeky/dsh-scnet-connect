/**
 * SCNet 活动福利与每日免费 Tokens 领取
 * ------------------------------------------------------------------
 * 2026-12-08 起 SCNet 将 SCNet-Max 免费政策调整为「每日免费领 3000 万 Tokens」
 * （领取后 7 天内有效）。本模块对接 SCNet 平台（www.scnet.cn/acx）的活动福利与
 * 免费额度统计接口，供插件设置页展示与一键领取（并支持可选的每日自动领取）：
 *
 *   1. `POST /acx/operation/market/activity/published/list`
 *      列出已启用的客户端活动（`activityType: 'clientActivity'`, `status: 'enable'`）。
 *   2. `POST /acx/market/coupon/redeem-status`
 *      查询单个/批量活动今日是否已领取（`status === 20` 已领，`status === 0` 未领）。
 *   3. `POST /acx/market/coupon/claim-and-redeem`
 *      领取并兑换活动福利，随后立刻复查 `redeem-status` 确认最终到账状态。
 *   4. `GET /acx/user/customer/group/curuser-group-list` +
 *      `POST /acx/charge/account/llmapi/resource/list/statistics`
 *      查询当前账号剩余免费 Tokens 与生效中的额度包明细。
 *
 * 鉴权说明：上述接口均为平台会话接口，需免客户端登录持有的平台 Cookie（`jsessionid` + `Token`）。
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
 *
 * 区分：
 *   - `expired`：HTTP 401 或平台 code=401（会话过期）
 *   - `rejected`：平台返回明确业务错误码（带平台原话 `message`）
 *   - `invalid-response`：非 JSON 或缺少 code 字段
 *   - `network`：网络异常 / 超时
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
    if (result.status !== 200 || !payload || typeof payload !== 'object' || payload.code === undefined || payload.code === null) {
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
    eligible: record.eligible === true,
    eligibilityReason: cleanText(record.eligibilityReason),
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
 * 当免费余量 <= 0 或上游报额度不足时，生成面向用户的中文领取提示。
 *
 * @param {ReturnType<ReturnType<typeof createBenefitsManager>['snapshot']> | undefined} snap
 */
export function formatZeroCreditMessage(snap) {
  if (!snap || !snap.available) {
    return 'SCNet-Max 当前免费额度不足，请前往「设置 → SCNet Connect」完成免客户端登录后领取每日免费 3000 万 Tokens，再重新发送。';
  }
  if (snap.claimableCount > 0) {
    return 'SCNet-Max 当前免费余量为 0，请前往「设置 → SCNet Connect」点击「立即领取」每日免费 3000 万 Tokens 后再使用。';
  }
  if (snap.claimedCount > 0) {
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

/** 判断上游或 DSH 错误是否属于免费额度/余额耗尽。 */
export function isQuotaFailure(failureOrError) {
  if (!failureOrError) return false;
  const code = String(failureOrError.code || failureOrError.failure?.code || '').toUpperCase();
  if (
    code === 'QUOTA' ||
    code === 'ACCOUNT_QUOTA' ||
    code === 'QUOTA_EXCEEDED' ||
    code === 'ACCOUNT_QUOTA_EXCEEDED'
  ) {
    return true;
  }
  const status = failureOrError.status ?? failureOrError.failure?.status;
  if (status === 402) return true;
  const message = String(failureOrError.message || failureOrError.failure?.message || '');
  return /insufficient[\s_-]*(?:balance|quota|credit|fund)|quota[\s_-]*exceeded|out of credit|payment required|arrears|余额不足|欠费|免费额度已用尽|额度不足|无可用额度/i.test(
    message,
  );
}

/**
 * 拉取全部启用中的客户端活动列表（分页聚合）。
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
 *
 * @param {{ cookies: any, activityIds: string[], signal?: AbortSignal }} options
 * @returns {Promise<{ ok: true, statuses: Map<string, boolean>, errors: Map<string, string> } | { ok: false, reason: string, error: string }>}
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
      // 非鉴权失败时退回逐条查询，避免单个接口抖动阻断全部活动。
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
 *
 * 与官方客户端一致的确认语义：
 *   1. 复查 `claimed === true` → 视为领取成功（即便前面刚超时或已被并发领过）；
 *   2. 领取接口明确业务拒绝且复查 `claimed === false` → 返回平台原始拒绝文案；
 *   3. 其它情况（如复查网络失败）→ 返回 `unconfirmed`，提示用户稍后刷新确认。
 *
 * @param {{ cookies: any, activityId: string, signal?: AbortSignal }} options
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
    error: claimRes.ok ? '领取请求已提交，但暂未确认到账，请稍后刷新查看' : claimRes.error || '领取结果待确认，请稍后刷新查看',
  };
}

/**
 * 查询当前账号的免费 Tokens 额度统计。
 *
 * @param {{ cookies: any, signal?: AbortSignal }} options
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
  const accountId = leader?.accountId !== undefined && leader?.accountId !== null ? String(leader.accountId).trim() : '';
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
  if (totalBalance === undefined || totalPurchaseCount === undefined || totalUsed === undefined || !Array.isArray(data?.list)) {
    return { ok: false, reason: 'invalid-response', error: '免费额度统计数据格式异常' };
  }

  const activeList = [];
  for (const item of data.list) {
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

  return {
    ok: true,
    credits: {
      totalBalance,
      totalPurchaseCount,
      totalUsed,
      scnetMaxBalance,
      activeList,
      totalRecords: data.list.length,
    },
  };
}

/**
 * 活动福利状态管理器（内存态 + 并发合并 + 跨日自动刷新/自动领取）。
 *
 * `snapshot()` 始终同步返回，确保 `/status` 路由不会被平台网络延迟阻塞。
 *
 * @param {{
 *   getCookies: () => any,
 *   autoClaim?: boolean,
 *   logger?: { info: (m: string) => void, warn: (m: string) => void },
 *   now?: () => number,
 *   enableTimer?: boolean,
 * }} options
 */
export function createBenefitsManager(options = {}) {
  const getCookies = typeof options.getCookies === 'function' ? options.getCookies : () => undefined;
  const logger = options.logger ?? { info() {}, warn() {} };
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const enableTimer = options.enableTimer !== false;

  let autoClaim = options.autoClaim === true;
  let activities = [];
  let credits = null;
  let creditsError;
  let checkedAt;
  let checkedDay;
  let error;
  let reason;
  let lastClaim;
  let inflightRefresh;
  const claimingIds = new Set();
  let epoch = 0;
  let dailyTimer;
  let disposed = false;

  function hasCookies() {
    return Boolean(normalizeCookies(getCookies()));
  }

  function decorateActivity(activity) {
    const claimed = activity.claimed;
    const canClaim = Boolean(
      hasCookies() &&
        activity.hasResource &&
        activity.eligible &&
        claimed === false &&
        !claimingIds.has(activity.id),
    );
    return {
      ...activity,
      canClaim,
      claiming: claimingIds.has(activity.id),
    };
  }

  function snapshot() {
    const decorated = activities.map(decorateActivity);
    const claimableCount = decorated.filter((a) => a.canClaim).length;
    const claimedCount = decorated.filter((a) => a.hasResource && a.claimed === true).length;
    return {
      available: hasCookies(),
      autoClaim,
      checkedAt,
      checkedDay,
      today: shanghaiDateKey(nowFn()),
      error,
      reason,
      activities: decorated,
      claimableCount,
      claimedCount,
      credits,
      creditsError,
      lastClaim,
      consoleUrl: FREE_CREDIT_CONSOLE_URL,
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
      if (hasCookies()) {
        void refresh({ autoClaimIfEnabled: true }).catch(() => {});
      }
      scheduleDaily();
    }, delay);
    dailyTimer.unref?.();
  }

  async function refreshCreditsOnly(cookies, startedEpoch, signal) {
    const creditRes = await fetchFreeCreditStatistics({ cookies, signal });
    if (startedEpoch !== epoch || disposed) return;
    if (creditRes.ok) {
      credits = creditRes.credits;
      creditsError = undefined;
    } else if (creditRes.reason !== 'expired' && creditRes.reason !== 'no-session') {
      creditsError = creditRes.error;
    }
  }

  async function claimOneInternal(activityId, signal) {
    const id = cleanText(activityId);
    if (!id) {
      return { ok: false, outcome: 'invalid', error: '缺少活动 ID', benefits: snapshot() };
    }
    const cookies = normalizeCookies(getCookies());
    if (!cookies) {
      reason = 'no-session';
      error = '需要免客户端登录（短信登录）后才能在插件内领取活动福利';
      return { ok: false, outcome: 'failed', reason, error, benefits: snapshot() };
    }
    if (claimingIds.has(id)) {
      return { ok: false, outcome: 'busy', error: '该活动正在领取中，请稍候', benefits: snapshot() };
    }

    const startedEpoch = epoch;
    claimingIds.add(id);
    try {
      const res = await claimActivityOnce({ cookies, activityId: id, signal });
      if (startedEpoch !== epoch || disposed) {
        return { ok: false, outcome: 'cancelled', error: '登录状态已变更，本次领取已取消', benefits: snapshot() };
      }
      const target = activities.find((a) => a.id === id);
      const title = target?.title || id;
      const at = new Date(nowFn()).toISOString();

      if (res.ok) {
        if (target) {
          target.claimed = true;
          target.statusError = undefined;
        }
        error = undefined;
        reason = undefined;
        lastClaim = { activityId: id, title, ok: true, outcome: 'claimed', at };
        logger.info(`活动福利领取成功：${title}（${id}）`);
        // 领取后顺便刷新一次免费额度统计，让界面立刻看到到账的 3000 万 Tokens。
        await refreshCreditsOnly(cookies, startedEpoch, signal);
        return { ok: true, outcome: 'claimed', activityId: id, title, benefits: snapshot() };
      }

      if (res.reason === 'expired') {
        reason = 'expired';
        error = res.error;
      }
      if (target && res.claimed === false) {
        target.claimed = false;
      }
      lastClaim = {
        activityId: id,
        title,
        ok: false,
        outcome: res.outcome,
        error: res.error,
        at,
      };
      logger.warn(`活动福利领取未完成（${title}）：${res.error || res.outcome}`);
      return {
        ok: false,
        outcome: res.outcome,
        reason: res.reason,
        activityId: id,
        title,
        error: res.error,
        benefits: snapshot(),
      };
    } finally {
      claimingIds.delete(id);
    }
  }

  /**
   * 刷新活动列表、领取状态与免费额度统计。
   *
   * @param {{ autoClaimIfEnabled?: boolean, signal?: AbortSignal }} [opts]
   */
  async function refresh({ autoClaimIfEnabled = false, signal } = {}) {
    const cookies = normalizeCookies(getCookies());
    if (!cookies) {
      activities = [];
      credits = null;
      creditsError = undefined;
      reason = 'no-session';
      error = undefined;
      checkedAt = new Date(nowFn()).toISOString();
      checkedDay = shanghaiDateKey(nowFn());
      return { ok: false, reason: 'no-session', benefits: snapshot() };
    }

    if (inflightRefresh) return inflightRefresh;
    const startedEpoch = epoch;

    inflightRefresh = (async () => {
      try {
        const [listRes, creditRes] = await Promise.all([
          fetchPublishedActivities({ cookies, signal }),
          fetchFreeCreditStatistics({ cookies, signal }),
        ]);
        if (startedEpoch !== epoch || disposed) {
          return { ok: false, reason: 'cancelled', benefits: snapshot() };
        }

        if (creditRes.ok) {
          credits = creditRes.credits;
          creditsError = undefined;
        } else if (creditRes.reason === 'expired') {
          credits = null;
          creditsError = undefined;
        } else {
          creditsError = creditRes.error;
        }

        if (!listRes.ok) {
          reason = listRes.reason;
          error = listRes.error;
          if (listRes.reason === 'expired') {
            activities = [];
            credits = null;
          }
          checkedAt = new Date(nowFn()).toISOString();
          checkedDay = shanghaiDateKey(nowFn());
          return { ok: false, reason: listRes.reason, error: listRes.error, benefits: snapshot() };
        }

        const resourceIds = listRes.activities.filter((a) => a.hasResource).map((a) => a.id);
        const statusRes = await fetchRedeemStatusBatch({ cookies, activityIds: resourceIds, signal });
        if (startedEpoch !== epoch || disposed) {
          return { ok: false, reason: 'cancelled', benefits: snapshot() };
        }
        if (!statusRes.ok) {
          reason = statusRes.reason;
          error = statusRes.error;
          if (statusRes.reason === 'expired') {
            activities = [];
            credits = null;
          }
          checkedAt = new Date(nowFn()).toISOString();
          checkedDay = shanghaiDateKey(nowFn());
          return { ok: false, reason: statusRes.reason, error: statusRes.error, benefits: snapshot() };
        }

        activities = listRes.activities.map((activity) => ({
          ...activity,
          claimed: activity.hasResource ? statusRes.statuses.get(activity.id) : undefined,
          statusError: activity.hasResource ? statusRes.errors.get(activity.id) : undefined,
        }));
        reason = undefined;
        error = undefined;
        checkedAt = new Date(nowFn()).toISOString();
        checkedDay = shanghaiDateKey(nowFn());

        let autoClaimed = [];
        if (autoClaimIfEnabled && autoClaim) {
          const targets = activities.filter((a) => a.hasResource && a.eligible && a.claimed === false);
          for (const target of targets) {
            if (startedEpoch !== epoch || disposed) break;
            const r = await claimOneInternal(target.id, signal);
            autoClaimed.push({ activityId: target.id, title: target.title, ok: r.ok, outcome: r.outcome, error: r.error });
          }
        }

        return { ok: true, autoClaimed, benefits: snapshot() };
      } finally {
        inflightRefresh = undefined;
      }
    })();

    return inflightRefresh;
  }

  /**
   * 领取指定活动；省略 `activityId` 时，先确保列表新鲜，再领取所有当前可领活动。
   */
  async function claim(activityId, signal) {
    if (cleanText(activityId)) {
      // 如果还没拉过活动列表，先拉一次拿到标题等上下文（失败也不影响直接按 ID 领取）。
      if (!checkedAt && hasCookies()) {
        await refresh({ autoClaimIfEnabled: false, signal }).catch(() => {});
      }
      return claimOneInternal(activityId, signal);
    }

    const refreshed = await refresh({ autoClaimIfEnabled: false, signal });
    if (!refreshed.ok) {
      return {
        ok: false,
        outcome: 'failed',
        reason: refreshed.reason,
        error: refreshed.error || '无法加载活动列表',
        results: [],
        benefits: snapshot(),
      };
    }

    const targets = activities.filter((a) => a.hasResource && a.eligible && a.claimed === false);
    if (targets.length === 0) {
      return {
        ok: true,
        outcome: 'nothing-to-claim',
        results: [],
        benefits: snapshot(),
      };
    }

    const results = [];
    for (const target of targets) {
      const r = await claimOneInternal(target.id, signal);
      results.push({ activityId: target.id, title: target.title, ok: r.ok, outcome: r.outcome, error: r.error });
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

  function setAutoClaim(next) {
    autoClaim = Boolean(next);
    return autoClaim;
  }

  /**
   * 调用 SCNet-Max 前确保免费额度信息足够新鲜：
   *   - 有正余额且在 `maxAgeMs`（默认 60s）内且未跨日：直接用缓存，零网络延迟；
   *   - 缓存里余额 <= 0 且距上次查询已超 `zeroRecheckMs`（默认 5s）：重查一次，
   *     避免用户在官网/客户端刚领完额度却被旧的 0 缓存误拦；
   *   - 尚未查过或已过有效期：实时查一次（失败不抛异常，交给上层决定）。
   */
  async function ensureCreditsFresh({ maxAgeMs = 60_000, zeroRecheckMs = 5_000, signal } = {}) {
    if (!hasCookies()) return snapshot();
    const now = nowFn();
    const today = shanghaiDateKey(now);
    const checkedMs = checkedAt ? Date.parse(checkedAt) : NaN;
    const ageMs = Number.isFinite(checkedMs) ? now - checkedMs : Infinity;
    const scnetBal = modelFreeBalance(credits, DEFAULT_MODEL_ID);
    const isZero = scnetBal !== undefined && scnetBal <= 0;
    const stale =
      credits === null ||
      checkedDay !== today ||
      ageMs > maxAgeMs ||
      (isZero && ageMs > zeroRecheckMs);
    if (stale) {
      await refresh({ autoClaimIfEnabled: false, signal }).catch(() => {});
    }
    return snapshot();
  }

  function clear() {
    epoch += 1;
    inflightRefresh = undefined;
    claimingIds.clear();
    activities = [];
    credits = null;
    creditsError = undefined;
    checkedAt = undefined;
    checkedDay = undefined;
    error = undefined;
    reason = undefined;
    lastClaim = undefined;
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
    claim,
    setAutoClaim,
    get autoClaim() {
      return autoClaim;
    },
    clear,
    dispose,
  };
}
