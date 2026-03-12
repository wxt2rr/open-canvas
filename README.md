# Open Lovart Canvas

An infinite canvas with AI-powered capabilities (OCR, Visual Understanding, Smart Editing), designed to be a modern, open-source alternative to tools like Miro or FigJam but with deep AI integration.

## Architecture

The project is a Monorepo containing the following components:

- **Frontend (`apps/web`)**: Next.js 15 + React + TailwindCSS + Fabric.js (Canvas Engine).
- **Backend (`apps/backend`)**: Node.js (Hono) + SQLite. Handles auth, project storage, and collaboration.
- **Agent Service (`services/agent-py`)**: Python (FastAPI). The "Brain" of the canvas, handling complex reasoning, tool calling, and multi-modal tasks.
- **OCR Service (`services/ocr`)**: Python (PaddleOCR). Dedicated service for high-accuracy text detection and recognition.
- **Visual Service (`services/click_suggest`)**: Python (FastSAM + Qwen2-VL). Handles segmentation (SAM) and visual question answering (VLM).

## Quick Start (Local Development)

### Prerequisites
- Node.js >= 18
- Python >= 3.10
- `uv` (Fast Python Package Installer): `curl -LsSf https://astral.sh/uv/install.sh | sh`
- Docker (Optional, for containerized deployment)

### 1. Installation

```bash
# Install Node.js dependencies
npm install

# Install Python dependencies (handled automatically by scripts, or manually via uv)
```

### 2. Configuration

Copy the example environment files:

```bash
cp apps/backend/.env.example apps/backend/.env
cp apps/web/.env.example apps/web/.env.local
cp services/agent-py/.env.example services/agent-py/.env
cp services/click_suggest/.env.example services/click_suggest/.env
cp services/ocr/.env.example services/ocr/.env
```

**Note**: You will need valid API Keys (e.g., OpenAI) for the Agent Service to function fully.

### 3. Run

We provide a script to start all services in parallel for development:

```bash
./scripts/dev.sh
```

- Frontend: http://localhost:3000
- Backend API: http://localhost:8000
- Agent API: http://localhost:8010
- OCR API: http://localhost:8002
- Visual API: http://localhost:9527

### 4. Stop

```bash
./scripts/stop.sh
```

## Deployment (Docker)

(Coming Soon)

## License

MIT
