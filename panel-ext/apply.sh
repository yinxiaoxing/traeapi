#!/bin/sh
# 面板 UI 增强（组额度明细 / 即将过期合计 / 分组排序）一键注入
# 用法：在仓库根目录执行  sh panel-ext/apply.sh
set -e
DIR=$(cd "$(dirname "$0")" && pwd)
CT=${CT:-agent2api}

docker cp "$DIR/panel-ext.js" "$CT:/app/ui/panel-ext.js"
docker exec "$CT" sh -lc '
cp -a /app/ui/app.js /app/ui/app.js.bak-panext-$(date +%H%M%S) 2>/dev/null || true
grep -q "panel-ext.js" /app/ui/app.js || printf "\nimport(\"/panel-ext.js\").catch(()=>{});\n" >> /app/ui/app.js
'
echo "panel-ext applied -> 浏览器 Ctrl+F5 刷新即可"
