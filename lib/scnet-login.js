/**
 * 免客户端登录（零客户端路径 · 支持多账号池）
 * ------------------------------------------------------------------
 * 目标：**不安装、不运行 SCNet 桌面客户端**也能登录一个或多个 SCNet 账号，
 * 并在设置页自由切换首选账号、或由插件在首选账号免费余量耗尽时自动切号。
 *
 * 登录方式只保留一条：**手机号 + 短信验证码**（`www.scnet.cn` 上的纯 HTTP 接口）。
 * 每个账号独立的平台会话 Cookie 与 model-service API Key 以 0600 权限落到
 * `$DSH_HOME/scnet-session.json`（version=2 多账号结构，同时保留顶层首选账号
 * 兼容投影字段，确保旧版或外部脚本无缝读取）。
 *
 * 为什么只有这一条：
 *   · 账号密码要 RSA 加密后提交，密码必须经过插件进程，收益低于风险；
 *   · 微信扫码接口对非微信客户端恒 402（见 docs/scnet-api.md §9.4），做不了。
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  PENDING_TTL_MS,
  ensureApiKey,
  logout,
  normalizeCookies,
  resolveSession,
  sessionFilePath,
  webLoginUrl,
} from './scnet-platform.js';
import { createWebLogin, mapLoginError, translatePlatformMessage } from './scnet-web-login.js';
import { maskKey } from './scnet-models.js';

/** 平台会话换来的 key 缓存 6 天；过期或被清空时自动重换。 */
const KEY_TTL_MS = 6 * 24 * 60 * 60 * 1000;

function deriveAccountId(raw, fallbackIndex = 0) {
  const fromAccount = raw?.account?.userId ?? raw?.account?.id ?? raw?.account?.accountId;
  if (fromAccount !== undefined && fromAccount !== null && String(fromAccount).trim()) {
    return String(fromAccount).trim();
  }
  if (typeof raw?.id === 'string' && raw.id.trim()) return raw.id.trim();
  return `account-${fallbackIndex + 1}`;
}

function normalizeStoredAccount(raw, fallbackIndex = 0) {
  if (!raw || typeof raw !== 'object') return undefined;
  const cookies = normalizeCookies(raw.cookies);
  if (!cookies) return undefined;
  const id = deriveAccountId(raw, fallbackIndex);
  const apiKey = typeof raw.apiKey === 'string' && raw.apiKey.startsWith('sk-') ? raw.apiKey : undefined;
  const account = raw.account && typeof raw.account === 'object' ? { ...raw.account, userId: raw.account.userId ?? id } : { userId: id };
  // 保留平台校验得到的 expired 标记；不能因为缓存里还留着旧 key
  // 就在重启后把已过期账号误显示为 authorized。
  const phase = raw.phase === 'expired' ? 'expired' : apiKey ? 'authorized' : 'failed';
  const error =
    typeof raw.error === 'string' && raw.error
      ? raw.error
      : phase === 'failed'
        ? '登录会话已存在，但还没有换取模型 Key；请点「检查登录」或重新登录一次。'
        : undefined;
  // 平台会话失效但缓存 Key 仍交给网关裁决时的软标记（重启后保持）。
  const sessionExpired = phase === 'authorized' && raw.sessionExpired === true ? true : undefined;
  return {
    id,
    cookies,
    apiKey,
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : undefined,
    account,
    obtainedAt: typeof raw.obtainedAt === 'string' ? raw.obtainedAt : undefined,
    keyedAt: typeof raw.keyedAt === 'string' ? raw.keyedAt : undefined,
    expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : undefined,
    lastValidatedAt: typeof raw.lastValidatedAt === 'string' ? raw.lastValidatedAt : undefined,
    source: 'web',
    phase,
    error,
    sessionExpired,
  };
}

/** 读取会话文件（自动兼容旧版单账号与新版 version=2 多账号结构）。 */
function readSessionStore(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return { accounts: [], preferredAccountId: undefined };

    const accounts = [];
    const seen = new Set();

    if (Array.isArray(raw.accounts)) {
      for (let i = 0; i < raw.accounts.length; i += 1) {
        const entry = normalizeStoredAccount(raw.accounts[i], i);
        if (!entry || seen.has(entry.id)) continue;
        seen.add(entry.id);
        accounts.push(entry);
      }
    } else {
      // 旧版单账号格式：无缝迁移到多账号数组。
      const single = normalizeStoredAccount(raw, 0);
      if (single) accounts.push(single);
    }

    if (accounts.length === 0) return { accounts: [], preferredAccountId: undefined };
    const preferred =
      typeof raw.preferredAccountId === 'string' && accounts.some((a) => a.id === raw.preferredAccountId)
        ? raw.preferredAccountId
        : accounts[0].id;
    return { accounts, preferredAccountId: preferred };
  } catch {
    return { accounts: [], preferredAccountId: undefined };
  }
}

/**
 * 写会话文件：先写同目录临时文件再 rename，并且**创建时**就按 0600 打开，
 * 避免出现「宽权限 + 有 key」的瞬间。
 */
function writeSessionFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const handle = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(handle, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  try {
    fs.chmodSync(tmp, 0o600);
  } catch {
    // Windows 上 chmod 只动只读位；0600 已在 open 时生效。
  }
  fs.renameSync(tmp, file);
}

/** 拿到 key 之后 6 天内不重复向平台要 key。 */
function isStale(entry) {
  if (!entry?.expiresAt) return false;
  const expires = Date.parse(entry.expiresAt);
  if (!Number.isFinite(expires)) return false;
  return expires - Date.now() < 60 * 60 * 1000;
}

/** 账号展示标签（用户名优先，其次脱敏手机号，最后 userId）。 */
export function accountDisplayLabel(entry) {
  const acc = entry?.account;
  if (acc?.userName) return acc.userName;
  if (acc?.mobile) return acc.mobile;
  return entry?.id || 'SCNet 账号';
}

/**
 * @param {{ logger?: { info: (m: string) => void, warn: (m: string) => void }, env?: Record<string, string | undefined> }} options
 */
export function createLoginManager(options = {}) {
  const file = sessionFilePath(options.env);
  const logger = options.logger ?? { info() {}, warn() {} };
  const loaded = readSessionStore(file);

  /** @type {Array<ReturnType<typeof normalizeStoredAccount>>} */
  let accounts = loaded.accounts;
  /** 首选账号 ID（用户显式指定，自动故障转移不篡改此项）。 */
  let preferredId = loaded.preferredAccountId;

  /** 当前正在进行的网页登录表单会话。 */
  let webLogin;
  let pending;
  /** 最近一次表单级错误（添加账号失败时不影响已有账号状态）。 */
  let formError;
  /** 最近一次登录失败的原始码与原文（诊断用）。 */
  let lastFailure;
  /** 按账号 ID 隔离的在飞换 key Promise。 */
  const inflightByAccount = new Map();
  /** 按账号 ID 隔离的代次（退出/删号时递增，避免旧请求回写）。 */
  let globalEpoch = 0;
  const accountEpochs = new Map();

  function getAccountEpoch(id) {
    return accountEpochs.get(id) ?? 0;
  }

  function bumpAccountEpoch(id) {
    accountEpochs.set(id, getAccountEpoch(id) + 1);
  }

  function findAccount(accountId) {
    if (typeof accountId === 'string' && accountId.trim()) {
      const id = accountId.trim();
      return accounts.find((a) => a.id === id);
    }
    return preferredAccount();
  }

  function preferredAccount() {
    if (accounts.length === 0) return undefined;
    const found = preferredId ? accounts.find((a) => a.id === preferredId) : undefined;
    return found || accounts[0];
  }

  function ensurePreferredValid() {
    if (accounts.length === 0) {
      preferredId = undefined;
      return;
    }
    if (!preferredId || !accounts.some((a) => a.id === preferredId)) {
      const authorized = accounts.find((a) => a.phase === 'authorized' && a.apiKey);
      preferredId = (authorized || accounts[0]).id;
    }
  }

  if (accounts.length > 0) {
    ensurePreferredValid();
    const pref = preferredAccount();
    logger.info(
      `已加载免客户端会话：共 ${accounts.length} 个账号，首选 ${accountDisplayLabel(pref)}（key=${
        pref?.apiKey ? maskKey(pref.apiKey) : '未获取'
      }）`,
    );
  }

  function persistStore() {
    ensurePreferredValid();
    if (accounts.length === 0) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // 删不掉不影响内存态。
      }
      return;
    }
    const pref = preferredAccount();
    // 顶层同步保留首选账号字段，确保向后兼容（如 check-login.mjs 与旧脚本）。
    writeSessionFile(file, {
      version: 2,
      preferredAccountId: preferredId,
      accounts,
      cookies: pref.cookies,
      apiKey: pref.apiKey,
      baseUrl: pref.baseUrl,
      account: pref.account,
      obtainedAt: pref.obtainedAt,
      keyedAt: pref.keyedAt,
      expiresAt: pref.expiresAt,
      source: 'web',
    });
  }

  function toPublicAccount(entry) {
    return {
      id: entry.id,
      userId: entry.account?.userId || entry.id,
      userName: entry.account?.userName,
      mobile: entry.account?.mobile,
      institution: entry.account?.institution,
      label: accountDisplayLabel(entry),
      preferred: entry.id === preferredId,
      phase: entry.phase,
      sessionExpired: entry.sessionExpired === true,
      maskedKey: entry.apiKey ? maskKey(entry.apiKey) : undefined,
      obtainedAt: entry.obtainedAt,
      keyedAt: entry.keyedAt,
      expiresAt: entry.expiresAt,
      lastValidatedAt: entry.lastValidatedAt,
      error: entry.error,
    };
  }

  function listAccounts() {
    ensurePreferredValid();
    return accounts.map(toPublicAccount);
  }

  function currentPhase() {
    if (pending) return 'pending';
    const pref = preferredAccount();
    if (!pref) return formError ? 'failed' : 'idle';
    return pref.phase;
  }

  function snapshot() {
    ensurePreferredValid();
    const pref = preferredAccount();
    return {
      phase: currentPhase(),
      source: pref?.source,
      account: pref?.account,
      preferredAccountId: preferredId,
      accounts: listAccounts(),
      maskedKey: pref?.apiKey ? maskKey(pref.apiKey) : undefined,
      obtainedAt: pref?.obtainedAt,
      keyedAt: pref?.keyedAt,
      expiresAt: pref?.expiresAt,
      lastValidatedAt: pref?.lastValidatedAt,
      pending: pending ? { startedAt: pending.startedAt, expiresAt: pending.expiresAt } : undefined,
      error: formError || pref?.error,
      /** 原始失败信息（码 + 平台原文），供诊断；不含任何凭据。 */
      lastFailure,
      loginPageUrl: webLoginUrl(),
    };
  }

  function upsertAccount(nextEntry, { makePreferred = false } = {}) {
    const idx = accounts.findIndex((a) => a.id === nextEntry.id);
    if (idx >= 0) {
      accounts[idx] = nextEntry;
    } else {
      accounts.push(nextEntry);
    }
    if (makePreferred || !preferredId || !accounts.some((a) => a.id === preferredId)) {
      preferredId = nextEntry.id;
    } else {
      const currentPref = preferredAccount();
      // 如果当前首选账号已不可用（过期/无 key），新登的有效账号顺位设为首选更符合直觉。
      if (currentPref && currentPref.id !== nextEntry.id && (!currentPref.apiKey || currentPref.phase !== 'authorized') && nextEntry.apiKey && nextEntry.phase === 'authorized') {
        preferredId = nextEntry.id;
      }
    }
    formError = undefined;
    webLogin = undefined;
    pending = undefined;
    persistStore();
  }

  function fail(reason) {
    formError = reason;
    pending = undefined;
    return { ok: false, error: reason, ...snapshot() };
  }

  /**
   * 会话到手后立刻换 API Key。失败时保留会话（用户不必重新登录）。
   *
   * @param {'register' | 'login'} [via] 这条会话是「自动注册」还是「登录」拿到的
   */
  async function finishAuthorization(raw, signal, via, { setAsPreferred = false } = {}) {
    const startedGlobal = globalEpoch;
    const accountId = raw.account?.id ?? raw.account?.accountId ?? raw.account?.userId;
    const id = deriveAccountId(raw, accounts.length);
    const keyed = await ensureApiKey({ cookies: raw.cookies, accountId, signal });
    // 换 key 期间用户点了全部退出：丢弃本次结果。
    if (startedGlobal !== globalEpoch) return { ok: false, error: '登录已被取消', ...snapshot() };
    const now = new Date();
    if (!keyed.ok) {
      const errMsg = keyed.reason === 'expired' ? '登录已过期，请重新登录' : keyed.message || '平台未返回模型服务 Key';
      upsertAccount(
        {
          id,
          cookies: raw.cookies,
          apiKey: undefined,
          baseUrl: undefined,
          account: { ...(raw.account || {}), userId: id },
          obtainedAt: raw.obtainedAt,
          source: 'web',
          phase: keyed.reason === 'expired' ? 'expired' : 'failed',
          error: errMsg,
        },
        { makePreferred: setAsPreferred },
      );
      formError = errMsg;
      return { ok: false, accountId: id, error: errMsg, ...snapshot() };
    }
    const entry = {
      id,
      cookies: raw.cookies,
      apiKey: keyed.key,
      baseUrl: keyed.baseUrl,
      account: { ...(raw.account || {}), userId: id },
      obtainedAt: raw.obtainedAt,
      keyedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + KEY_TTL_MS).toISOString(),
      lastValidatedAt: now.toISOString(),
      source: 'web',
      phase: 'authorized',
      error: undefined,
    };
    const isUpdate = accounts.some((a) => a.id === id);
    upsertAccount(entry, { makePreferred: setAsPreferred });
    logger.info(
      `免客户端${isUpdate ? '更新会话' : '添加账号'}完成：${accountDisplayLabel(entry)}（${
        via === 'register' ? '短信登录 · 已自动注册新账号' : '短信登录'
      }，key=${maskKey(keyed.key)}，共 ${accounts.length} 个账号）`,
    );
    return { ok: true, accountId: id, ...(via ? { via } : {}), ...snapshot() };
  }

  /** 把任意会话来源收敛成「验证身份 → 换 key」。 */
  async function authorizeFromCookies(cookies, source, signal, via, opts) {
    const verified = await resolveSession({ cookies, signal });
    if (!verified.ok) {
      return fail(
        verified.reason === 'expired'
          ? '平台会话立即失效了，请重新登录'
          : `平台会话校验失败（${verified.reason}）`,
      );
    }
    return finishAuthorization(
      {
        cookies: verified.cookies,
        account: verified.user,
        obtainedAt: new Date().toISOString(),
        source,
      },
      signal,
      via,
      opts,
    );
  }

  async function validateSingle(entry, signal) {
    const startedGlobal = globalEpoch;
    const startedAcc = getAccountEpoch(entry.id);
    try {
      const verified = await resolveSession({ cookies: entry.cookies, signal });
      if (startedGlobal !== globalEpoch || startedAcc !== getAccountEpoch(entry.id)) {
        return { ok: false, accountId: entry.id, reason: 'cancelled' };
      }
      const idx = accounts.findIndex((a) => a.id === entry.id);
      if (idx < 0) return { ok: false, accountId: entry.id, reason: 'removed' };
      if (!verified.ok) {
        // A：Key 优先 —— 会话失效但缓存 Key 仍在时**不**标记 expired、不清 Key，
        // 只打软标记（交给网关裁决）；瞬时网络/5xx 抖动也不连坐现有 Key。
        if (accounts[idx].apiKey) {
          if (verified.reason === 'expired') {
            accounts[idx] = {
              ...accounts[idx],
              phase: 'authorized',
              sessionExpired: true,
              error: '平台会话已过期，模型 Key 仍由网关裁决',
            };
            persistStore();
            return {
              ok: false,
              accountId: entry.id,
              reason: 'expired',
              error: '平台会话已过期，模型 Key 仍由网关裁决',
            };
          }
          return {
            ok: false,
            accountId: entry.id,
            reason: verified.reason,
            error: `平台会话不可用（${verified.reason}）`,
          };
        }
        const nextPhase = verified.reason === 'expired' ? 'expired' : 'failed';
        const nextError =
          verified.reason === 'expired' ? '平台会话已过期，请重新登录' : `平台会话不可用（${verified.reason}）`;
        accounts[idx] = { ...accounts[idx], phase: nextPhase, sessionExpired: undefined, error: nextError };
        persistStore();
        return { ok: false, accountId: entry.id, reason: verified.reason, error: nextError };
      }
      let refreshedCredential;
      if (!accounts[idx].apiKey || isStale(accounts[idx])) {
        const keyed = await ensureApiKey({
          cookies: verified.cookies,
          accountId: verified.user?.userId ?? entry.account?.userId ?? entry.id,
          signal,
        });
        if (startedGlobal !== globalEpoch || startedAcc !== getAccountEpoch(entry.id)) {
          return { ok: false, accountId: entry.id, reason: 'cancelled' };
        }
        const currentIdx = accounts.findIndex((a) => a.id === entry.id);
        if (currentIdx < 0) return { ok: false, accountId: entry.id, reason: 'removed' };
        if (!keyed.ok) {
          if (accounts[currentIdx].apiKey) {
            if (keyed.reason === 'expired') {
              accounts[currentIdx] = {
                ...accounts[currentIdx],
                phase: 'authorized',
                sessionExpired: true,
                error: '平台会话已过期，模型 Key 仍由网关裁决',
              };
              persistStore();
              return {
                ok: false,
                accountId: entry.id,
                reason: 'expired',
                error: '平台会话已过期，模型 Key 仍由网关裁决',
              };
            }
            return {
              ok: false,
              accountId: entry.id,
              reason: keyed.reason,
              error: keyed.message || '模型服务 Key 换新失败，请稍后重试',
            };
          }
          const nextPhase = keyed.reason === 'expired' ? 'expired' : 'failed';
          const nextError = keyed.reason === 'expired'
            ? '平台会话已过期，请重新登录'
            : keyed.message || '模型服务 Key 换新失败，请稍后重试';
          accounts[currentIdx] = { ...accounts[currentIdx], phase: nextPhase, sessionExpired: undefined, error: nextError };
          persistStore();
          return { ok: false, accountId: entry.id, reason: keyed.reason, error: nextError };
        }
        refreshedCredential = keyed;
      }
      const nowIso = new Date().toISOString();
      const finalIdx = accounts.findIndex((a) => a.id === entry.id);
      if (finalIdx < 0) return { ok: false, accountId: entry.id, reason: 'removed' };
      accounts[finalIdx] = {
        ...accounts[finalIdx],
        cookies: verified.cookies,
        ...(refreshedCredential
          ? {
              apiKey: refreshedCredential.key,
              baseUrl: refreshedCredential.baseUrl,
              keyedAt: nowIso,
              expiresAt: new Date(Date.now() + KEY_TTL_MS).toISOString(),
            }
          : {}),
        account: { ...(accounts[finalIdx].account ?? {}), ...verified.user },
        sessionExpired: undefined,
        phase: refreshedCredential || accounts[finalIdx].apiKey ? 'authorized' : accounts[finalIdx].phase,
        error: refreshedCredential || accounts[finalIdx].apiKey ? undefined : accounts[finalIdx].error,
        lastValidatedAt: nowIso,
      };
      persistStore();
      return { ok: true, accountId: entry.id };
    } catch (error) {
      logger.warn(`检查账号 ${accountDisplayLabel(entry)} 登录失败：${error instanceof Error ? error.message : String(error)}`);
      return { ok: false, accountId: entry.id, reason: 'network', error: '检查登录失败：网络连接异常，请稍后重试' };
    }
  }

  /**
   * B：单个账号的保活 —— 校验会话（平台顺带续发 Cookie）并回写；Key 缺失或
   * 临期（6 天 TTL 剩 1 小时）时重取一次（平台对同一账号返回同一个活动 Key）。
   * 与 validateSingle 的区别：会话失效时**不**标记 expired、**不清** Key，
   * 只如实返回（Key 是否有效交给网关裁决）。
   */
  async function keepAliveSingle(entry, signal) {
    const startedGlobal = globalEpoch;
    const startedAcc = getAccountEpoch(entry.id);
    try {
      const verified = await resolveSession({ cookies: entry.cookies, signal });
      if (startedGlobal !== globalEpoch || startedAcc !== getAccountEpoch(entry.id)) {
        return { ok: false, accountId: entry.id, reason: 'cancelled' };
      }
      const idx = accounts.findIndex((a) => a.id === entry.id);
      if (idx < 0) return { ok: false, accountId: entry.id, reason: 'removed' };
      if (!verified.ok) return { ok: false, accountId: entry.id, reason: verified.reason };
      let refreshed;
      if (!accounts[idx].apiKey || isStale(accounts[idx])) {
        const keyed = await ensureApiKey({
          cookies: verified.cookies,
          accountId: verified.user?.userId ?? entry.account?.userId ?? entry.id,
          signal,
        });
        if (startedGlobal !== globalEpoch || startedAcc !== getAccountEpoch(entry.id)) {
          return { ok: false, accountId: entry.id, reason: 'cancelled' };
        }
        if (!keyed.ok) return { ok: false, accountId: entry.id, reason: keyed.reason };
        refreshed = keyed;
      }
      const finalIdx = accounts.findIndex((a) => a.id === entry.id);
      if (finalIdx < 0) return { ok: false, accountId: entry.id, reason: 'removed' };
      const hasKeyAfter = Boolean(refreshed || accounts[finalIdx].apiKey);
      const nowIso = new Date().toISOString();
      accounts[finalIdx] = {
        ...accounts[finalIdx],
        // 平台在本条响应里续发的 Cookie 回写落盘（滑动续期）。
        cookies: { ...accounts[finalIdx].cookies, ...verified.cookies },
        account: { ...(accounts[finalIdx].account ?? {}), ...(verified.user ?? {}) },
        ...(refreshed
          ? {
              apiKey: refreshed.key,
              baseUrl: refreshed.baseUrl,
              keyedAt: nowIso,
              expiresAt: new Date(Date.now() + KEY_TTL_MS).toISOString(),
            }
          : {}),
        // 会话恢复后清掉软标记。
        sessionExpired: undefined,
        lastValidatedAt: nowIso,
        ...(hasKeyAfter ? { phase: 'authorized', error: undefined } : {}),
      };
      persistStore();
      return { ok: true, accountId: entry.id, renewed: Boolean(refreshed) };
    } catch (error) {
      return {
        ok: false,
        accountId: entry.id,
        reason: 'network',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  return {
    snapshot,
    listAccounts,
    sessionFilePath: () => file,

    /** 当前首选账号 ID。 */
    preferredAccountId() {
      ensurePreferredValid();
      return preferredId;
    },

    /** 切换首选账号。 */
    setPreferredAccount(accountId) {
      const id = typeof accountId === 'string' ? accountId.trim() : '';
      const target = accounts.find((a) => a.id === id);
      if (!target) {
        return { ok: false, error: '未找到指定账号', ...snapshot() };
      }
      preferredId = target.id;
      formError = undefined;
      persistStore();
      logger.info(`已切换首选账号：${accountDisplayLabel(target)}（${target.id}）`);
      return { ok: true, preferredAccountId: target.id, ...snapshot() };
    },

    /** 当前可用的 key（默认首选账号；可按 accountId 指定）。 */
    currentKey(accountId) {
      return findAccount(accountId)?.apiKey;
    },

    /** 会话是否存在（至少有一个已登录账号）。 */
    hasSession() {
      return accounts.length > 0;
    },

    /** 当前会话 Cookie（默认首选账号；可按 accountId 指定；绝不外泄到快照或日志）。 */
    currentCookies(accountId) {
      const entry = findAccount(accountId);
      return entry?.cookies ? { ...entry.cookies } : undefined;
    },

    /**
     * 进程内获取全部账号凭据列表（仅限同进程 benefits / 路由使用，绝不外泄）。
     */
    getAccountCredentials() {
      ensurePreferredValid();
      return accounts.map((entry) => ({
        id: entry.id,
        label: accountDisplayLabel(entry),
        account: entry.account ? { ...entry.account } : { userId: entry.id },
        preferred: entry.id === preferredId,
        phase: entry.phase,
        sessionExpired: entry.sessionExpired === true,
        hasKey: Boolean(entry.apiKey),
        apiKey: entry.apiKey,
        cookies: entry.cookies ? { ...entry.cookies } : undefined,
      }));
    },

    /** 需要时现取 key：支持按 accountId 取指定账号（省略则取首选账号）。 */
    async ensureKey(signal, accountId) {
      const entry = findAccount(accountId);
      if (!entry) return undefined;
      if (entry.apiKey && entry.phase === 'authorized' && !isStale(entry)) return entry.apiKey;
      const existing = inflightByAccount.get(entry.id);
      if (existing) return existing;

      const startedGlobal = globalEpoch;
      const startedAcc = getAccountEpoch(entry.id);
      const targetId = entry.id;

      const promise = (async () => {
        const verified = await resolveSession({ cookies: entry.cookies, signal });
        if (startedGlobal !== globalEpoch || startedAcc !== getAccountEpoch(targetId)) return undefined;
        const idx = accounts.findIndex((a) => a.id === targetId);
        if (idx < 0) return undefined;
        if (!verified.ok) {
          // A：Key 优先 —— 平台会话失效不连坐缓存 Key。sk- Key 是长期凭据，
          // 是否真正失效交给网关裁决（网关 401 时 fetch 层会清 Key 重取并重试一次，
          // 仍 401 才要求重新登录），避免把还能用的 Key 提前判死。
          const current = accounts[idx];
          if (current.apiKey) {
            if (verified.reason === 'expired') {
              accounts[idx] = {
                ...current,
                phase: 'authorized',
                sessionExpired: true,
                error: '平台会话已过期，模型 Key 仍由网关裁决',
              };
              persistStore();
            }
            return current.apiKey;
          }
          accounts[idx] = {
            ...current,
            phase: verified.reason === 'expired' ? 'expired' : 'failed',
            sessionExpired: undefined,
            error:
              verified.reason === 'expired'
                ? '平台会话已过期，请重新登录'
                : `平台会话校验失败（${verified.reason}）`,
          };
          persistStore();
          return undefined;
        }
        const keyed = await ensureApiKey({
          cookies: verified.cookies,
          accountId: verified.user?.userId ?? entry.account?.userId ?? targetId,
          signal,
        });
        if (startedGlobal !== globalEpoch || startedAcc !== getAccountEpoch(targetId)) return undefined;
        const idxAfter = accounts.findIndex((a) => a.id === targetId);
        if (idxAfter < 0) return undefined;
        if (!keyed.ok) {
          const currentAfter = accounts[idxAfter];
          if (currentAfter.apiKey) {
            if (keyed.reason === 'expired') {
              accounts[idxAfter] = {
                ...currentAfter,
                phase: 'authorized',
                sessionExpired: true,
                error: '平台会话已过期，模型 Key 仍由网关裁决',
              };
              persistStore();
            }
            return currentAfter.apiKey;
          }
          accounts[idxAfter] = {
            ...currentAfter,
            phase: keyed.reason === 'expired' ? 'expired' : 'failed',
            sessionExpired: undefined,
            error:
              keyed.reason === 'expired'
                ? '平台会话已过期，请重新登录'
                : keyed.message || '无法换取模型服务 Key',
          };
          persistStore();
          return undefined;
        }
        const nowIso = new Date().toISOString();
        accounts[idxAfter] = {
          ...accounts[idxAfter],
          cookies: verified.cookies,
          apiKey: keyed.key,
          baseUrl: keyed.baseUrl,
          keyedAt: nowIso,
          lastValidatedAt: nowIso,
          account: { ...(accounts[idxAfter].account ?? {}), ...(verified.user ?? {}) },
          expiresAt: new Date(Date.now() + KEY_TTL_MS).toISOString(),
          sessionExpired: undefined,
          phase: 'authorized',
          error: undefined,
        };
        persistStore();
        return keyed.key;
      })()
        .catch(() => undefined)
        .finally(() => {
          inflightByAccount.delete(targetId);
        });

      inflightByAccount.set(targetId, promise);
      return promise;
    },

    /** 图形验证码（短信登录/风控时用）。返回 data URL，不落盘。 */
    async captcha() {
      try {
        if (!webLogin) webLogin = createWebLogin();
        const result = await webLogin.captcha();
        return result && result.ok === false && result.message
          ? { ...result, message: translatePlatformMessage(result.message) || result.message }
          : result;
      } catch (error) {
        logger.warn(`获取图形验证码失败：${error instanceof Error ? error.message : String(error)}`);
        return { ok: false, reason: 'network', message: '获取图形验证码失败：网络连接异常，请稍后重试' };
      }
    },

    /** 发送短信验证码。 */
    async sendSmsCode(phone, captchaCode) {
      try {
        if (!webLogin) webLogin = createWebLogin();
        const result = await webLogin.sendSmsCode(phone, captchaCode);
        return result && result.ok === false && result.message
          ? { ...result, message: translatePlatformMessage(result.message) || result.message }
          : result;
      } catch (error) {
        logger.warn(`发送短信验证码失败：${error instanceof Error ? error.message : String(error)}`);
        return { ok: false, reason: 'network', message: '发送短信验证码失败：网络连接异常，请稍后重试' };
      }
    },

    /**
     * 提交短信验证码完成登录（支持新增第二个/第 N 个账号，或刷新已有账号的会话）。
     *
     * @param {{ phone?: string, smsCode?: string, captcha?: string, setAsPreferred?: boolean, signal?: AbortSignal }} form
     */
    async loginWithSms(form = {}) {
      if (!webLogin) webLogin = createWebLogin();
      formError = undefined;
      pending = { startedAt: Date.now(), expiresAt: new Date(Date.now() + PENDING_TTL_MS).toISOString() };
      try {
        const result = await webLogin.submit({
          phone: form.phone,
          smsCode: form.smsCode,
          captcha: form.captcha,
        });
        if (!result.ok) {
          const mapped = result.code ? mapLoginError(String(result.code), result.message) : result.reason;
          const message =
            mapped === 'captcha-invalid'
              ? '短信验证码不正确或已失效，请重新获取'
              : mapped === 'auth-failed'
                ? translatePlatformMessage(result.message) || '手机号或验证码不正确'
                : mapped === 'user-not-exist'
                  ? '该手机号尚未注册 SCNet 账号，请先在平台注册'
                  : mapped === 'invalid-params'
                    ? '参数不完整，请检查手机号/验证码'
                    : mapped === 'too-many-attempts'
                      ? '尝试次数过多，请稍后再试'
                      : mapped === 'server-busy'
                        ? '平台繁忙，请稍后重试'
                        : translatePlatformMessage(result.message) || '登录失败';
          lastFailure = {
            code: result.code !== undefined ? String(result.code) : undefined,
            rawMessage: result.message,
            reason: result.reason,
            at: new Date().toISOString(),
          };
          if (mapped === 'too-many-attempts' || mapped === 'captcha-invalid') webLogin = undefined;
          return fail(message);
        }
        return await authorizeFromCookies(result.cookies, 'web', form.signal, result.via, {
          setAsPreferred: form.setAsPreferred === true,
        });
      } catch (error) {
        logger.warn(`短信登录请求异常：${error instanceof Error ? error.message : String(error)}`);
        return fail('登录失败：网络连接异常，请检查网络后重试');
      }
    },

    /**
     * 校验平台会话是否还活着。
     * 省略 `accountId` 时校验全部已登录账号；传入具体 `accountId` 时只校验该账号。
     */
    async validate(signal, accountId) {
      if (accounts.length === 0) return { ok: false, reason: 'no-session', ...snapshot() };
      if (typeof accountId === 'string' && accountId.trim()) {
        const entry = findAccount(accountId);
        if (!entry) return { ok: false, reason: 'not-found', error: '未找到指定账号', ...snapshot() };
        const res = await validateSingle(entry, signal);
        return { ...res, ...snapshot() };
      }
      const results = await Promise.all(accounts.map((entry) => validateSingle(entry, signal)));
      const anyOk = results.some((r) => r.ok);
      const allOk = results.every((r) => r.ok);
      const firstErr = results.find((r) => !r.ok)?.error;
      return {
        ...snapshot(),
        ok: allOk,
        anyOk,
        results,
        ...(firstErr ? { error: firstErr } : {}),
      };
    },

    /**
     * B：定期保活入口。省略 `accountId` 时保活全部已登录账号；传入时只保活该账号。
     * 会话失效的账号如实返回 `ok: false`，不影响其它账号，也不改 phase。
     */
    async keepAlive(signal, accountId) {
      if (accounts.length === 0) return { ok: false, reason: 'no-session' };
      if (typeof accountId === 'string' && accountId.trim()) {
        const entry = findAccount(accountId);
        if (!entry) return { ok: false, reason: 'not-found', error: '未找到指定账号' };
        return keepAliveSingle(entry, signal);
      }
      const results = await Promise.all(accounts.map((entry) => keepAliveSingle(entry, signal)));
      return {
        ok: results.every((r) => r.ok),
        anyOk: results.some((r) => r.ok),
        results,
      };
    },

    /**
     * A 的网关侧裁决：网关 401 后清掉缓存 Key（**保留 Cookie 与账号**），
     * 下一次 ensureKey 走完整链路重取；会话也失效时拿不到新 Key，由上层如实报错。
     */
    async invalidateKey(signal, accountId) {
      const entry = findAccount(accountId);
      if (!entry) return undefined;
      const idx = accounts.findIndex((a) => a.id === entry.id);
      if (idx < 0) return undefined;
      bumpAccountEpoch(entry.id);
      inflightByAccount.delete(entry.id);
      accounts[idx] = {
        ...accounts[idx],
        apiKey: undefined,
        sessionExpired: undefined,
        phase: 'failed',
        error: '模型 Key 已被网关拒绝（401），请重新登录或稍后重试',
      };
      persistStore();
      return undefined;
    },

    /** 单独移除/退出一个已登录账号。 */
    async removeAccount(accountId) {
      const id = typeof accountId === 'string' ? accountId.trim() : '';
      const idx = accounts.findIndex((a) => a.id === id);
      if (idx < 0) return { ok: false, error: '未找到指定账号', ...snapshot() };
      const removed = accounts[idx];
      bumpAccountEpoch(id);
      inflightByAccount.delete(id);
      accounts.splice(idx, 1);
      if (preferredId === id) {
        preferredId = undefined;
      }
      ensurePreferredValid();
      formError = undefined;
      persistStore();
      if (removed.cookies) await logout({ cookies: removed.cookies }).catch(() => {});
      logger.info(`已移除免客户端账号：${accountDisplayLabel(removed)}（剩余 ${accounts.length} 个账号）`);
      return { ok: true, removedAccountId: id, remaining: accounts.length, ...snapshot() };
    },

    /** 全部退出：清本地所有账号 + 尽力通知平台。 */
    async signOut() {
      const oldCookies = accounts.map((a) => a.cookies).filter(Boolean);
      globalEpoch += 1;
      accountEpochs.clear();
      inflightByAccount.clear();
      accounts = [];
      preferredId = undefined;
      webLogin = undefined;
      pending = undefined;
      formError = undefined;
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // 删不掉也不影响内存态。
      }
      await Promise.allSettled(oldCookies.map((cookies) => logout({ cookies })));
      logger.info('已退出全部免客户端登录账号（本地会话已清除）');
      return snapshot();
    },
  };
}
