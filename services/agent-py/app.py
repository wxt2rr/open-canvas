from typing import List, Optional, Dict, Any, Literal
import os
import json
import base64
import glob
import httpx
from dotenv import load_dotenv

import time
import asyncio

# Load .env explicitly before other imports that might use config
load_dotenv()

from fastapi import FastAPI, Request, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from langchain_core.messages import HumanMessage, AIMessage, SystemMessage
from logger import logger

logger.info("Starting Agent Service...")

# Asset Store (In-memory for MVP)
ASSET_STORE = {}

FASTAPI_AVAILABLE = True
try:
    app = FastAPI(title="Agent Service (MVP)")
    
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000", "http://127.0.0.1:3000", "*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["*"]
    )
    
    # Mount static directory for uploads
    os.makedirs("static/uploads", exist_ok=True)
    app.mount("/static", StaticFiles(directory="static"), name="static")
    
except Exception:
    FASTAPI_AVAILABLE = False

# Try to import workflow and config
INIT_ERROR = None
try:
    from config import load_config
except ImportError as e:
    print(f"Failed to import config: {e}")
    load_config = lambda: None
    INIT_ERROR = str(e)

try:
    from registry import ModelRegistry
except ImportError as e:
    print(f"Failed to import registry: {e}")
    ModelRegistry = None
    if not INIT_ERROR: INIT_ERROR = str(e)

try:
    from workflow import graph, AgentState
    # Import planner_agent from workflow if possible, or we will instantiate it
    from workflow import planner_agent 
except ImportError as e:
    print(f"Failed to import workflow: {e}")
    graph = None
    AgentState = None
    planner_agent = None
    if not INIT_ERROR: INIT_ERROR = str(e)
except Exception as e:
    print(f"Failed to initialize workflow: {e}")
    graph = None
    planner_agent = None
    if not INIT_ERROR: INIT_ERROR = str(e)

# Queue Worker
from worker import QueueWorker
from queue_manager import QueueManager, TaskStatus
queue_worker = QueueWorker()

@app.on_event("startup")
async def startup_event():
    asyncio.create_task(queue_worker.start())

@app.on_event("shutdown")
def shutdown_event():
    queue_worker.stop()

if FASTAPI_AVAILABLE:
    class ModelInfo(BaseModel):
        id: str
        name: str
        type: Literal["image", "video", "3d", "text", "vision"]
        provider: str
        configured: bool
        description: Optional[str] = None
        capabilities: Dict[str, bool] = {}
        model_config = {'protected_namespaces': ()}

    class SelectionItem(BaseModel):
        id: Optional[str] = None
        bbox: Optional[Dict[str, float]] = None
        type: Optional[str] = None

    class BatchTaskRequest(BaseModel):
        task_ids: List[str]

    class Context(BaseModel):
        selection: List[SelectionItem] = []
        page: Dict[str, float] = {"width": 1600, "height": 900}

    class RunRequest(BaseModel):
        prompt: str
        session_id: Optional[str] = None
        messages: Optional[List[Dict[str, Any]]] = [] # Chat history from backend
        context: Optional[Context] = None
        mode: Optional[str] = None
        model: Optional[str] = Field(None, alias="model_selection")
        assets: Optional[List[Dict[str, Any]]] = None
        language: Optional[str] = "zh"
        user_id: Optional[str] = None
        user_balance: Optional[int] = None
        model_config = {'populate_by_name': True}

    class ModifyTextRequest(BaseModel):
        image_base64: str
        prompt: str
        target_model_id: Optional[str] = "seed-dream-4"

    class ModifyImageRequest(BaseModel):
        image_base64: str
        prompt: str
        mask_base64: Optional[str] = None
        model_id: Optional[str] = "seed-dream-4"
        size: Optional[str] = None
        model_config = {'protected_namespaces': ()}

    class RemoveBackgroundRequest(BaseModel):
        image_base64: str
        model_id: Optional[str] = None
        model_config = {'protected_namespaces': ()}

    @app.exception_handler(Exception)
    async def global_exception_handler(request: Request, exc: Exception):
        print(f"Global error: {exc}")
        return JSONResponse(
            status_code=500,
            content={"message": str(exc), "type": type(exc).__name__},
        )

    @app.post("/tools/edit-text")
    async def edit_text(req: ModifyTextRequest):
        if not ModelRegistry:
            raise HTTPException(status_code=503, detail="Model Registry not initialized")

        registry = ModelRegistry.get_instance()
        # Use target_model_id instead of model_id to avoid Pydantic protected namespace warning
        model_id = req.target_model_id
        model_info = registry.models.get(model_id)
        if not model_info:
            raise HTTPException(status_code=404, detail=f"Model {model_id} not found")

        adapter_cls = model_info["adapter_cls"]
        if not adapter_cls:
            raise HTTPException(status_code=500, detail="Adapter not found for model")

        # Check if configured
        if not model_info["configured"]:
             raise HTTPException(status_code=400, detail=f"Model {model_id} is not configured (missing API key)")

        adapter = adapter_cls(model_info["config"])
        
        try:
            logger.info(f"Calling model {model_id} for text editing...")
            result = adapter.generate(
                prompt=req.prompt,
                init_image=req.image_base64,
                mode="image-to-image",
                strength=0.7 
            )
            return result
        except Exception as e:
            logger.error(f"Error in edit-text: {e}")
            raise HTTPException(status_code=500, detail=str(e))

    @app.post("/tools/edit-image")
    async def edit_image(req: ModifyImageRequest):
        if not ModelRegistry:
            raise HTTPException(status_code=503, detail="Model Registry not initialized")

        registry = ModelRegistry.get_instance()
        model_id = req.model_id
        
        # Fallback to default if not specified or not found
        if not model_id or model_id not in registry.models:
            # Find a model that supports editing (usually TuZi or similar)
            # For now, just try to find one provided by 'tuzi' or 'openai'
            candidates = [m for m in registry.list_models() if m['provider'] in ['tuzi', 'openai'] and m['type'] == 'image']
            if candidates:
                model_id = candidates[0]['id']
            else:
                # Last resort
                model_id = "seed-dream-4"
        
        model_info = registry.models.get(model_id)
        if not model_info:
            raise HTTPException(status_code=404, detail=f"Model {model_id} not found")

        adapter_cls = model_info["adapter_cls"]
        if not adapter_cls:
            raise HTTPException(status_code=500, detail="Adapter not found for model")

        if not model_info["configured"]:
             raise HTTPException(status_code=400, detail=f"Model {model_id} is not configured (missing API key)")

        adapter = adapter_cls(model_info["config"])
        
        try:
            logger.info(f"Calling model {model_id} for image editing...")
            
            # Decode base64 to bytes
            def decode_b64(b64_str):
                if not b64_str: return None
                if "base64," in b64_str:
                    _, encoded = b64_str.split("base64,", 1)
                else:
                    encoded = b64_str
                return base64.b64decode(encoded)

            image_bytes = decode_b64(req.image_base64)
            mask_bytes = decode_b64(req.mask_base64)
            
            # Ensure adapter has edit method
            if not hasattr(adapter, 'edit'):
                 raise HTTPException(status_code=400, detail=f"Model {model_id} does not support editing")

            result = adapter.edit(
                image=image_bytes,
                mask=mask_bytes,
                prompt=req.prompt,
                size=req.size
            )
            return result
        except Exception as e:
            logger.error(f"Error in edit-image: {e}")
            raise HTTPException(status_code=500, detail=str(e))

    @app.post("/tools/remove-background")
    async def remove_background(req: RemoveBackgroundRequest):
        if not ModelRegistry:
            raise HTTPException(status_code=503, detail="Model Registry not initialized")

        registry = ModelRegistry.get_instance()
        model_id = req.model_id
        
        # Fallback to default if not specified or not found
        if not model_id or model_id not in registry.models:
            # Find a model that supports editing/removal
            candidates = [m for m in registry.list_models() if m['provider'] in ['tuzi'] and m['type'] == 'image']
            if candidates:
                model_id = candidates[0]['id']
            else:
                model_id = "seed-dream-4"
        
        model_info = registry.models.get(model_id)
        if not model_info:
            raise HTTPException(status_code=404, detail=f"Model {model_id} not found")

        adapter_cls = model_info["adapter_cls"]
        if not adapter_cls:
            raise HTTPException(status_code=500, detail="Adapter not found for model")

        if not model_info["configured"]:
             raise HTTPException(status_code=400, detail=f"Model {model_id} is not configured (missing API key)")

        adapter = adapter_cls(model_info["config"])
        
        try:
            logger.info(f"Calling model {model_id} for remove background...")
            
            # Decode base64 to bytes
            def decode_b64(b64_str):
                if not b64_str: return None
                if "base64," in b64_str:
                    _, encoded = b64_str.split("base64,", 1)
                else:
                    encoded = b64_str
                return base64.b64decode(encoded)

            image_bytes = decode_b64(req.image_base64)
            
            # Try provider first
            provider_success = False
            result = None
            
            try:
                if hasattr(adapter, 'remove_background'):
                     result = adapter.remove_background(image=image_bytes)
                     provider_success = True
            except NotImplementedError:
                logger.info("Provider does not support remove_background, trying local fallback...")
            except Exception as e:
                logger.warning(f"Provider remove_background failed: {e}, trying local fallback...")

            if provider_success:
                if isinstance(result, dict) and result.get("url"):
                    try:
                        from PIL import Image
                        import io

                        async with httpx.AsyncClient(timeout=30) as client:
                            resp = await client.get(result["url"])
                            resp.raise_for_status()

                        img = Image.open(io.BytesIO(resp.content))
                        if img.mode != "RGBA":
                            img = img.convert("RGBA")

                        bg = Image.new("RGBA", img.size, (255, 255, 255, 255))
                        bg.alpha_composite(img)
                        out = bg.convert("RGB")

                        buf = io.BytesIO()
                        out.save(buf, format="PNG")
                        output_bytes = buf.getvalue()

                        filename = f"rembg-flat-{os.urandom(4).hex()}.png"
                        filepath = os.path.join("static/uploads", filename)
                        with open(filepath, "wb") as f:
                            f.write(output_bytes)

                        port = os.environ.get('AGENT_PORT', '8010')
                        url = f"http://localhost:{port}/static/uploads/{filename}"

                        return {
                            **result,
                            "url": url,
                            "content": (result.get("content") or "Removed background") + " (flattened white bg)",
                        }
                    except Exception as e:
                        logger.warning(f"Provider remove_background postprocess failed: {e}")

                return result

            # Fallback to local rembg
            logger.info("Using local rembg fallback...")
            try:
                from rembg import remove
                from PIL import Image
                import io
                
                input_image = Image.open(io.BytesIO(image_bytes))
                output_image = remove(input_image)

                if output_image.mode != "RGBA":
                    output_image = output_image.convert("RGBA")

                bg = Image.new("RGBA", output_image.size, (255, 255, 255, 255))
                bg.alpha_composite(output_image)
                output_image = bg.convert("RGB")

                buf = io.BytesIO()
                output_image.save(buf, format="PNG")
                output_bytes = buf.getvalue()
                
                # Upload to static/uploads to get a URL
                filename = f"rembg-{os.urandom(4).hex()}.png"
                filepath = os.path.join("static/uploads", filename)
                with open(filepath, "wb") as f:
                    f.write(output_bytes)
                
                port = os.environ.get('AGENT_PORT', '8010')
                # Use request host if possible, otherwise localhost
                # For now hardcode localhost or use relative if frontend supports it (but frontend needs full url usually)
                url = f"http://localhost:{port}/static/uploads/{filename}"
                
                return {
                    "created": int(time.time()),
                    "data": [{"url": url, "revised_prompt": "Background removed locally using rembg"}]
                }
                
            except ImportError:
                 logger.error("rembg not installed")
                 # Fallback to edit if rembg missing? No, user specifically wants remove background.
                 # But we can try the edit fallback as a last resort if rembg fails/missing
                 if hasattr(adapter, 'edit'):
                     logger.info("rembg missing/failed, trying edit with prompt as last resort...")
                     result = adapter.edit(
                        image=image_bytes,
                        prompt="remove background, keep main object only, transparent background",
                        mask=None
                     )
                     return result
                 raise HTTPException(status_code=500, detail="rembg not installed on server and provider fallback failed")
            except Exception as e:
                 logger.error(f"Local background removal failed: {e}")
                 raise HTTPException(status_code=500, detail=f"Local background removal failed: {str(e)}")

        except Exception as e:
            logger.error(f"Error in remove-background: {e}")
            raise HTTPException(status_code=500, detail=str(e))

    @app.get("/models", response_model=List[ModelInfo])
    def get_models():
        if not ModelRegistry:
            return []
            
        registry = ModelRegistry.get_instance()
        # Force refresh if needed to ensure UI sees latest config
        registry.refresh_if_needed(ttl=2)
        
        raw_models = registry.list_models()
        
        models = []
        for m in raw_models:
            # Map registry metadata to ModelInfo
            # Registry keys: id, name, type, provider, capabilities
            models.append({
                "id": m["id"],
                "name": m["name"],
                "type": m["type"],
                "provider": m["provider"],
                "configured": m["configured"],
                "description": m["description"],
                "capabilities": {cap: True for cap in m.get("capabilities", [])}
            })
            
        return models

    @app.get("/tasks/{task_id}")
    async def get_task_status(task_id: str):
        task = queue_worker.queue.get_task(task_id)
        if not task:
            raise HTTPException(status_code=404, detail="Task not found")
        
        # Parse output/error
        result = None
        if task['output_result']:
            result = json.loads(task['output_result'])
            
        return {
            "id": task['id'],
            "status": task['status'],
            "result": result,
            "error": task['error'],
            "created_at": task['created_at']
        }

    @app.post("/tasks/batch")
    async def get_batch_task_status(req: BatchTaskRequest):
        task_ids = req.task_ids
        logger.info(f"Batch status check for {len(task_ids)} tasks: {task_ids}")
        
        tasks = queue_worker.queue.get_tasks_by_ids(task_ids)
        results = []
        found_ids = set()
        
        for task in tasks:
             res = None
             if task['output_result']:
                 try:
                    res = json.loads(task['output_result'])
                 except:
                    res = task['output_result']
             
             results.append({
                 "task_id": task['id'],
                 "status": task['status'],
                 "result": res,
                 "error": task['error']
             })
             found_ids.add(task['id'])
        
        # Fill missing tasks
        for tid in task_ids:
            if tid not in found_ids:
                results.append({
                    "task_id": tid,
                    "status": "not_found",
                    "result": None,
                    "error": "Task not found"
                })
                
        return {"tasks": results}

    @app.post("/run")
    async def run(req: RunRequest):
        if not planner_agent:
            logger.error("Planner Agent is not initialized.")
            return JSONResponse(status_code=503, content={"error": f"Agent workflow not initialized: {INIT_ERROR}"})

        logger.info(f"Received run request. Prompt: {req.prompt[:200]}...")
        
        # Hydrate assets
        if req.assets:
            logger.info(f"Hydrating assets: {len(req.assets)} assets found.")
            for asset in req.assets:
                asset_id = asset.get("id")
                # 1. Try Memory Store
                if asset_id in ASSET_STORE:
                    stored = ASSET_STORE[asset_id]
                    if not asset.get("url"): asset["url"] = stored.get("url")
                    if not asset.get("type"): asset["type"] = stored.get("type")
                    if not asset.get("mime"): asset["mime"] = stored.get("mime")

                # 2. Try Disk (Recovery & DataURL Generation)
                if not asset.get("dataUrl") and asset_id:
                     matches = glob.glob(f"static/uploads/{asset_id}.*")
                     if matches:
                         file_path = matches[0]
                         try:
                             with open(file_path, "rb") as f:
                                 content = f.read()
                                 encoded = base64.b64encode(content).decode("utf-8")
                                 ext = os.path.splitext(file_path)[1].lower()
                                 mime = "image/png"
                                 if ext in [".jpg", ".jpeg"]: mime = "image/jpeg"
                                 elif ext == ".webp": mime = "image/webp"
                                 asset["dataUrl"] = f"data:{mime};base64,{encoded}"
                                 if not asset.get("url"):
                                     filename = os.path.basename(file_path)
                                     port = os.environ.get('AGENT_PORT', '8010') 
                                     asset["url"] = f"http://localhost:{port}/static/uploads/{filename}"
                         except Exception as e:
                             logger.error(f"Failed to load local asset {asset_id}: {e}")

                # 3. Try Remote URL (Backend)
                if not asset.get("dataUrl") and asset.get("url"):
                    url = asset["url"]
                    if "localhost" in url or "127.0.0.1" in url:
                        try:
                            async with httpx.AsyncClient() as client:
                                resp = await client.get(url)
                                if resp.status_code == 200:
                                    content = resp.content
                                    encoded = base64.b64encode(content).decode("utf-8")
                                    mime = resp.headers.get("content-type", "image/png")
                                    asset["dataUrl"] = f"data:{mime};base64,{encoded}"
                        except Exception as e:
                            logger.error(f"Failed to fetch remote asset: {e}")

        # Prepare state
        initial_state = {
            "prompt": req.prompt,
            "session_id": req.session_id,
            "messages": [HumanMessage(content=req.prompt)],
            "config": {"language": req.language or "zh", "mode": req.mode or "agent"},
            "model_selection": req.model,
            "input_assets": req.assets or [],
            "user_id": req.user_id,
            "user_balance": req.user_balance,
            # Required fields initialization
            "context": req.context.dict() if req.context else {},
            "next_agent": "planner", # Start with planner
            "assets": [],
            "logs": [],
            "task_status": "pending"
        }

        async def event_generator():
            try:
                # Stream events from the graph
                async for event in graph.astream_events(initial_state, version="v1"):
                    kind = event["event"]
                    
                    # 1. Stream LLM tokens (Content)
                    if kind == "on_chat_model_stream":
                        # Skip if tagged as hidden
                        tags = event.get("tags", [])
                        if "hidden" in tags:
                            continue
                            
                        chunk = event["data"]["chunk"]
                        if hasattr(chunk, "content") and chunk.content:
                            payload = {"content": chunk.content}
                            yield f"event: message\ndata: {json.dumps(payload)}\n\n"

                    # 2. Handle Chain Outputs (for task_id and state updates)
                    elif kind == "on_chain_end":
                        # Check if this is a node output we care about
                        name = event["name"]
                        output = event["data"]["output"]
                        
                        # If it's the final output of the graph or a key node
                        if output and isinstance(output, dict):
                            # Filter for relevant keys to send to frontend
                            relevant_keys = ["task_id", "task_status", "refined_prompt", "generation_params", "logs", "progress_info", "summary"]
                            filtered_output = {k: v for k, v in output.items() if k in relevant_keys and v is not None}
                            
                            if filtered_output:
                                yield f"event: state_update\ndata: {json.dumps(filtered_output)}\n\n"

            except Exception as e:
                logger.error(f"Streaming error: {e}")
                yield f"event: error\ndata: {json.dumps({'error': str(e)})}\n\n"
            
            yield "event: done\ndata: [DONE]\n\n"

        return StreamingResponse(event_generator(), media_type="text/event-stream")

    @app.post("/assets/upload")
    async def upload_asset(payload: Dict[str, Any]):
        asset_id = "asset-" + os.urandom(4).hex()
        logger.info(f"Upload request received for new asset ID: {asset_id}")
        logger.info(f"Payload keys: {list(payload.keys())}")
        
        # Check for content
        data_url = payload.get("dataUrl") or payload.get("data_url")
        url = payload.get("url")
        
        if data_url:
            logger.info(f"Received dataUrl of length: {len(data_url)}")
            logger.info(f"DataUrl prefix: {data_url[:50]}")
        else:
            logger.warning("No dataUrl in payload")

        final_url = url
        
        if data_url and "base64," in data_url:
            try:
                logger.info(f"Processing base64 data for {asset_id}...")
                # Parse base64
                header, encoded = data_url.split("base64,", 1)
                data = base64.b64decode(encoded)
                
                # Determine extension
                ext = "png"
                if "image/jpeg" in header: ext = "jpg"
                elif "image/png" in header: ext = "png"
                elif "image/webp" in header: ext = "webp"
                
                filename = f"{asset_id}.{ext}"
                # Use absolute path to be sure
                abs_static_dir = os.path.abspath("static/uploads")
                os.makedirs(abs_static_dir, exist_ok=True)
                file_path = os.path.join(abs_static_dir, filename)
                
                logger.info(f"Writing {len(data)} bytes to {file_path}")
                
                with open(file_path, "wb") as f:
                    f.write(data)
                
                if os.path.exists(file_path):
                    logger.info(f"Successfully verified file on disk: {file_path}")
                else:
                    logger.error(f"File verification failed! {file_path} does not exist after write.")
                
                # Construct URL 
                port = os.environ.get('AGENT_PORT', '8010')
                agent_host = os.environ.get('AGENT_HOST', 'localhost')
                # Use request.base_url if available, but here we assume standard structure
                final_url = f"http://{agent_host}:{port}/static/uploads/{filename}"
                
            except Exception as e:
                logger.error(f"Failed to save asset {asset_id}: {e}", exc_info=True)
        else:
            logger.warning(f"No valid dataUrl provided for {asset_id}. Payload keys: {payload.keys()}")
        
        asset_data = {
            "id": asset_id,
            "url": final_url,
            "type": payload.get("type", "user_upload"),
            "mime": payload.get("mime")
        }
        
        ASSET_STORE[asset_id] = asset_data
        logger.info(f"Asset {asset_id} stored in memory. URL: {final_url}")
        
        return {"assetId": asset_id, "url": final_url}

if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get('AGENT_PORT', '8010'))
    uvicorn.run(app, host="0.0.0.0", port=port)
