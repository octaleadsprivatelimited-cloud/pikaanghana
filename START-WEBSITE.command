#!/bin/zsh
set -e
cd "${0:A:h}"
if curl --silent --fail http://localhost:5190/ > /dev/null; then
  open http://localhost:5190/
  exit 0
fi
docker compose up -d --wait mysql redis
pnpm --dir commerce-api db:deploy
pnpm --dir commerce-api seed
pnpm dev:api &
pikaanghana_api_pid=$!
(
  for pikaanghana_attempt in {1..60}; do
    if curl --silent --fail http://localhost:5190/ > /dev/null; then
      open http://localhost:5190/
      exit 0
    fi
    sleep 1
  done
) &
pikaanghana_browser_waiter_pid=$!
trap 'kill "$pikaanghana_api_pid" "$pikaanghana_browser_waiter_pid" 2>/dev/null || true' EXIT INT TERM
pnpm dev
