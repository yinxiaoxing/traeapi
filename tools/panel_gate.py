#!/usr/bin/env python3
"""为脚本插件打开面板原生的「额度明细 / 额度到期」闸门（幂等）。

背景（实测结论，0.1.28/0.1.29 验证）：
  - script-plugin 的 usage 会被 magpie host 归一化，只保留
    available / availableView / balanceView / quotaSources / resets / signIn /
    subscription / unit / user / warnings / windows；credits、wallets、plans 全部丢弃。
  - 面板的账号卡要渲染成「可点按钮 + 总积分明细 + 7 天内到期」，必须
    accounts-domain chunk 里的两个闸门为 true：
        ln(provider) -> accountFeatures[provider].credit_detail
        At(provider) -> accountFeatures[provider].credit_expiry
  - 这两个值由 host 生成。script-plugin 无法声明：实测
    package.json 的 magpie.providers[].capabilities 和 provider 对象里的
    capabilities 都被忽略，accountFeatures 恒为 credit_detail:false / credit_expiry:false。
    所以只能在这两个布尔函数上加一个「只对 traeapi* 生效」的兜底。

影响面：只有 provider id 以 `traeapi` 开头的账号走兜底；其它 provider 逻辑完全不变。
回滚：把同目录下的 *.orig 拷回去，或 docker cp 备份文件覆盖，然后 restart。

用法（宿主机，容器内 /app/ui 不是 bind mount，重建容器后需要重跑）：
  docker cp agent2api:/app/ui/islands/chunks/accounts-domain-CZ40-QL1.js /tmp/d.js
  python3 tools/panel_gate.py /tmp/d.js
  docker cp /tmp/d.js agent2api:/app/ui/islands/chunks/accounts-domain-CZ40-QL1.js
  docker restart agent2api
"""
import os
import shutil
import sys

OLD_LN = 'function ln(e){return!!S(h(e)).creditDetail}'
NEW_LN = ('function ln(e){var __p=h(e),__f=S(__p);'
          'return!!(__f.creditDetail||(__f.usage&&/^traeapi/i.test(String(__p||""))))}')
OLD_AT = 'function At(e){return e?S(e).creditExpiry===!0:!1}'
NEW_AT = ('function At(e){if(!e)return!1;var __f=S(e);'
          'return __f.creditExpiry===!0||(__f.usage&&/^traeapi/i.test(String(e)))}')


def main(path):
    src = open(path, encoding="utf-8").read()
    if NEW_LN in src and NEW_AT in src:
        print("already patched:", path)
        return 0
    if OLD_LN not in src or OLD_AT not in src:
        print("FAILED: gate functions not found, panel build changed; re-derive ln()/At()")
        return 2
    bak = path + ".orig"
    if not os.path.exists(bak):
        shutil.copyfile(path, bak)
    dst = src.replace(OLD_LN, NEW_LN, 1).replace(OLD_AT, NEW_AT, 1)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(dst)
    print("patched:", path, "| pristine backup:", bak)
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(1)
    sys.exit(main(sys.argv[1]))
