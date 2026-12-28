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

## 账号卡额度显示（windows 两窗口）

脚本插件的 usage 会被 host 归一化，`credits` / `wallets` 一律丢弃，能上账号卡的
只有 `windows` / `available` / `unit` / `subscription` / `signIn`。所以卡片用两个窗口
表达：

| 窗口 | 字段 | 面板显示 |
| --- | --- | --- |
| `积分` | `limit=总量`、`used=总量-可用`、`aside=true` | `剩 X / 共 Y 积分` |
| `7天内到期` | `remaining=limit=7天到期积分`、`runsOutAt=最近到期时间` | `剩 X / X 积分` + 「其中 X 将于 MM-DD 到期」 |

- `aside: true` 让这个窗口不参与「部分窗口偏低」判定，避免 host 用 `used` 反算的
  `remainingPercent` 把整行标红。
- 官方 Trae 的单卡片「总积分 + 7天徽标 + 进度条」取数走 `usage.credits`，脚本插件
  拿不到，只能做到上面这种两行明细。

## 面板闸门（脚本插件必须的一次性设置）

账号卡要渲染成「可点按钮 + 总积分明细 + 7 天内到期」，面板需要两个 provider 能力为 true：

| 闸门 | 面板函数 | 用途 |
| --- | --- | --- |
| `credit_detail` | `ln(provider)` | 允许积分明细弹层 |
| `credit_expiry` | `At(provider)` | 允许按到期时间分组（决定卡片是否可点、是否显示 N 天徽标） |

这两个值由 host 下发的 `accountFeatures` 决定。**script-plugin 无法声明**（0.1.28/0.1.29 实测：
`package.json` 的 `magpie.providers[].capabilities` 与 provider 对象里的 `capabilities`
都被忽略，`accountFeatures` 恒为 `credit_detail:false / credit_expiry:false`）。
所以只能用 `tools/panel_gate.py` 在这两个布尔函数上加一个**只对 `traeapi*` 生效**的兜底。

```bash
docker cp agent2api:/app/ui/islands/chunks/accounts-domain-CZ40-QL1.js /tmp/d.js
python3 tools/panel_gate.py /tmp/d.js
docker cp /tmp/d.js agent2api:/app/ui/islands/chunks/accounts-domain-CZ40-QL1.js
docker restart agent2api
```

- 幂等；首次运行会在同目录留一份 `*.orig` 原文件。
- `/app/ui` 不是 bind mount，**容器重建/换镜像后需要重跑一次**。
- 只对 provider id 以 `traeapi` 开头的账号生效，其它 provider 逻辑完全不变。
- 回滚：`docker cp <备份> agent2api:/app/ui/islands/chunks/accounts-domain-CZ40-QL1.js && docker restart agent2api`。

不应用闸门时：卡片仍会显示「剩 X 积分 / 分窗口额度 / 额度详情」，但不会是可点的
`button.uq-pool-main`，也没有右侧「7天 xxx」徽标。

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
