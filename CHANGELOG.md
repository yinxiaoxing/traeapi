# 更新日志

格式：每次发布在**顶部**新增一节，写明版本号、日期、变更内容；发版时必须同时提升 `package.json` 的 `version`。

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
