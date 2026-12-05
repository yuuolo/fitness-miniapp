#!/usr/bin/env bash
# 游戏数据链路测试：独立库 gym_game（token / 快照 / 存档 / 只读红线）
set -uo pipefail
cd /opt/gym
PW=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
DB=gym_game

docker compose exec -T -e PGPASSWORD="$PW" db psql -U postgres -d postgres \
  -c "drop database if exists $DB;" -c "create database $DB;" >/dev/null 2>&1

docker run --rm --network gym_default \
  -e DATABASE_URL="postgres://postgres:${PW}@db:5432/${DB}" \
  -e GAME_TOKEN_SECRET=test-secret \
  gym-server node test/game.js
