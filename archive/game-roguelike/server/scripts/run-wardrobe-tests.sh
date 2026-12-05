#!/usr/bin/env bash
# 角色档案（装备衣柜）测试：独立库 gym_wardrobe（保存/读取/钳制/对比榜）
set -uo pipefail
cd /opt/gym
PW=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
DB=gym_wardrobe

docker compose exec -T -e PGPASSWORD="$PW" db psql -U postgres -d postgres \
  -c "drop database if exists $DB;" -c "create database $DB;" >/dev/null 2>&1

docker run --rm --network gym_default \
  -e DATABASE_URL="postgres://postgres:${PW}@db:5432/${DB}" \
  gym-server node test/wardrobe.js
