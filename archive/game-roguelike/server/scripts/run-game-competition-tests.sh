#!/usr/bin/env bash
# 炼体者闯关赛测试：独立库 gym_gc（基线 / 自动登记 / 并列 / 防作弊 / 手工录入拦截）
set -uo pipefail
cd /opt/gym
PW=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
DB=gym_gc

docker compose exec -T -e PGPASSWORD="$PW" db psql -U postgres -d postgres \
  -c "drop database if exists $DB;" -c "create database $DB;" >/dev/null 2>&1

docker run --rm --network gym_default \
  -e DATABASE_URL="postgres://postgres:${PW}@db:5432/${DB}" \
  -e GAME_TOKEN_SECRET=test-secret \
  gym-server node test/game-competition.js
