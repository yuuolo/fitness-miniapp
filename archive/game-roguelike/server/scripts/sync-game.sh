#!/usr/bin/env bash
# 把 docs/ 里的游戏页同步进服务端静态目录（部署前执行，改完游戏页面必须重跑）
#
#   docs/rogue-game-m1.html   -> deploy/server/public/game/index.html
#   docs/rogue-sprites-lib.js -> deploy/server/public/game/rogue-sprites-lib.js
#
# 这样游戏页与 /api 同源（https://<域名>/game/），不需要额外子域名、证书与反代。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SRC="$ROOT/docs"
DST="$ROOT/deploy/server/public/game"

[ -f "$SRC/rogue-game-m1.html" ] || { echo "缺少 $SRC/rogue-game-m1.html"; exit 1; }
[ -f "$SRC/rogue-sprites-lib.js" ] || { echo "缺少 $SRC/rogue-sprites-lib.js"; exit 1; }

mkdir -p "$DST"
cp "$SRC/rogue-game-m1.html" "$DST/index.html"
cp "$SRC/rogue-sprites-lib.js" "$DST/rogue-sprites-lib.js"

# 冒烟：页面必须引到素材库，否则线上会白屏
grep -q 'rogue-sprites-lib.js' "$DST/index.html" || { echo "index.html 未引用素材库，终止"; exit 1; }

echo "已同步 → $DST"
ls -lh "$DST"
