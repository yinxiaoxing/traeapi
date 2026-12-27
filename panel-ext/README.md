# panel-ext：账号页 UI 增强

插件本身只负责数据（模型 / 对话 / 余额 / 签到），下面三项属于**面板前端**行为，
随面板镜像更新容易丢失。`panel-ext.js` 用一段独立脚本把它们补回来，不依赖 minified chunk 的哈希。

| 功能 | 说明 |
| --- | --- |
| 总积分卡片可点击 | 点分组行的「可用合计」弹浮层：组内每个账号的可用、7 天内到期积分、逐条积分到期时间 |
| 即将过期合计 | 分组行补 `即将过期 xxx`；账号行没渲染（`本页 0 个`）时也会主动查一次 usage 补上 |
| 分组排序 | 工具栏「分组与排序」旁新增下拉：默认 / 积分 ↓ / 即将过期 ↓，选择记在 localStorage |

## 安装

```sh
sh panel-ext/apply.sh          # 默认容器名 agent2api，可用 CT=xxx 覆盖
```

脚本做两件事：

1. `docker cp panel-ext.js <容器>:/app/ui/panel-ext.js`
2. 往 `/app/ui/app.js` 末尾追加 `import("/panel-ext.js").catch(()=>{});`（幂等）

之后浏览器 `Ctrl+F5`。`/app/ui` 在容器重启后保留，所以注入只需一次；
面板镜像升级（容器重建）后重跑 `apply.sh` 即可。

## 数据来源

- `GET /api/accounts` → 分组内账号列表
- `GET /api/accounts/usage?id=<账号id>` → `data.results[0].usage.credits[]`，字段 `remain` / `expireAt`

「即将过期」按 **7 天内到期** 统计（与插件返回的积分有效期一致）。

## 注意

- 只对账号数 ≤ 4 的分组做后台补算，避免一次刷太多 usage 请求；大分组仍由面板自身逻辑展示。
- 补算结果缓存 10 分钟，失败也缓存，避免反复打上游。
- 排序是直接移动 `tbody[data-provider]` 节点实现的，面板重渲染后由 MutationObserver + 2s 定时兜底重排。
