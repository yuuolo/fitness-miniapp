#!/usr/bin/env bash
# 在 staging 镜像里铸一枚测试 game_token（与 staging 相同派生密钥）
cd /opt/gym
WX_S=$(grep '^WX_SECRET=' .env | cut -d= -f2-)
STAGE_PW=$(grep '^STAGING_ADMIN_PASSWORD=' .env | cut -d= -f2-)
docker run --rm --network gym_default \
  -e WX_SECRET="$WX_S" -e ADMIN_PASSWORD="$STAGE_PW" -e MINT_OID="${MINT_OID:-}" \
  gym-server node -e "const tok=require('./lib/game-token');const oid = process.env.MINT_OID || 'testopen123'; process.stdout.write(tok.mintToken(oid).token)"
