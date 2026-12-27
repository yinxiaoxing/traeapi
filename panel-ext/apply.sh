#!/bin/sh
set -e
docker cp "$(dirname "$0")/panel-ext.js" agent2api:/app/ui/panel-ext.js
docker exec agent2api sh -lc '
for f in /app/ui/*.html; do
  grep -q "panel-ext" "$f" || sed -i "s#</body>#<script src=\"/panel-ext.js?v=6\" defer></script></body>#" "$f"
  sed -i -E "s#src=\"/panel-ext\.js(\?v=[0-9]+)?\"#src=\"/panel-ext.js?v=6\"#g" "$f"
done
grep -o "panel-ext.js[^\"]*" /app/ui/*.html
wc -c /app/ui/panel-ext.js
'

