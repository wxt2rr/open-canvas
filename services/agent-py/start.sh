#!/bin/bash

# Ensure we are in the script directory
cd "$(dirname "$0")"

# Check if .venv exists
if [ ! -d ".venv" ]; then
    echo "Creating virtual environment..."
    python3.12 -m venv .venv
    source .venv/bin/activate
    echo "Installing dependencies..."
    pip install --upgrade pip
    pip install -r requirements.txt
else
    source .venv/bin/activate
fi

# Run the service
echo "Starting Agent Service..."
export AGENT_PORT=8010
uvicorn app:app --host 0.0.0.0 --port 8010 --reload
