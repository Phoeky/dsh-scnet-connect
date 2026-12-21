# SCNet Connect

[![npm](https://img.shields.io/npm/v/dsh-scnet-connect)](https://www.npmjs.com/package/dsh-scnet-connect)
[![license](https://img.shields.io/badge/license-MITNC--1.0-red)](LICENSE)

把 **SCNet 模型**接入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)。
可**免客户端登录**，使用免费模型（`SCNet-Max`，基座为 DeepSeek Flash 系列 —— 实测与 `DeepSeek-V4.1-Flash-1017` 行为一致，证据见 [基座认定](#基座认定scnet-max-与-deepseek-v41-flash-1017-的行为比对)）。

- **零客户端 & 多账号池（2.1.0 起）**：不装 SCNet 桌面客户端，用手机短信登录一个或多个账号；支持在设置页随时切换「首选账号」、添加/移除单个账号；当首选账号的 `SCNet-Max` 免费余量用尽时，自动切换至其余账号中**最快到期**的可用免费额度账号（不修改首选设置，首选账号次日领新额度后自动切回）
- **账号路由策略（2.2.0 起）**：多账号下可在设置页选择「首选优先」（默认）或「最快到期优先」——前者首选用尽后自动切最快到期账号，后者忽略首选、始终优先使用最快到期的免费 Token
- **零配置**：装了客户端的话，自动读凭据、自动发现免费模型
- **每日免费领 3000 万 Tokens（2.0.0 起）**：设置页直接查看各账号 `SCNet-Max` 专属免费余量与最快到期时间、一键领取（多账号支持「一键领取全部」），支持勾选「每日自动领取」（启动及每日北京时间 0 点后自动为所有已登录账号领取）；当全部账号 `SCNet-Max` 免费余量均 `<= 0` 时调用会自动拦截并给出中文领取提示，避免返回源端报错或误扣余额
- **设置页管理**：账号、登录、活动福利、模型开关都在 DSH 设置里
- **1M 上下文**：`SCNet-Max` 按平台真实能力声明 `contextWindow: 1048576` / `maxTokens: 131072`（实测 104.5 万 token 输入通过、1.06M 被拒；同样的直连调用方式见 [`tools/repro/scnet-chat.mjs`](tools/repro/scnet-chat.mjs)）
- **抖动自愈**：平台偶发的 `503 + 10008`（路由切换）、**流中途被掐断**（`The response stream was interrupted`）、以及偶发的 `400 + 10013` 都会被归一化成可重试错误，自动退避重试而不是整轮失败
- **用量可见**：设置页按 M 显示累计输入/输出 token、缓存命中率与最近一次请求（不走新路由，数据只在本机）
- **对话页账号徽标**：选中 SCNet 模型后，输入框左侧显示当前账号或「未登录」（有待领每日福利时高亮提示「待领福利」），点一下直接打开本插件设置页

![设置页](https://raw.githubusercontent.com/Phoeky/dsh-scnet-connect/master/.github/assets/settings.png)

---

## 基座认定：SCNet-Max 与 DeepSeek-V4.1-Flash-1017 的行为比对

`SCNet-Max` 在平台目录里的 `description` 只有四个字（`SCNet-Max`），没有任何基座标注。下面是一组可复现的实测，用来判断它的基座。

对比对象为 `DeepSeek-V4.1-Flash-1017`。


### 证据一：分词器与对话模板完全一致

同一字符串在两侧算出的 `prompt_tokens` 逐项相同（22 个探针，22 个一致）：

| 探针 | 两侧 `prompt_tokens` |
| --- | --- |
| `"Hi"`（模板开销） | 31 |
| 中文 | 36 |
| 阿拉伯语 | 40 |
| 印地语 | 47 |
| 泰语 | 43 |
| 韩语 | 41 |
| 家庭 emoji（ZWJ） | 52 |
| 旗帜 emoji | 46 |
| 4 字节 CJK（`𠀋𠀌𠀍`） | 43 |
| 零宽字符 + 组合音标 | 39 |
| 代码块 | 44 |
| base64 | 66 |
| JSON | 41 |
| 400 个 ASCII | 80 |
| 200 个「中」 | 230 |

基准串 `"Hi"` 在两侧都是 **31** token，说明 chat template 也一致。

### 证据二：`temperature=0` 下逐字输出

8 道确定性短题，其中 7 道字节级完全相同（sha256 前 8 位）：

| 题目 | 输出 | sha256[:8] |
| --- | --- | --- |
| 输出 JSON `{"ok":true}` | `{"ok":true}` | `4062edaf75` |
| 列出 1 到 5 | `1, 2, 3, 4, 5` | `43f0c4c6d1` |
| `"hello world"` 转大写 | `HELLO WORLD` | `787ec76dca` |
| 斐波那契第 10 项 | `55` | `02d20bbd7e` |
| 3 的 5 次方 | `243` | `72440a20f5` |
| `"abc"` 反转 | `cba` | `6d970874d0` |
| 2024 是否闰年 | `是` | `b5141d3d19` |

唯一不同的是自由论述题（「用一句话解释哈希表」）。该题在 `temperature=0.7` 复测时，两侧各采样出**完全相同的一整句**：

```text
哈希表是一种通过哈希函数把键映射到存储位置，从而以平均常数时间实现键值查找、插入和删除的数据结构。
```

跨两个不同网关各自采样，能撞出整句相同的汉语，基本排除「不同模型」的可能。

### 证据三：知识边界重合

| 事实 | 两侧答案 |
| --- | --- |
| Gemini 3 发布 | 2025-11-18 |
| GPT-5 发布 | 2025-08-07 |
| Claude 4 发布 | 2025-05-22 |
| 2026 春节 | 2026-02-17 |
| 2025 诺贝尔文学奖 | 拉斯洛·克拉斯纳霍尔凯（László Krasznahorkai） |
| DeepSeek V4 | 均否认已发布（「截至 2026-04 / 2026-05」） |
| DeepSeek-V4.1-Flash-1017 | 均不认识 |

两侧都不认识自己的发布名——模型对自身 release 无知属正常现象，不构成反证。

### 证据四：网关实现不同（证明这是两个独立部署）

| 字段 | SCNet-Max | 对比侧 |
| --- | --- | --- |
| `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens` | 无 | 有（DeepSeek 原生 schema） |
| `service_tier` | 有 | 无 |
| `system_fingerprint` | 字段缺失 | `""` |

### 结论与残留不确定性

**可以确定**：`SCNet-Max` 与 `DeepSeek-V4.1-Flash-1017` 在 tokenizer、chat template、知识边界、确定性输出上全部一致，属**同一模型**。

**不能确定**：SCNet-Max 究竟是 `1017`，还是更早的 `DeepSeek-V4.1-Flash-0910`。DeepSeek 历代模型共用同一 tokenizer。


## 安装

三种方式，任选其一。

### 方式一：DSH 插件页直接安装（最简单）

打开 DSH 的 **插件** 页，在搜索/安装框里输入包名：

```text
dsh-scnet-connect
```

点安装即可。装完重启 DSH，或改一下 profile 的 `cordis.patch.yml` 触发热重载。

### 方式二：命令行安装（npm）

```bash
dsh plugin --profile desktop add dsh-scnet-connect
```

### 方式三：从源码安装

```bash
git clone https://github.com/Phoeky/dsh-scnet-connect.git
cd dsh-scnet-connect
dsh plugin --profile desktop add link:.
```

> 装完如果没生效，改一下 profile 的 `cordis.patch.yml`（加一行注释再保存）触发热重载，或重启 DSH。

---

## 快速开始
### 方式一：免客户端登录（推荐）

打开 **设置 → SCNet Connect**：

1. 填手机号 → 点「获取验证码」→ 输入图形验证码
2. 点「发送短信验证码」→ 填收到的 6 位验证码
3. 点「登录」

登录成功后插件会自动换取模型 Key，无需其他操作。

**没有 SCNet 账号也能用。** 插件会根据平台返回的「该手机号是否已注册」自动选路：

| 手机号状态 | 插件行为 |
| --- | --- |
| 已注册 | 走短信快捷登录，直接进入 |
| 未注册 | **自动为你注册一个 SCNet 账号**，然后继续登录 |

注册由平台完成（等同于你在官网用手机号注册），插件只负责发起与跟随跳转。
完成后设置页会提示「登录成功，已为你自动注册 SCNet 账号」，不会静默建号。

新账号第一次换取模型 Key 时，平台会回「模型服务尚未开通」；插件会自动调用
平台的 `account/config/authorize` 完成开通再重试，全程无需你去控制台操作。

> **如果提示「平台把这次提交当成了账号密码登录」**：说明平台把这次短信提交
> 落到了它的密码分支。请点「刷新验证码」重新获取图形验证码，再重新发送一次
> 短信码重试。插件会把平台返回的原始码与原文记进
> `$DSH_HOME/scnet-connect-status.json` 的 `login.lastFailure`，
> 方便反馈问题时定位。
>
> 登录页面的报错一律显示中文；平台原始英文文案只进诊断文件，不会出现在界面上。

### 方式二：用本机 SCNet 客户端

先装好 SCNet 客户端并登录，正常发起一次对话（让客户端把凭据落到本地）。
插件会自动读取凭据，客户端之后可以关掉。

---

## 使用

在 DSH 的模型选择器里选 **SCNet Connect → SCNet-Max**。

设置页可以：

| 功能 | 说明 |
| --- | --- |
| 查看账号 | 用户名、ID、脱敏手机号、登录态剩余天数 |
| 登录 / 退出 | 短信登录；退出后插件停止供 Key，可随时「恢复使用」 |
| 只显示免费模型 | 默认开启。关闭后会把目录里所有模型都注册出来（可能产生费用） |
| 刷新模型 | 重新读模型目录并用网关校验可用性 |
| Token 用量 | 累计输入/输出（M）、缓存命中率、最近一次请求；数据只在本机 |
| 对话页账号徽标 | 选中 SCNet 模型后显示在输入框左侧；点击打开本插件设置页 |

![模型开关](https://raw.githubusercontent.com/Phoeky/dsh-scnet-connect/master/.github/assets/settings-models.png)

### Token 用量

1.3.0 起，设置页会多一张 **Token 用量** 卡片；输入/输出按 **M**（百万 token）显示，缓存改为 **命中率**：

| 字段 | 含义 |
| --- | --- |
| 累计 | 本机、本 profile 累计的输入 / 输出 token，单位 **M**（百万） |
| 缓存命中率 | 缓存命中 token / 输入总量；输入总量 = 未命中 + 命中 + 写入 |
| 最近一次 | 最近一次请求的模型、输入 / 输出（M）、命中率与时间 |
| 请求数 | 真正带 token 计数的请求次数（连接没建立就失败的不算） |

数据来自 harness 的 `TokenUsage`（`llm/stream` 的 usage chunk），写在 `$DSH_HOME/scnet-connect-usage[.<profile>].json`，只包含计数和模型 id，不含 prompt、Key 或 Cookie。它不新增 HTTP 路由，直接复用 `/status` 响应传给设置页；`recordUsage: false` 可关闭。删掉该文件即可清零。

> 输入总量包含缓存命中的部分，不会把命中数重复加一遍。SCNet-Max 实测会上报 `prompt_tokens_details.cached_tokens`，所以缓存命中率是真实比例；上游没上报时显示 0%。旧版用量文件会在加载时自动迁移（旧 `inputTokens` 按未命中部分处理）。

#### 持久化（1.3.1 修复「重启后归零」）

**1.3.0 有这个 bug：重启 DSH 后累计用量归零。** 原因不是没写盘，而是**文件名判断错了**：

1.3.0 用 `process.env.DSH_PROFILE` 决定文件名后缀。但那个变量是 `dsh-shell-env` 在**每次 shell 调用**（bash/pwsh）时注入的，**插件自己的进程里根本没有它**，于是恒为空串、文件名永远不带后缀。一旦某次运行恰好带了环境变量、另一次没带，两个实例就各写各的文件，看起来就是「数据没了」。

1.3.1 改为读 DSH 自己提供的服务：

```js
ctx.get('profileContext')?.name   // 启动时传入的 --profile 名
```

拿不到（headless、无 profile 启动）时才退回环境变量。升级后**不会丢数据**：首次启动会把 1.3.0 留下的无后缀 `scnet-connect-usage.json` 自动改名迁移到 `scnet-connect-usage.desktop.json`。迁移规则：

| 情况 | 行为 |
| --- | --- |
| 带后缀的新文件已存在 | 以新文件为准，旧文件原地不动 |
| 旧文件记录了别的 profile（如 `tui`） | 不迁移，避免串号 |
| 旧文件损坏（不是 JSON） | 照样迁移，原始内容保留以便人工抢救 |
| 迁移失败 | 继续用旧文件，宁可少迁移也不丢数据 |

写入时机也补强了：记录仍在 1.5 秒防抖后原子写盘（`写临时文件 → rename`），并额外挂了一个同步的 `exit` 钩子——即使进程在防抖窗口内退出，未落盘的改动也会在退出前写完。正常卸载时 `dispose` 同样会强制落盘。

另外，**流中途报错或被中断**的调用现在也会计数（以前只在流正常结束时记，这些 token 被漏掉了）。

### 对话页账号徽标

选中 `SCNet Connect → SCNet-Max` 后，输入框工具栏里、模型选择器左侧会出现一枚小徽标：

| 状态 | 显示 |
| --- | --- |
| 已登录 | `SCNet · 用户名`（没有用户名时显示「已登录」），左侧绿点 |
| 未登录 / 已停用 | `SCNet · 未登录` / `SCNet · 已停用`，左侧红点 |
| 状态读取失败 | `SCNet · 状态未知`，悬停给出原因 |

点徽标会直接打开「设置 → SCNet Connect」，不需要再走侧边栏设置；账号信息每 30 秒或窗口重新获得焦点时刷新一次。它只在当前会话选中的是 `scnet` 模型时出现，不会干扰其他 provider。

---

## 配置

全部有默认值，一般不用改。需要时在 profile 的 `cordis.patch.yml` 里给 entry 加 `config`：

```yaml
- id: scnet-connect
  name: dsh-scnet-connect
  config:
    freeOnly: true           # 只注册免费模型（默认开）
    credentialSource: auto   # auto | client | login
    modelIds: ''             # 逗号分隔；留空 = 自动发现
    contextWindow: 0         # 0 = 跟随目录/默认
    maxTokens: 0             # 0 = 跟随目录/默认
    recordUsage: true        # 记录 token 用量并显示在设置页
```

<details>
<summary>全部字段</summary>

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `credentialSource` | `auto` | `auto` 先客户端再登录；`client` 只用客户端；`login` 只用设置页登录 |
| `freeOnly` | `true` | 只注册 `priceLabel=free` 的模型 |
| `credentialDir` | 空 | 默认 `~/.sclaw/agent/scnet-credentials` |
| `apiKey` | 空 | 直接指定 Key（会明文存在配置文件里） |
| `baseUrl` | `https://api.scnet.cn/api/llm/v1` | 网关地址 |
| `modelIds` | 空 | 指定模型 id，逗号分隔 |
| `modelName` | 空 | 自定义显示名（仅单模型时生效） |
| `contextWindow` / `maxTokens` | `0` | 覆盖上下文/输出上限 |
| `inputImages` | `true` | 是否声明接受图片 |
| `reasoning` | `true` | 是否声明支持思考等级 |
| `verifyWithGateway` | `true` | 刷新时用 `GET /models` 校验 |
| `retryOnTransientErrors` | `true` | 把 SCNet 的瞬时抖动改写成可重试错误：`5xx` 却标 `invalid_request_error`、`400 + 10013`（仅同一请求体第一次）、以及流中途被掐断（见下） |
| `recordUsage` | `true` | 记录 token 用量（输入/输出/缓存命中）；关闭后设置页不再统计 |

</details>

### 运行时开关与清单位置

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| 「只显示免费模型」 | `$DSH_HOME/scnet-connect-preferences.json` | 设置页切换后会记住；**优先级高于配置文件里的 `freeOnly`**。想回到配置文件的值，删掉这个文件 |
| 「退出登录 / 恢复使用」 | `$DSH_HOME/scnet-connect-suspended.json` | 退出后连客户端凭据一并停用，重启 DSH 仍生效 |
| 免客户端登录会话 | `$DSH_HOME/scnet-session.json` | 含 Cookie 与 `sk-` key（创建时按 `0600`），退出即删 |
| Token 用量 | `$DSH_HOME/scnet-connect-usage[.<profile>].json` | 输入/输出/缓存命中累计与最近一次请求；不含 prompt/Key。1.3.0 写的无后缀文件会在升级后首次启动时自动迁移 |
| 诊断快照 | `$DSH_HOME/scnet-connect-status[.<profile>].json` | 只读排障用，`registered` / 模型 / 掩码 key；文件名带 profile，多个 profile 不会互相覆盖 |

### 关于模型元数据

模型描述符的字段来源是**配置 > 客户端目录 > 内置默认**，但有两处按目录的真实语义读：

- **输入能力**：目录里没写 `input` 就按纯文本处理（不会凭空给陌生模型加图片能力）；
- **思考等级**：目录里 `thinkingMode: "levels"` 或 `reasoning: true` 才算支持思考。当前 `SCNet-Max` 的目录条目是 `reasoning: false` + `thinkingMode: "levels"` —— 客户端 UI 也是按分等级展示的，所以插件判为支持；
- **工具调用**：目录标 `toolCalling: false` 的模型仍会注册（DSH 是 agent，无法在描述符里表达「不下发工具」），但设置页会给它打「不支持工具」标，选中前请留意。

### 图片输入

1.2.1 起可以往对话里直接贴图/拖图。SCNet 网关本身支持视觉输入，实测：

```text
上传一张纯红色 8×8 PNG，问「这张图片主要是什么颜色？」
→ HTTP 200，回答「红色」，prompt_tokens=226
```

如果插件没把 DSH 的附件服务接到 adapter 上，DSH 会在发出请求前就拦下来：

```text
pi-ai image input requires the durable attachment service
```

这条报错来自 DSH 核心，含义是「这个 provider 没声明自己能处理持久化图片附件」。
插件通过 `resolveAttachments` / `resolveImageAccess` 两个钩子把 `ctx.get('attachments')`
与 `ctx.get('fs')` 接进去，图片才会被投影成网关认识的 base64 图片块。

> 在 headless/TUI profile 里如果没有挂载附件服务，这两个钩子会返回 `undefined`，
> 发图片仍会得到上面那条明确报错 —— 这是预期行为，不是插件故障。

### 关于 `retryOnTransientErrors`

SCNet 在推理实例切换/回收时会返回这种响应：

```json
HTTP 503
{"error":{"message":"The model's routing or availability changed while processing the request. Please try again.","type":"invalid_request_error","code":"10008"}}
```

状态码是 5xx，但响应体 `type` 写的是 `invalid_request_error`。DSH 的错误归类按正则顺序扫描文本，`invalid.?request` 排在 `5xx → SERVER` 前面，于是把它判成 **`INVALID_REQUEST`（不可重试）**，一次退避都不做，本轮直接失败。

插件默认把这层归一化打开：只针对「状态码 ≥ 500 且 `type` 是 `invalid_request_error`」的响应，把 `type` 改写为 `api_error`（状态码与 message 原样保留），让归类落到 `SERVER`，交给 DSH 的 5 次指数退避重试。

刻意不碰的：真正的 `400` 其它错误码（如 `10006`）、`401/403/402/429`、以及普通 2xx 响应。

实测（本地假网关，前 2 次返回上述 503）：

| 配置 | chat 请求数 | 结果 |
| --- | --- | --- |
| `retryOnTransientErrors: false` | 2（无重试） | 失败，`code: INVALID_REQUEST` |
| `retryOnTransientErrors: true`（默认） | 4（2 次 503 后成功） | 正常完成 |

### 关于 `400 + 10013`（1.3.0 起一次性自愈）

`10013` 在平台上是「参数非法」，但也实测到它被拿来包装瞬时抖动：一次真实 agent 请求（prompt ≈494k、`reasoning_effort=max`、36 个工具）在 1ms 内被回 `400 ... code:"10013"`，而前后每一步同样参数都成功；逐项探测（`max_tokens=131072`、`max`/`xhigh`/`none`、直到 ~500k prompt、10 次相同大请求）全部 200，无法复现。

所以插件只做**一次性**自愈：

- 同一请求体第一次遇到 `400 + 10013` → 状态码改写为 `500`、`type` 改为 `api_error`、message 换成不含 “invalid request” 的文案（保留 `request_id`），让 DSH 归类成 `SERVER` 并重试一次；
- 同一请求体第二次仍报 10013 → 原样透传，按真正的参数错误立刻失败，不会拖成 5 次无用重试；
- 只改 body 的 `type` 不够：DSH 的归类器先命中 `/\b400\b|invalid.?request/i`，pi-ai 格式化出的文本是 `400: {json}` 且原文含 “Invalid request parameters”，所以状态码和文案必须一起改。

### 流中途被中断（1.2.2 起）

同一层归一化还覆盖另一种抖动：**响应流已经开始了，上游在中间插一个 `error` 帧把流掐掉**。

```
data: {"error":{"message":"The response stream was interrupted. (request_id: bec198bdb37b73f0-20261110111508406)"}}
```

这类失败原本完全不可重试，原因有一条链路：

1. OpenAI SDK 读到该帧后抛 `APIError(undefined, data.error)`；
2. pi-ai 的 catch 把 `formatProviderError(normalizeProviderError(error))` 写进 `errorMessage`，就是上面那句原文；
3. DSH 的 `classifyPiAiError` 对这句原文**一条正则都不命中**——没有状态码、没有 `timeout`、没有 `connection`/`socket`——于是落到兜底 `PI_AI_ERROR`，而它**不在默认可重试集合**里，一次退避都不做。

对照一下就明白有多冤：如果上游干脆直接掐断连接（不发 error 帧），pi-ai 抛的是 `Stream ended without finish_reason`，这句命中 `/stream ended (?:before|without)\b/i` → `TRANSPORT` → **会重试**。也就是说，上游多送了一句「友好」的说明，反而把可自愈的抖动升级成了整轮失败。

现在插件在 SSE 层把它归回 `TRANSPORT`：给 `error` 帧的 message 前面追加一句 `SCNet stream ended before completion …`，**原文（含 `request_id`）原样保留在末尾**，UI 上照样能复制去提工单。

改写有严格边界，避免把真错误拖成 5 次无用重试——只同时满足以下三条才动手：

- 这是 `data:` 帧里的 `error` 对象；
- 这条流**已经吐过内容**（`content` / `reasoning_content` / `tool_calls` 任一出现）；
- 还没见到终止帧（`[DONE]` 或非空 `finish_reason`）。

所以配额、鉴权这类「一上来就报错」的情况仍然原样透传。正常流零影响：把一份真实 SCNet SSE 字节按 1/3/7/64/4096 字节任意切块后过一遍包装，输出与原始字节**逐字节一致**（`tools/check-interrupt.mjs`）。

### 关于 `Cannot read properties of undefined (reading 'length')`（1.3.2 起）

现象很吓人：发一条消息（哪怕只是 `test`）立刻失败，`usage` 全 0、连 `start` 事件都没有，错误码是兜底的 `PI_AI_ERROR`。

根因在 **pi-ai 的 `sections` 处理缺陷**，与 SCNet 网关无关：

```js
// pi-ai/dist/utils/text.js:11-17
export function getSystemMessageText(message) {
  const parts = [contentText(message.content)];
  for (const text of Object.values(message.sections ?? {})) {
    if (text !== null) parts.push(text);          // ← undefined 也被 push 进来
  }
  return parts.filter((part) => part.length > 0).join("\n\n");   // ← 在这里崩
}
```

它只把 `null` 当成「这个 section 已删除」，`undefined` 会被原样塞进 `parts`，随后 `part.length` 就抛 `Cannot read properties of undefined (reading 'length')`。

**这条路径绕不开**，因为 `openai-completions` 对**第一条 system 消息**必调它：

```
openai-completions.js:926  convertMessages → getSystemMessageText(msg)   ← 发请求前
estimate.js:32             clampMaxTokensToContext → estimateContextTokens → getSystemMessageText
```

后者意味着把 `contextWindow` 设成 `0` 也躲不掉（已实测：仍会在 `convertMessages` 抛）。而且它**与工具数量、历史长度都无关**——单条带 `sections: { k: undefined }` 的 system 消息即可 100% 复现。

1.3.2 在调用 pi-ai 之前做一层净化（`sanitizePiContext`，见 `lib/scnet-fetch.js`）：把 system 消息 `sections` 里**非字符串**的值统一丢弃——语义上等价于「这个 section 没有内容」，与 pi-ai 自己对 `null` 的处理一致。要点：

- 纯函数，不改原对象；
- 没有需要清洗的内容时返回**同一引用**（零开销）；
- `sections` 全被清空时整个字段移除，等价于「没有 section」；
- 只处理 `role === 'system'`，其它角色原样透传。

实测（用从 `app.asar` 解包出来的真实 pi-ai）：

| 场景 | 结果 |
| --- | --- |
| 裸 pi-ai + 毒饵 context | 抛 `Cannot read properties of undefined (reading 'length')` |
| 经插件包装 + 毒饵 context | 正常 `start,done` |
| 经插件包装 + 正常 context | 请求体与裸 pi-ai **逐字节一致** |

### 关于设置页「HTTP 404」/ 插件未注册（1.3.3 起）

现象：打开「设置 → SCNet Connect」只看到 `HTTP 404`（或整块空白），模型选择器里也没有 SCNet Connect；插件日志里是 `注册 provider 失败：an adapter for provider "scnet" is already registered`。

根因不在 SCNet 平台，而在 provider **路由名冲突**：`ctx.llm.registerAdapter(['scnet'], …)` 发现 `scnet` 已被别的 provider 占用就会抛错。常见占用者：

- `llm-pi-ai` 的 `cordis.patch.yml` 里手工声明的 `providers.scnet`（自己配过 SCNet key 的话很常见）；
- 历史装过的 `dsh-scnet`、`dsh-connect-scnet-plus` 等同样注册 `scnet` 的包。

旧版插件把这个异常当成致命错误直接中断，连设置页路由都不注册，于是浏览器只拿到 404，真正的原因完全看不见（[issue #1](https://github.com/Phoeky/dsh-scnet-connect/issues/1)）。

1.3.3 起，注册失败**不再中断启动**：

- 设置页照常打开，顶部红框直接显示「插件未注册」、冲突的路由名和三步修复建议；
- 诊断快照（`$DSH_HOME/scnet-connect-status[.<profile>].json`）里保留 `registered: false`、`error`、`conflict`；
- 日志给出同样的中文提示，不再只有一句英文异常。

修复办法就按提示做：

1. 把别的 provider 的 `scnet` 路由改名，例如 `llm-pi-ai` 的 `providers.scnet` 改成 `providers.scnet-manual`（模型选择器里会显示为另一个分组）；
2. 停用其它同样注册 `scnet` 的插件；
3. 在插件管理器里把 `include:scnet-connect` 关掉再开启（或重启 DSH），让本插件重新注册。

### 关于每日免费领 3000 万 Tokens 与零余量拦截（2.0.0 起）

2026 年 12 月 8 日起，SCNet 将 `SCNet-Max` 的免费使用政策调整为**每日免费领 3000 万 Tokens**（领取后 7 天内有效；不领取时直接调用会报错或触发余额扣费，见 [issue #2](https://github.com/Phoeky/dsh-scnet-connect/issues/2)、[issue #3](https://github.com/Phoeky/dsh-scnet-connect/issues/3)）。

2.0.0 起插件内置了完整的查询、领取与防误扣能力：

- **设置页「活动福利与免费额度」卡片**：只保留每日 3000 万 Tokens 活动（过滤无关促销），展示 **`SCNet-Max` 专属免费余量**（不被 `GLM-5.3-Flash` 等其他模型的专属量包干扰）、生效额度包与过期日期，提供 **「立即领取」** 与 **「刷新」** 按钮；
- **每日自动领取（可选）**：勾选「每日自动领取免费额度」后，插件在启动时及每日北京时间 00:00 后自动领取符合条件的每日免费额度（偏好持久化到 `$DSH_HOME/scnet-connect-preferences.json`）；
- **对话页待领提示**：有可领的每日免费额度时，对话输入框左侧徽标高亮显示「SCNet · 待领福利」，点击直达设置页；
- **零余量调用拦截提示**：调用 `SCNet-Max` 时若检测到 `SCNet-Max` 专属免费余量 `<= 0`（或上游返回配额/余额不足），直接以专属非重试错误码 `SCNET_FREE_CREDIT_EMPTY` 拦截，在聊天区直接显示清晰的中文领取指引（不再被 DSH 默认覆盖为「当前请求的额度已用尽」，也不触发无意义重试或误扣账户余额）。

> 注意：查询和领取免费额度依赖 SCNet 平台登录会话（Cookie）。如果本机仅配置了明文 `apiKey` 或仅读取客户端凭据，请在设置页完成一次「免客户端登录（短信验证码）」后即可在插件内直接领取。

### 关于多账号登录与最快到期自动切号（2.1.0 起）

2.1.0 起，免客户端登录支持**多账号会话池**：

- **添加与管理多个账号**：在「设置 → SCNet Connect」的「免客户端登录（支持多账号）」卡片中点击 **「+ 添加账号」** 即可通过短信验证码继续绑定多个 SCNet 账号；支持随时点击 **「设为首选」** 切换首选账号、单独 **「移除」** 某个账号、**「检查登录」**（并发校验全部账号）或 **「全部退出」**；
- **旧版无感升级**：沿用 `$DSH_HOME/scnet-session.json`（`0600` 权限，升级至 `version: 2` 多账号结构并保留顶层首选账号兼容字段），升级后现有单账号自动迁移为首选账号，不会掉登录态；
- **自动切号规则（仅针对 `SCNet-Max`）**：
  1. 若首选账号可用且 `SCNet-Max` 专属免费余量 `> 0`，优先使用首选账号；
  2. 首选账号 `SCNet-Max` 免费余量 `<= 0`（或请求尚未输出内容时遇上游配额不足）时，自动从其余有余量的账号中选出**生效 `SCNet-Max` 额度包最快到期（`expireTime` 最早）**的账号继续服务（同到期日优先余量较少者），且**不修改首选账号设置**（首选账号次日领到新额度后自动切回）；
  3. 仅当所有已登录账号的 `SCNet-Max` 免费余量均 `<= 0` 时才拦截，并提示当前有几个账号今日可领取 3000 万 Tokens；
  4. 调用非 `SCNet-Max` 付费模型时严格走首选账号，不自动切号，避免在其他账号上产生预期外扣费；
- **多账号联动领取**：设置页提供单账号「立即领取」与 **「一键领取全部」**；勾选「每日自动领取免费额度」后，会在启动及每日北京时间 00:00 后自动为所有已登录账号领取每日免费 3000 万 Tokens。

### 关于账号路由策略（2.2.0 起）

在「设置 → SCNet Connect → 活动福利与免费额度」的多账号卡片中，新增 **「账号路由」** 策略切换（持久化到 `$DSH_HOME/scnet-connect-preferences.json` 的 `accountRoutingMode`，重启后保持）：

| 策略 | 行为 |
| --- | --- |
| **首选优先**（默认） | 首选账号有 `SCNet-Max` 免费余量时优先使用首选；首选用尽后自动切换到最快到期账号 |
| **最快到期优先** | 忽略首选账号，每次请求都在所有有余量账号中选择**生效 `SCNet-Max` 额度包最快到期（`expireTime` 最早）**的账号，避免快过期的免费 Token 浪费 |

两种策略都不会修改你的首选账号设置；「最快到期优先」下每次请求都会比较所有账号的到期时间，因此会并发刷新全部账号的额度缓存。

---

## 故障排查

| 现象 | 处理 |
| --- | --- |
| 模型选择器里没有 SCNet Connect | 确认插件已装、profile 的 `dsh.profile.bundles` 里有 `dsh-scnet-connect`，然后触发热重载或重启 DSH |
| 设置页没有 SCNet Connect | 检查插件是否启用，以及 DSH 是否满足当前版本要求 |
| 升级 DSH 后设置页显示 `HTTP 404` / `HTTP 405`，但 provider 已注册 | 旧插件依赖已移除的 `connection.requestRejection`，导致设置页接口没有挂载。2.2.2 起改用 WebServer 的 `auth: 'required'` 与 owner Peer 校验；升级并重新加载插件即可，无需删除账号会话 |
| 在支持图片的模型中发送图片时报 `Image request maxImageBytes must be a positive integer` | 2.2.3 起为 PiAi profile 补齐默认的每图预算分摊数；升级后重试即可。失败发生在本地图片预处理阶段，不表示 SCNet 登录态或图片服务端请求失败 |
| 没有可用模型 | 点「刷新模型」；免客户端模式下登录成功后会自动刷新 |
| 报 `No API key for provider: scnet` | 没有可用凭据：去设置页登录，或装客户端并登录一次 |
| 提示「平台会话已过期」 | 在设置页重新登录一次 |
| 短信收不到 | 确认手机号正确、图形验证码没填错；平台有 60 秒与每小时次数限制 |
| 上游 429 | 插件不屏蔽限流，降低并发或稍等重试 |
| 报 `503` + `code: 10008` / `10009` | 平台侧路由抖动。默认会自动重试；若已被手动关掉 `retryOnTransientErrors`，打开它或稍后重发 |
| 报 `400` + `code: 10013`（`Invalid request parameters`） | 参数错误码，但平台偶尔会拿它包装瞬时抖动。默认做法是**同一请求体第一次遇到时按可重试处理、自动重试一次**；第二次仍报就原样失败（说明确实是参数问题），带上 `request_id` 反馈 |
| 报 `The response stream was interrupted. (request_id: …)` | 上游在流中途掐断了响应。1.2.2 起会自动重试；若在 1.2.1 及更早版本遇到，升级即可。反复出现且重试也没用，就带上 `request_id` 反馈 |
| Token 用量重启后归零 | 1.3.0 的 bug（profile 名读错导致文件名漂移），1.3.1 已修。升级后首次启动会自动迁移旧的无后缀文件，累计数据不会丢 |
| 报 `Cannot read properties of undefined (reading 'length')` | pi-ai 的 `sections` 处理缺陷（system 消息里某个 section 值为 `undefined` 时必崩）。1.3.2 起插件会在调用 pi-ai 前净化 context，不再出现；若在 1.3.1 及更早版本遇到，升级即可 |
| 设置页显示「HTTP 404」，插件未注册 | provider 路由名 `scnet` 被别的 provider 占用了（常见：`llm-pi-ai` 手工配的 `providers.scnet`、旧包 `dsh-scnet` / `dsh-connect-scnet-plus`）。1.3.3 起设置页会直接显示原因和三步修复；旧版本只能看 `$DSH_HOME/scnet-connect-status*.json` 里的 `error` |
| 取消勾选「只显示免费模型」后仍只有 `SCNet-Max` 或模型选择器未更新 | 1.3.4 起关闭「只显示免费模型」或点击「刷新模型」时，会直接调用网关 `GET /models` 获取实时模型列表（免客户端模式同样可用，并缓存到 `$DSH_HOME/scnet-connect-gateway-models.json`），同时通过 `registration.replace` 主动通知 DSH 刷新模型选择器 |
| 调用 `SCNet-Max` 提示免费余量为 0 / 额度已用尽 | 2026-12-08 起需每日领取 3000 万 Tokens 免费额度。2.0.0 起可在「设置 → SCNet Connect」的「活动福利与免费额度」卡片点击「立即领取」（或勾选「每日自动领取免费额度」）；调用 `SCNet-Max` 且专属免费余量 `<= 0` 时会直接拦截并提示领取 |
| 多账号下想优先消耗快到期的免费额度 | 2.2.0 起在「活动福利与免费额度」卡片把「账号路由」切换为「最快到期优先」，会忽略首选账号、每次请求都用最快到期的账号 |

---

## 安全

- **不接收账号密码**：只走短信验证码，密码从不经过插件。
- 登录会话存于 `$DSH_HOME/scnet-session.json`，创建时按 `0600` 打开、退出登录即删除。Windows 上 `chmod` 只切只读位，实际可读性由该目录的 ACL 决定，请自行确认 ACL 没有放开。
- **这两样东西等价于你的账号权限**：不要复制给他人，不要提交进仓库。
- 设置页路由使用 DSH 宿主的监听地址与访问控制，凭据摘要**不返回** Key / Cookie 明文（只给掩码 `sk-NTM4L…MjM=`）；验证码接口仅向通过认证的管理页面返回验证码图片。
- 2.2.2 起，所有设置页 HTTP 路由显式声明 `auth: 'required'`，由 WebServer 检查请求来源和浏览器身份，插件进一步要求 owner Peer。旧宿主保留 `connection.requestRejection` 校验；缺少可用准入能力时返回 503。请勿将本机 DSH 端口直接暴露给不受信任的网络。
- 2.1.1 将凭据摘要、短信登录和多账号管理合并为设置页顶部的「账号与凭据」卡片。
- 若用 `apiKey` 配置项，它以明文存在 profile 的 `cordis.patch.yml` 里，请自行控制权限。

> `sk-` Key 是账号级凭据、与 SCNet 客户端共用，平台没有吊销接口。
> 所以「退出登录」的语义是**停止使用**，不是让 Key 在平台失效；要作废请到 SCNet 平台重置账号凭据。

---

## 卸载

```bash
dsh plugin --profile desktop remove dsh-scnet-connect
```

插件自己的状态文件不会跟着删掉（它们是本机排障/偏好数据，不是包内容），需要时手动清理：

```powershell
Remove-Item "$env:USERPROFILE\.dsh\scnet-connect-status*.json" -ErrorAction SilentlyContinue
Remove-Item "$env:USERPROFILE\.dsh\scnet-connect-suspended.json" -ErrorAction SilentlyContinue
Remove-Item "$env:USERPROFILE\.dsh\scnet-connect-preferences.json" -ErrorAction SilentlyContinue
Remove-Item "$env:USERPROFILE\.dsh\scnet-connect-gateway-models.json" -ErrorAction SilentlyContinue
Remove-Item "$env:USERPROFILE\.dsh\scnet-connect-usage*.json" -ErrorAction SilentlyContinue
Remove-Item "$env:USERPROFILE\.dsh\scnet-session.json" -ErrorAction SilentlyContinue
```

`scnet-session.json` 里有 `sk-` key 与平台 Cookie，不再使用本插件时建议一并删除。

---

## 已知限制

- 免费模型取决于平台：目前只有 `SCNet-Max` 标记为 `free`。
- Token 用量的缓存命中/写入字段取决于上游；SCNet 当前不返回时显示 0。
- 「免费」是平台侧的**限时**政策，不是永久免费；本插件不提供额度，也不绕过计费。
- 插件内**不提供微信扫码**（平台二维码接口对非微信客户端恒返回 402）。
- 用的是未公开的客户端内部接口，SCNet 客户端升级后可能变化。
- 从插件 `2.2.1` 起要求 DSH `0.3.0` 或以上正式版，也支持从 `0.3.0-rc.1` 起的 0.3.0 候选版。DSH `0.2.x` 用户请保留插件 `2.2.0`。
- 上下文窗口按平台实测值声明 1M，但单次请求的 `prompt + max_tokens` 仍受 1,048,576 总量约束；DSH 的自动压缩阈值通常留有余量，若手动调大压缩阈值，接近上限的长对话可能被上游以 `10013` 拒绝。

---

## 开发

```bash
git clone https://github.com/Phoeky/dsh-scnet-connect.git && cd dsh-scnet-connect
node tools/check.mjs            # 自检：凭据、模型目录、账号
node tools/check.mjs --live     # 额外请求一次 /models
npm run check:fetch             # 错误归一化 + 归类 + 流中断改写（离线，无需凭据）
npm run check:catalog           # 模型目录刷新竞态与网关过滤（离线，无需凭据）
npm run check:benefits          # 每日免费额度活动过滤、领取复查与模型余量隔离（离线，无需凭据）
npm run check:offline           # 请求/HTTP 413/登录/token 用量/模型目录/活动福利全部回归（离线，无需凭据）
```

```text
lib/index.js            插件入口：注册 provider、多账号动态路由与免费余量守卫、设置页路由
lib/client.js           浏览器侧：设置页卡片（多账号池 + 活动福利领取）+ 输入框账号徽标
lib/scnet-benefits.js   每日免费 3000 万 Tokens 活动查询、多账号一键/自动领取与最快到期选号
lib/scnet-fetch.js      上游抖动归一化（5xx 伪 invalid_request、流中途中断）
lib/scnet-login.js      免客户端多账号登录与会话池状态机
lib/scnet-platform.js   平台接口封装
lib/scnet-web-login.js  短信登录与验证码
lib/scnet-catalog.js    模型目录发现与过滤
lib/scnet-credential.js 客户端凭据读取
lib/scnet-http.js       设置页 JSON 响应/请求体读取（413 边界）
lib/scnet-models.js     模型描述符
lib/scnet-usage.js      token 用量记录与 pi-ai 事件包装
lib/scnet-usage-path.js 用量/诊断文件路径、profile 名解析与旧文件迁移
tools/fake-gateway.mjs  本地假网关（前 N 次 chat 返回 503/10008，用于复现重试）
tools/check-benefits.mjs 活动过滤、领取复查、自动领取与 SCNet-Max 专属余量断言
tools/check-interrupt.mjs 流中途中断的改写与边界（含字节级一致性、CRLF）
tools/check-http.mjs    请求体超限必须收到 413 / HEAD 语义
tools/check-route-auth.mjs 新旧宿主准入、owner 权限、拒绝请求与方法校验
tools/check-image-budget.mjs DSH 0.3 PiAi 图片预算参数完整性与正数校验
tools/check-login.mjs   登录网络异常、注册 via、pending 复位
tools/check-usage.mjs   用量累加/持久化/中断计数/文件迁移（45 项断言）
```

## License

[MITNC-1.0](LICENSE)
