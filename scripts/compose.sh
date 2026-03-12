#!/usr/bin/env bash
set -euo pipefail

COMPOSE_FILE=$(cd "$(dirname "$0")/.." && pwd)/infra/docker-compose.yml

case "${1:-}" in
  up)
    docker compose -f "$COMPOSE_FILE" up -d
    ;;
  down)
    docker compose -f "$COMPOSE_FILE" down
    ;;
  logs)
    docker compose -f "$COMPOSE_FILE" logs -f
    ;;
  *)
    echo "Usage: scripts/compose.sh {up|down|logs}"
    exit 1
    ;;
esac

