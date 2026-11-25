#!/usr/bin/env bash
# 通过管理接口切换功能开关（给自动化验证用）
# 用法：toggle-features.sh <preset>
#   all-on            全部开启
#   core-only         只留友圈与我的（健身数据、微信提醒、排行榜、会员挑战、小游戏都关）
#   challenges-off    只关「会员挑战」，排行榜与竞赛保持开启
#   rank-off          只关排行榜与竞赛，会员挑战仍可约
#   notify-off        只关「微信提醒」（不推送、隐藏订阅入口，业务功能照常）
# 注意：键名必须与管理页的开关一致（features.js 的 FEATURES），传未知键会 400
set -uo pipefail
cd /opt/gym
PW_ADMIN=$(sed -n 's/^ADMIN_PASSWORD=//p' .env)
BASE=http://127.0.0.1
PRESET=${1:-all-on}

case "$PRESET" in
  all-on)
    STATE='{"moments":true,"poster":true,"fitness":true,"notify":true,"rank":true,"challenge":true,"webgame":true}' ;;
  core-only)
    STATE='{"moments":true,"poster":true,"fitness":false,"notify":false,"rank":false,"challenge":false,"webgame":false}' ;;
  challenges-off)
    STATE='{"moments":true,"poster":true,"fitness":true,"notify":true,"rank":true,"challenge":false,"webgame":true}' ;;
  rank-off)
    STATE='{"moments":true,"poster":true,"fitness":true,"notify":true,"rank":false,"challenge":true,"webgame":true}' ;;
  notify-off)
    STATE='{"moments":true,"poster":true,"fitness":true,"notify":false,"rank":true,"challenge":true,"webgame":true}' ;;
  *)
    echo "未知预设：$PRESET"; exit 1 ;;
esac

TOKEN=$(curl -sS -m 10 -X POST "$BASE/api/admin/login" \
  -H 'content-type: application/json' \
  --data-binary "{\"password\":\"$PW_ADMIN\"}" \
  | python3 -c "import sys,json;print(json.load(sys.stdin).get('data',{}).get('token',''))")

if [ -z "$TOKEN" ]; then
  echo "登录失败"; exit 1
fi

echo "应用预设：$PRESET"
printf '%s' "$STATE" > /tmp/feature-state.json
python3 - "$TOKEN" <<'PY'
import json, sys, urllib.request

token = sys.argv[1]
state = json.load(open('/tmp/feature-state.json', encoding='utf-8'))
body = json.dumps({'state': state}).encode()
req = urllib.request.Request('http://127.0.0.1/api/admin/features', data=body, method='PUT')
req.add_header('content-type', 'application/json')
req.add_header('x-admin-token', token)
with urllib.request.urlopen(req, timeout=15) as r:
    data = json.loads(r.read().decode())
if data.get('code') != 0:
    print('  失败:', data.get('msg')); raise SystemExit(1)
d = data['data']
print(' ', d.get('summary'))
for f in d['features']:
    print('  %-18s %s' % (f['key'], '开启' if f['enabled'] else '隐藏'))
PY
rm -f /tmp/feature-state.json
