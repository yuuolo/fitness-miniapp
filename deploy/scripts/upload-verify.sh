#!/usr/bin/env bash
# 上传微信「业务域名」校验文件（web-view 必需）
#
# 用法：bash deploy/scripts/upload-verify.sh /path/to/MP_verify_xxxx.txt
#
# 做三件事：
#   1. 把文件放本地 deploy/server/public/verify/（下次 rebuild 会打进镜像）
#   2. scp 到服务器 /opt/gym/server/public/verify/
#   3. 直接 docker cp 进正在跑的 prod 与 staging 容器（立即生效，不用重建）
# 最后用外网地址自检一次。
set -euo pipefail

FILE="${1:-}"
[ -n "$FILE" ] || { echo "用法：bash deploy/scripts/upload-verify.sh /path/to/MP_verify_xxxx.txt"; exit 1; }
[ -f "$FILE" ] || { echo "找不到文件：$FILE"; exit 1; }

BASE="$(basename "$FILE")"
case "$BASE" in
  MP_verify_*.txt) ;;
  *) echo "文件名不符合微信校验文件格式（应为 MP_verify_xxxx.txt）：$BASE"; exit 1 ;;
esac

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DST="$ROOT/deploy/server/public/verify"
mkdir -p "$DST"
cp "$FILE" "$DST/$BASE"

scp -q "$DST/$BASE" "gym:/opt/gym/server/public/verify/$BASE"
ssh gym "docker cp /opt/gym/server/public/verify/$BASE gym-server-1:/app/public/verify/$BASE && \
  docker cp /opt/gym/server/public/verify/$BASE gym-server-staging-1:/app/public/verify/$BASE"

echo "已上传：$BASE"
echo -n "外网自检 https://gym.novrein.com/$BASE -> "
curl -s -o /dev/null -w "%{http_code}\n" "https://gym.novrein.com/$BASE"
echo "内容（应与微信后台显示的一致）："
curl -s "https://gym.novrein.com/$BASE"; echo
