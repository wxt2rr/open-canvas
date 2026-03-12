#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)

if [ -f "$ROOT_DIR/.env.development" ]; then
  export $(grep -v '^#' "$ROOT_DIR/.env.development" | xargs)
fi

API_PORT=${API_PORT:-8000}
AGENT_PORT=${AGENT_PORT:-8010}
WEB_PORT=${WEB_PORT:-3000}
ADMIN_PORT=${ADMIN_PORT:-3001}
CLICK_SUGGEST_PORT=${CLICK_SUGGEST_PORT:-9527}
OCR_PORT=${OCR_PORT:-8002}

echo "Stopping services..."

# Function to kill by port
kill_port() {
    local port=$1
    local name=$2
    local pid=$(lsof -ti :$port 2>/dev/null || true)
    if [ -n "$pid" ]; then
        echo "Killing $name on port $port (PID: $pid)..."
        kill -9 $pid || true
    else
        echo "$name port $port is free."
    fi
}

# Kill by port first (most reliable)
kill_port $WEB_PORT "Frontend"
kill_port $ADMIN_PORT "Admin"
kill_port $API_PORT "Backend"
kill_port $AGENT_PORT "Agent"
kill_port $OCR_PORT "OCR"

# Fallback: Kill by process name pattern
echo "Cleaning up any remaining processes by name..."
pkill -f 'apps/backend/server.js' || true
pkill -f 'apps/backend/server.cjs' || true
pkill -f 'services/agent-py/app.py' || true
pkill -f 'services/ocr/main.py' || true
pkill -f 'uvicorn app:app' || true
pkill -f 'uvicorn main:app' || true
pkill -f 'next-server' || true
pkill -f 'next-router-worker' || true
# Note: 'npm run dev' often spawns child processes, pkill -f 'apps/web' might be too aggressive or ineffective depending on how it's run.
# But killing the port usually handles the main server.

echo "All services stopped."
