# TraeAPI · magpie 脚本插件

把 [Trae](https://www.trae.cn/) 账号接入 agent2api 面板的**原生脚本插件**（不是转接、不是 wasm 包）。
提供 `traeapi` 提供商：模型列表、对话、余额/积分、签到、订阅有效期。

- 仓库：`https://github.com/yinxiaoxing/traeapi`
- 当前版本：见 `package.json`
- 更新记录：见 [CHANGELOG.md](./CHANGELOG.md)

## 功能

| 能力 | 说明 |
| --- | --- |
| 提供商 | `traeapi`，模型/对话/用量/签到 |
| 余额 | 可用积分、积分明细、即将过期合计 |
| 有效期 | 订阅到期时间（读数来自 `ide_user_pay_status` 的 `subscription.expiresAt`） |
| 换票 | `ExchangeToken` 自动刷新，refreshToken 轮换后**落盘**，重启不丢票 |
| 并发 | 同账号换票单飞（inflight 去重），避免自己把自己轮换失效 |
| 失败提示 | `201xx` 直接提示「需重新登录」，不再拼接上游回显的 token 片段 |

## 目录结构

```
package.json     # magpie 清单（name/version/magpie.providers）
index.mjs        # 插件入口
src/
  provider.mjs   # 账号、模型、对话
  account.mjs    # 余额/用量/签到
  token.mjs      # access token 换票 + refreshToken 持久化
  identity.mjs   # 设备身份
  ...
```

## 安装

面板 → 插件 → 在线安装，填：

```
https://github.com/yinxiaoxing/traeapi
```

版本填 `main`（或某个 commit）。安装后面板会记录仓库与 commit，后续可一键更新。
也支持本地安装：把仓库打成 zip，或用 `file:` 指向本地目录。

## 登录账号

1. 面板 → 账号 → 添加账号 → 选择 **TraeAPI**
2. 点击插件给出的授权链接，在浏览器里登录 Trae
3. 登录成功后会跳到 `127.0.0.1:18080/authorize?...`（页面打不开是正常的）
4. 复制地址栏完整地址，粘贴回面板即可添加

> 每个账号是独立会话。请不要让两个程序（例如本插件和 TraeWork2API）共用同一个 refreshToken ——
> Trae 每次换票都会轮换 refreshToken，共用必然导致其中一个报 `20101`。

## 面板 UI 增强（panel-ext）

插件只提供数据，下面三项是**面板前端**行为，随镜像升级容易丢。`panel-ext/` 用独立脚本补回来，不依赖 minified chunk 哈希：

| 功能 | 说明 |
| --- | --- |
| 总积分卡片可点击 | 点分组行「可用合计」弹浮层：组内每个账号的可用、7 天内到期积分、逐条积分到期时间 |
| 即将过期合计 | 分组行补 `即将过期 xxx`；该组账号行没渲染（`本页 0 个`）也会主动查一次 usage 补上 |
| 分组排序 | 工具栏「分组与排序」旁下拉：默认 / 积分 ↓ / 即将过期 ↓，选择记在 localStorage |

```bash
sh panel-ext/apply.sh      # 容器名默认 agent2api，可用 CT=xxx 覆盖
```

面板镜像升级（容器重建）后重跑一次即可。详见 [panel-ext/README.md](./panel-ext/README.md)。

## 更新流程（重要）

每次发布都必须同时做这三件事：

1. 改代码；
2. 提升 `package.json` 的 `version`；
3. 在 [CHANGELOG.md](./CHANGELOG.md) **顶部**新增一条对应版本的记录。

然后：

```bash
git add -A
git commit -m "traeapi x.y.z: <一句话说明>"
git push origin main
```

面板 → 插件 → 检查更新 → 更新。面板按仓库最新 commit 判断是否有更新。

## 常见问题

**余额查询失败：换票失败：20101 Token 无效**
该账号的 refreshToken 已被轮换或失效（历史上换票后没保存新票，或同一 refreshToken 被别的程序用过）。
处理：在面板重新登录该账号。0.1.17 起换票结果会落盘到 `/data/traeapi-tokens`，不会再出现这种情况。

**有效期显示「—」**
该账号没有可用的订阅到期时间，或登录态失效。重新登录后仍为「—」说明账号本身无订阅信息。

**界面渲染异常**
旧版本面板 chunk 的兼容问题。升级面板/插件后按 `Ctrl+F5` 强制刷新一次即可。

## 许可

仅供自有账号接入使用。
