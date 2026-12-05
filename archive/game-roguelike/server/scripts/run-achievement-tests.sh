#!/usr/bin/env bash
# 炼体者《成就与排行榜》测试：独立库 gym_ach
# 用挂载覆盖代码，确保测的是刚同步过去的最新实现（不必先重建镜像）
set -uo pipefail
cd /opt/gym
PW=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
DB=gym_ach

docker compose exec -T -e PGPASSWORD="$PW" db psql -U postgres -d postgres \
  -c "drop database if exists $DB;" -c "create database $DB;" >/dev/null 2>&1

docker run --rm --network gym_default \
  -v /opt/gym/server/lib:/app/lib:ro \
  -v /opt/gym/server/test:/app/test:ro \
  -v /opt/gym/server/schema.sql:/app/schema.sql:ro \
  -e DATABASE_URL="postgres://postgres:${PW}@db:5432/${DB}" \
  -e GAME_TOKEN_SECRET=test-secret \
  gym-server node test/achievement.js
