# 更新日志

格式：每次发布在**顶部**新增一节，写明版本号、日期、变更内容；发版时必须同时提升 `package.json` 的 `version`。

## 0.1.31 — 2026-12-28

### 账号卡改成「总积分 + 7天内到期」两个窗口

脚本插件的 usage 会被 host 归一化成固定字段集合，`credits` / `wallets` 被丢弃
（实测返回后 `/api/accounts/usage` 只剩 `available / availableView / balanceView /
quotaSources / resets / signIn / subscription / success / unit / user / warnings /
windows`）。面板里官方 Trae 那种「总积分 + 7天徽标 + 绿橙红进度条」单卡片，取数走
`usage.credits`，脚本插件给不出来。

改成用 `windows` 摆两个数字：

- 窗口 1 `积分`：`limit = 总积分`、`used = 总积分 - 可用`（host 用 `limit - used`
  反算 `remaining`，所以 `used` 必须给），并加 `aside: true`，只做展示，不参与
  「部分窗口偏低」判定（否则 host 算出的 `remainingPercent` 会把整行标成偏低）。
- 窗口 2 `7天内到期`：`remaining = limit = 7 天内到期积分`，`runsOutAt` 指向最近
  一份即将过期积分的到期时间；host 映射成 `expiresAt` / `expiresAmount`，面板自动
  生成「其中 X 将于 MM-DD 到期」。

实测结果：余额列显示 `积分 剩 2481.71 / 2800 积分` 与
`7天内到期 剩 781.71 / 781.71 积分`，状态 `额度充足`，点「额度详情」弹原生
`额度明细`，两窗口都在。

## 0.1.30 — 2026-12-28

### 「有效期」不显示的根因与修复
面板的 `GET /api/accounts?view=index` 对我们账号返回的是
`hasToken: true / hasAccessToken: false / hasRefreshToken: false / longLived: true`，
并且**没有 `expiresAt` 字段** —— 于是「有效期」列只能是 `—`，也不可能续期。

原因：`login()/verify()` 的结果里同时给了 `key`（插件自己的完整凭据 JSON）。host 看到 `key`
就把它当成 opaque token 落库（token 模式 / longLived），`access`、`refresh`、`expires`
全部不当回事。

修复：`authOf()` 与 `login()` 的 resume 分支不再返回 `key`，只返回
`{ type:"success", access, refresh, expires, accountId, uid, metadata }`。
设备信息（device/machine/deviceKey/pub）放 `metadata`，`keyOf()` 用
`refresh + metadata` 还原完整凭据，因此续期链路不变。

注意：
- **已经存在的老账号不会自动变化**（它们落库时只有 token）。要看到「有效期」并启用续期，
  重新添加一次该账号即可（或用面板的重新授权）。
- 旧的 token 模式账号仍然可用：`parseCred()` 继续兼容 `key`。

## 0.1.29 — 2026-12-28

### 结论：`credit_detail` / `credit_expiry` 脚本插件声明不了
两次实测都失败，`accountFeatures` 保持 `credit_detail:false / credit_expiry:false`：

1. `package.json` → `magpie.providers: [{ id, label, order, capabilities: { credit_detail:true, credit_expiry:true, … } }]`
2. `createProvider()` 返回的 provider 对象里加 `capabilities: { … }`

host 对 script-plugin 只下发固定默认能力（`usage:true`，其余 false），`credits/wallets/plans` 也会被归一化丢弃。
所以「可点按钮 + 总积分明细 + 7 天徽标」必须同时满足：
- 插件侧：`balance` + 单 `windows[]`（`runsOutAt/runsOut/outlasts`），0.1.28 已完成；
- 面板侧：两个布尔闸门为 true。

### 新增 `tools/panel_gate.py`
幂等地给 `accounts-domain` chunk 的两个闸门加「只对 `traeapi*` 生效」的兜底：

```bash
docker cp agent2api:/app/ui/islands/chunks/accounts-domain-CZ40-QL1.js /tmp/d.js
python3 tools/panel_gate.py /tmp/d.js
docker cp /tmp/d.js agent2api:/app/ui/islands/chunks/accounts-domain-CZ40-QL1.js
docker restart agent2api
```

- 只影响 provider id 以 `traeapi` 开头的账号，其它 provider 逻辑不变；
- 首次运行留 `*.orig`，一条 `docker cp` 即可回滚；
- `/app/ui` 不是 bind mount，**容器重建后需重跑**。

### 其它
`src/account.mjs` 与 0.1.28 完全一致（本版只补工具与文档）。

## 0.1.28 — 2026-12-28

### 1. 积分卡片改为「数据驱动」，不再依赖任何面板改动
- 实测确认：脚本插件的 `usage` 会被 magpie host 归一化成固定结构，返回里只剩 `available / availableView / balanceView / quotaSources / resets / signIn / subscription / unit / user / warnings / windows`；`credits`、`wallets` 一律被丢弃（`credits n: 0 / wallets n: 0`）。0.1.27 恢复 `wallets` 的做法对脚本插件无效，卡片仍退化。
- 现在只用 host 认可的通道承载账号卡数据：
  - `balance` → 归一化成 `available`（0.1.27 缺这一项时 `available: null`）。
  - `windows[]` → 归一化成 `quotaSources[]` 与 `windows[]`；单窗口且不带 `remainingPercent / resetsAt` 时面板会渲染原生 `button.uq-pool-main`。
  - 到期字段必须用 **`runsOutAt` / `runsOut` / `outlasts`**：host 会把它们映射成 canonical 的 `expiresAt` / `expiresAmount`；直接写 `expiresAt` / `expiresAmount` 会被丢弃（实测为 `null`）。
- 结果（真实账号实测）：卡片为可点的 `button.uq-pool-main`，左侧「剩 2481.71 积分」+ 按剩余比例着色的绿/橙/红进度条，右侧「7天 781.71」徽标；点开是面板原生 `credit-expiry` 明细（「总积分 2,481.71积分 / 即将过期 781.71 / 按天到期」），与官方 `trae` provider 的卡片 DOM 完全同构。
### 2. 修「详情读取超时」
- `account.mjs` 顶部改为静态 `import fs from "node:fs"`；去掉 `ckDayRead` / `ckDayWrite` 里的动态 `await import("node:fs")`。magpie host 对运行时动态 import 不返回，会把 usage 调用挂死，面板表现为「详情读取超时」。
### 3. panel-ext 退役
- 卡片已完全由 usage 数据驱动，不再需要 `panel-ext.js` 注入 `accountFeatures`。仓库保留该目录仅作历史记录，**不要**再往 `/app/ui` 或 `index.html` 里塞任何东西。

## 0.1.27 — 2026-12-28

### 1. 修「有效期不显示」：auth 契约改成面板认的 access/refresh/expires
- authorize / 回调成功原先只返回 `{ type:"success", key:"<整包 cred JSON>" }`，magpie 只从 `access` / `refresh` / `expires`（毫秒时间戳）落库有效期字段，所以面板「有效期」列一直空。
- 新增 `authOf(cred)` 统一产出 `access`（at）、`refresh`（rt）、`expires`（cred.exp 或 JWT exp）、`accountId`、`uid`、`metadata`、`key`；两处登录成功返回值都走它。
- 新增脚本插件 `refresh(auth)` 钩子：按 `keyOf(auth)` 还原凭证 → `accessToken()` 换新 at → 回传新的 access/refresh/expires；换票被拒（20101/20104/20105/invalid/expired）返回 `{ signIn:"expired" }`，网络类失败且原 at 仍有效时返回 `{}` 保号。
- `keyOf()` 兼容面板只回传 `{ refresh, metadata }` 的形态，从 metadata 重建 device / machine / deviceKey / pub。

### 2. 积分卡片恢复「总积分 + 7 天即将过期 + 进度条」
- `usage` 曾误删 `wallets`，导致面板 `tc()` 取不到最大 total 钱包 → 退化成不可点的纯文字（`usage-sum-wrap`）。
- 已恢复 `wallets`（积分池 / SOLO并发 / SOLO套餐 / 官方汇总）：`tc()` 命中后渲染原生 `button.uq-pool-main` —— 左侧「剩 X / 共 Y」、右侧 7 天即将过期徽标、下方按剩余比例着色的进度条；点开是面板原生 `credit-expiry` 明细（trae9 样式）。
- `panel-ext` v10：accountFeatures 用 snake_case（`usage` / `credit_detail` / `credit_expiry` / `expiry`）补齐，并包一层 `wbApp.applyAccounts`，每次 20 秒轮询落地后立刻回补，避免卡片在两态之间闪。

### 3. 现场取证
- `usage` 每次被拉取会落 `/data/traeapi-debug-usage.json`（try/catch 包裹，无写权限时静默跳过），便于核对卡片拿到的 `credits[]` / `wallets[]` 字段。

## 0.1.26 — 2026-12-28

- 修复 package.json：0.1.25 的清单被编辑器写坏（带了 UTF-8 BOM、中文变乱码且字符串未闭合），导致面板「更新 TraeAPI」报 脚本插件清单（package.json）无法解析（第 7 行第 0 列）。已按 0.1.23 的正确清单重建，只改版本号，无 BOM、LF、合法 JSON。
- panel-ext/apply.sh 去掉 BOM。

## 0.1.25 — 2026-12-28

### 1. 添加账号 20101（第二次修复，对齐官方插件的换票实现）
- 官方 `deviceExchange.as` 是**两个身份**：`{ ono9krqynydwx5, IDE_PC, 3.3.99 }` 和 `{ en1oxy7wnw8j9n, SOLO_PC, 0.1.64 }`，同一个 refreshToken 依次试，谁绑定的就由谁通过。之前只用了 SOLO 身份，IDE 登录拿到的票一律回 20101。
- 登录 URL 对齐官方 `trae-cn`：`client_id=ono9krqynydwx5`、`x_device_brand=ASUS TUF Gaming A15 FA507RM_FA507RM`、`x_device_type=windows`、`x_os_version=Windows 10 Pro`、`x_app_version=3.3.65`、`x_env=`、`hide_saas_login=false`，`auth_from=solo` / `login_channel=native_ide`。
- 回调里的 `userJwt`（Cloud-IDE 令牌）现在原样存为 `at`（带 exp）。换票失败不再直接判「添加失败」：有 `userJwt` 或 refreshToken 就先把账号收下，后续调用先用它、之后再重试换票。
- 仍然不回落 `/cloudide/` 旧接口（那是 20101 的来源）。

### 2. 面板卡片（总积分不可点 / 即将过期）
- 根因：`/app/ui/*.html` 里**从来没有**注入过 `panel-ext.js`——之前只把文件放进容器，页面没有引用，所以 v6 的两项都没生效。
- 现在 `index.html` / `m.html` 已引入 `panel-ext.js?v=8`，右下角徽标 `EXT v8`；页面加载后 2 秒内把 `accountFeatures['traeapi-plugin'].creditDetail` 置真并重绘，面板就会渲染**原生** `button.uq-pool-main` + 原生积分明细 popover（trae9 那种），`即将过期 X` 小字由扩展补在卡片里。
- 另把 `accounts-domain-*.js` 的 `creditDetail / creditExpiry` 判定对 `traeapi*` 放行作静态兜底；原文件备份在 `/data/panel-ext-backup/`。
- `decorateSoon` 同时支持 `button` 和 `div` 两种卡片；行上取不到 `data-id` 时按账号名匹配 `/api/accounts`。

### 3. 说明
- 面板已重启以加载新插件代码。
- 浏览器强刷（Ctrl+Shift+R）或 DevTools → Application → Clear site data 后再打开面板，旧 chunk 是 `immutable` 缓存。

## 0.1.24 — 2026-12-27

### 1. 模型数量 12 → 61（对齐官方插件）
- 根因一：`batch_get_detail_param` 不报客户端版本时只返回 12 个配置。现在带完整 IDE 头（`x-app-version` / `x-ide-version` / `x-ide-version-code` / `x-ide-version-type` / `x-device-*` / `x-uid` 等）。
- 根因二：官方会以两个客户端身份各问一遍再合并（SOLO `0.1.69/20260917` + Trae IDE `3.4.30/20261201`），IDE 独有的模型只有第二个身份能看到。
- 根因三：过滤条件写错字段（原用 `max_window`，真实字段是 `context_window_tokens.dev`），导致大部分模型被当作「上下文太小」丢掉。现按官方 `chatModel()` 过滤：`usage === "chat_completion"`、`config_switch !== false`、非 `custom_model*`、非 `is_custom_model`、非 `is_invisible_to_user`。
- 根因四：官方会为 `display_config.max_mode === true` 的模型额外列出 `<id>-max`（1M 窗口）型号，官方插件显示 ~60 个就是 38 个基础型号 + 23 个 Max 型号。现已同步生成。
- 实测（真实账号）：`uniq=107`（0.1.69）/ `uniq=117`（3.4.30），落表 **61 个**。

### 2. 添加账号报「refreshToken 已失效或被轮换（20101）」
- 实测定位：现行 `ExchangeToken` 请求体只有 `ClientID/RefreshToken/DeviceID/PlatformCode/DeviceProof`，上游返回 **HTTP 401 `20405 Device proof required`**；代码随后回落到 `/cloudide/api/v3/trae/oauth/ExchangeToken` 旧接口，旧接口对绑定设备的 refreshToken 一律回 **20101**，于是提示成「refreshToken 失效」。
- 修复：请求体改成官方形态——`ClientSecret` + `DeviceInfo`（`DeviceID`/`MachineID`/`PlatformCode: SOLO_PC`/`ClientVersion: 0.1.64`/`DevicePublicKey`/`DeviceBrand`/`DeviceCPU`/`OSInfo`/`OSVersion`）+ `DeviceProof` + `IDEVersion`；登录域名改为官方的 `api.trae.cn`。
- 不再把 20405 降级到旧 `/cloudide/` 接口（那是 20101 的来源）。设备证明被拒时换一套设备身份重签一次再试。
- `identity.mjs` 现在同时导出公钥（PEM SPKI，官方就是塞这个）；`token.mjs` 在缺少公钥时用 `node:crypto` 从私钥推导。
- 设备身份（device/machine/key/pub）随 refreshToken 一起落盘复用，避免每次换票都换设备被判定为盗用。

### 3. 面板卡片
- 账号卡片上直接显示「即将过期 X」（橙色小字，7 天内到期的积分合计），对齐原生卡片。
- 明细弹层改为面板原生排版：大号可用积分、`7 天内到期`、逐条「名称 / 明天到期|N 天后到期|永久 / 余额」，数字千分位、等宽对齐。
- 徽标 `EXT v6`。

## 0.1.23 — 2026-12-27
- panel-ext v5：接管 traeapi 账号行的只读积分卡片（`div.uq-pill-main` 无 trigger），点击弹「积分明细」；放行 `button` / `aria-haspopup` / `data-slot` / `aria-expanded`，不影响 workbuddy 原生富卡片；弹层按视口自动夹取并二次定位。

## 0.1.22 — 2026-12-27
- panel-ext v4：整张分组卡片（td）可点击，弹层显示总积分合计与 7 天到期合计；点击不会折叠分组；`EXT v4` 徽标。

## 0.1.21 — 2026-12-27
- panel-ext v3：右下角 EXT 自检徽标；右侧浮动排序控件兜底；pointerdown 拦截防折叠；脚本注入 4 个 HTML 入口。

## 0.1.20 — 2026-12-27
- 换票加文件锁 `/data/traeapi-tokens/<id>.lock`，防并发换票互相轮换 refreshToken（20101 Token 无效）。
- 抢锁后重读磁盘最新票；201xx 且盘上票变化时自动重试一次；>60s 陈旧锁自动清理。

## 0.1.19 — 2026-12-27
- 新增 README（安装、登录、更新、常见问题）。
