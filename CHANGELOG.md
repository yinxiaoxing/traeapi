# 更新日志

格式：每次发布在**顶部**新增一节，写明版本号、日期、变更内容。
发版时必须同时提升 `package.json` 的 `version`。

## 0.1.20 — 2026-12-27
- 换票加文件锁（`/data/traeapi-tokens/<id>.lock`）：宿主按请求重建模块实例时进程内单飞会失效，
  并发换票会互相把 refreshToken 轮换掉，表现为 `20101 Token 无效：refresh`
- 拿到锁后重读磁盘上的最新 refreshToken / accessToken，别的实例刚换过就直接复用
- 换票命中 201xx 且盘上票已变化时，用最新 refreshToken 自动重试一次
- 陈旧锁（>60s）自动清理，避免进程被杀后卡死

## 0.1.19 — 2026-12-27
- 新增 `README.md`（安装、登录、更新流程、常见问题）
- 新增本 `CHANGELOG.md`，此后每次更新都必须记录
- 修复 `package.json` 中 `magpie.summary.zh` 的乱码字符

## 0.1.18 — 2026-12-27
- `201xx` 换票失败时直接给出「需重新登录」提示，不再把上游回显的 token 片段拼进报错
- 失败信息统一截断到 160 字符，避免日志被整段 token 污染

## 0.1.17 — 2026-12-27
- refreshToken 轮换结果持久化到 `/data/traeapi-tokens/<sha256(uid|device|rt)[:24]>.json`
- 同账号换票加 inflight 单飞，避免并发请求互相把 refreshToken 轮换掉
- 取 token 时优先使用磁盘上的最新 refreshToken，而不是凭据里的旧票
- 仓库改成「包仓库」形态：根部即插件包（`package.json` + `index.mjs` + `src/`），支持面板 `github:` 原生安装/更新

## 0.1.16 — 2026-12-27
- 签到改用官方 UG 接口所需请求头，修复 `code-9004 提交的订单参数不正确`
- 余额查询补上订阅信息解析（`subscription.expiresAt`），供面板「有效期」列显示
- 修复积分明细聚合导致的「界面渲染异常」（合计组件拿到空 `count` 崩溃）

## 0.1.15 — 2026-12-26
- 新增每日签到与签到状态展示
- 积分入账核对（签到后回读积分差额）

## 0.1.0 — 2026-12-25
- 首个版本：Trae 账号登录（authorize 回调粘贴）、模型列表、对话、余额查询
