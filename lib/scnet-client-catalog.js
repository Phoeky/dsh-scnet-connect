/**
 * SCNet 客户端模型目录读取（只读模型元数据，不读取任何凭据）
 * ------------------------------------------------------------------
 * SCNet 桌面客户端会把平台模型目录缓存到 `~/.sclaw/agent/models.json`：
 *   providers.scnet.models / visibleModelIds
 * 这里只读取这份**模型元数据**（id、显示名、输入模态、上下文/输出上限、
 * 是否支持工具/思考、priceLabel），用于给免客户端登录路径补充目录信息。
 *
 * 2.3.0 起插件不再读取客户端的登录态、Cookie 或 model-service API Key：
 * 桌面客户端 4.5.0 已把凭据改为加密的 `desktopActiveSession`，继续跟随它
 * 需要解密客户端内部存储，既脆弱也有合规风险；统一改为设置页手机号登录。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 客户端 agent 数据目录（`~/.sclaw/agent`）。 */
export function defaultAgentDataDir() {
  return path.join(os.homedir(), '.sclaw', 'agent');
}

/** 客户端模型目录（`~/.sclaw/agent/models.json`）默认路径。 */
export function defaultModelsPath() {
  return path.join(defaultAgentDataDir(), 'models.json');
}

/**
 * 把一个客户端目录条目规整成插件内部使用的模型元数据。
 * 只保留白名单字段：客户端目录里的字段远多于插件需要的，且未来可能新增。
 *
 * @param {any} found
 */
function normalizeModelEntry(found) {
  if (!found || typeof found !== 'object' || typeof found.id !== 'string') return undefined;
  const id = found.id.trim();
  if (!id) return undefined;
  const input = Array.isArray(found.input)
    ? [...new Set(found.input.filter((v) => v === 'text' || v === 'image'))]
    : undefined;
  return {
    id,
    name: typeof found.name === 'string' && found.name.trim() ? found.name.trim() : undefined,
    input: input && input.length > 0 ? input : undefined,
    contextWindow: typeof found.contextWindow === 'number' ? found.contextWindow : undefined,
    maxTokens: typeof found.maxTokens === 'number' ? found.maxTokens : undefined,
    // `toolCalling` / `thinkingMode` 以前读了不用（描述符里没有对应字段），
    // 现在它们参与两件事：设置页标注「不支持工具」，以及判断是否真的能展示思考等级。
    toolCalling: typeof found.toolCalling === 'boolean' ? found.toolCalling : undefined,
    thinkingMode: typeof found.thinkingMode === 'string' ? found.thinkingMode : undefined,
    reasoning: typeof found.reasoning === 'boolean' ? found.reasoning : undefined,
    priceLabel: typeof found.priceLabel === 'string' ? found.priceLabel : undefined,
  };
}

/**
 * 读取客户端的完整模型目录（`~/.sclaw/agent/models.json` → `providers.scnet`）。
 *
 * 这份目录是客户端从平台模型列表生成并落盘的，**包含 `priceLabel`**
 * （`free` / `none` / `special`），而网关的 `GET /models` 只返回 id，不含价格。
 * 因此「哪些模型免费」只能从这里判断。
 *
 * @param {{ modelsPath?: string }} [options]
 * @returns {{ path: string, modifiedAt?: number, models: ReturnType<typeof normalizeModelEntry>[], visibleModelIds?: string[] } | undefined}
 */
export function readClientCatalog(options = {}) {
  const modelsPath = options.modelsPath?.trim() || defaultModelsPath();
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(modelsPath, 'utf8'));
  } catch {
    return undefined;
  }
  const provider = parsed?.providers?.scnet;
  const rawModels = provider?.models;
  if (!Array.isArray(rawModels)) return undefined;
  const models = [];
  const seen = new Set();
  for (const raw of rawModels) {
    const model = normalizeModelEntry(raw);
    if (!model || seen.has(model.id.toLowerCase())) continue;
    seen.add(model.id.toLowerCase());
    models.push(model);
  }
  if (models.length === 0) return undefined;
  let modifiedAt;
  try {
    modifiedAt = fs.statSync(modelsPath).mtimeMs;
  } catch {
    modifiedAt = undefined;
  }
  const visibleModelIds = Array.isArray(provider?.visibleModelIds)
    ? provider.visibleModelIds.filter((id) => typeof id === 'string')
    : undefined;
  return { path: modelsPath, modifiedAt, models, visibleModelIds };
}
