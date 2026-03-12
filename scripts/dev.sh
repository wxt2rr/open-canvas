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

# Function to check and kill port
check_and_kill_port() {
    local port=$1
    local name=$2
    echo "Checking port $port for $name..."
    local pid=$(lsof -ti :$port 2>/dev/null || true)
    if [ -n "$pid" ]; then
        echo "Port $port is occupied by PID $pid. Killing..."
        kill -9 $pid
        echo "Port $port freed."
    else
        echo "Port $port is free."
    fi
}

# Check and cleanup ports
check_and_kill_port $API_PORT "Backend"
check_and_kill_port $AGENT_PORT "Agent"
check_and_kill_port $WEB_PORT "Frontend"
check_and_kill_port $ADMIN_PORT "Admin"
check_and_kill_port $OCR_PORT "OCR"

echo "Starting backend on port $API_PORT"
( cd "$ROOT_DIR/apps/backend" && npm run dev ) &
BACK_PID=$!

echo "Starting agent on port $AGENT_PORT"
( 
  cd "$ROOT_DIR/services/agent-py"
  if command -v uv >/dev/null 2>&1; then
    echo "Using uv to run agent..."
    # Ensure dependencies are installed
    uv sync
    uv run uvicorn app:app --host 0.0.0.0 --port "$AGENT_PORT" --reload
  else
    echo "uv not found, falling back to python/pip..."
    { command -v uvicorn >/dev/null 2>&1 && python -m uvicorn app:app --host 0.0.0.0 --port "$AGENT_PORT" || python app.py; }
  fi
) &
AGENT_PID=$!

echo "Starting OCR on port $OCR_PORT"
(
  cd "$ROOT_DIR/services/ocr"
  if [ -d ".venv" ]; then
    source .venv/bin/activate
  fi
  
  if command -v uv >/dev/null 2>&1; then
      echo "Using uv to run OCR..."
      # If no venv, create one
      if [ ! -d ".venv" ]; then
          uv venv
          source .venv/bin/activate
      fi
      # Install deps if requirements.txt exists
      if [ -f "requirements.txt" ]; then
          uv pip install -r requirements.txt
      fi
      uv run uvicorn main:app --host 0.0.0.0 --port "$OCR_PORT" --reload
  else
      echo "uv not found, falling back to python..."
      # Check if uvicorn is installed
      if ! command -v uvicorn >/dev/null 2>&1; then
          echo "Installing dependencies..."
          pip install -r requirements.txt
      fi
      python -m uvicorn main:app --host 0.0.0.0 --port "$OCR_PORT" --reload
  fi
) &
OCR_PID=$!

if [ -f "$ROOT_DIR/apps/web/package.json" ]; then
  echo "Starting Next.js web on port $WEB_PORT"
  ( cd "$ROOT_DIR/apps/web" && { [ -f node_modules/.bin/next ] && npm run dev -- -p "$WEB_PORT" || echo "Next.js deps not installed. Run 'pnpm -C apps/web install' to enable dev server."; } ) &
  WEB_PID=$!
  echo "Web PID: $WEB_PID"
fi

if [ -f "$ROOT_DIR/apps/admin/package.json" ]; then
  echo "Starting Admin on port $ADMIN_PORT"
  ( cd "$ROOT_DIR/apps/admin" && npm run dev ) &
  ADMIN_PID=$!
  echo "Admin PID: $ADMIN_PID"
fi

echo "Backend PID: $BACK_PID, Agent PID: $AGENT_PID, OCR PID: $OCR_PID"
echo "API: http://localhost:$API_PORT/"
echo "Agent: http://localhost:$AGENT_PORT/"
echo "OCR: http://localhost:$OCR_PORT/"
echo "Web: http://localhost:$WEB_PORT/ (if Next deps installed)"
echo "Admin: http://localhost:$ADMIN_PORT/"

wait
