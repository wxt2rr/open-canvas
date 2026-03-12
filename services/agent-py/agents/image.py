import os
import base64
import json
import requests
from langchain_core.messages import AIMessage, SystemMessage, HumanMessage
from langchain_openai import ChatOpenAI
from registry import ModelRegistry
from config import load_config
from .state import AgentState
from utils import execute_with_retry
from logger import logger
from billing import deduct_fee, get_pricing
from queue_manager import QueueManager, TaskStatus

config = load_config()
registry = ModelRegistry.get_instance()
# Use relative path or env var for DB path. App usually sets cwd to project root or services/agent-py
# Assuming cwd is services/agent-py based on previous tool outputs
queue = QueueManager("tasks.db")

from resource_manager import resource_manager

def get_image_bytes(url_or_data: str) -> bytes:
    if not url_or_data:
        return b""
    if url_or_data.startswith("data:"):
        try:
            _, encoded = url_or_data.split("base64,", 1)
            return base64.b64decode(encoded)
        except Exception:
            return b""
    elif url_or_data.startswith("http"):
        try:
            resp = requests.get(url_or_data, timeout=30)
            resp.raise_for_status()
            return resp.content
        except Exception as e:
            logger.error(f"Failed to download image: {e}")
            raise e
    return b""

def get_image_area(asset):
    """Calculate image area (width * height)."""
    # 1. Try to use explicit dimensions from frontend
    if asset.get("width") and asset.get("height"):
        return asset["width"] * asset["height"]
    
    # 2. Fallback: Return 0 if dimensions are missing
    # We skip PIL decoding to avoid overhead as requested
    return 0

class ImageSpecialist:
    def __init__(self):
        # Initialize LLM for prompt optimization
        api_key = config.text_model.api_key or "dummy-key"
        self.llm = ChatOpenAI(
            model=config.text_model.model_name,
            api_key=api_key,
            base_url=config.text_model.base_url,
            temperature=0.7
        )

    async def optimize_prompt(self, prompt: str, language: str = "zh") -> str:
        """Optimize the user prompt for image generation."""
        try:
            logger.info("Image Specialist: Optimizing prompt...")
            system_prompt = """You are an expert prompt engineer for AI image generation (Stable Diffusion, Midjourney, DALL-E).
Your task is to analyze the user's request and rewrite it into an optimized English prompt.

Classify the user's intent into one of these 2 categories and follow the corresponding strategy:

1. [Style/Structure Reference] (User wants to mimic the style, composition, or vibe of a reference image)
   - Strategy: Use descriptive language with style keywords (e.g., "In the style of...", "Similar composition to...").
   - Describe the new subject matter clearly.
   - Explicitly mention: "Follow the visual tone and composition of the reference."

2. [New Generation] (User wants to create something new from scratch)
   - Strategy: Output a highly detailed, descriptive prompt.
   - Focus on lighting, composition, texture, mood, and artistic style.

Directly output the optimized English prompt. Do not add explanations or category names."""
            
            response = await self.llm.ainvoke([
                SystemMessage(content=system_prompt),
                HumanMessage(content=f"User request ({language}): {prompt}")
            ], config={"tags": ["hidden"]})
            
            optimized = response.content.strip()
            logger.info(f"Image Specialist: Optimized prompt: {optimized}")
            return optimized
        except Exception as e:
            logger.error(f"Prompt optimization failed: {e}")
            return prompt # Fallback to original

    async def generate_summary(self, original_prompt: str, refined_prompt: str, language: str = "zh") -> str:
        """Generate a creative summary of the image generation task."""
        try:
            logger.info("Image Specialist: Generating summary...")
            system_prompt = """You are a creative AI assistant.
Your task is to generate a brief, engaging summary of the image being generated based on the user's original request and the refined prompt.
The summary should be in the user's language (default to Chinese if not specified).
It should sound like a confirmation that the vision is understood and being created.
Example: "完成！我已经为您构思了一幅画面：一只可爱的红色小猫正在阳光下打盹..."
Keep it under 50 words."""

            response = await self.llm.ainvoke([
                SystemMessage(content=system_prompt),
                HumanMessage(content=f"User Request: {original_prompt}\nRefined Prompt: {refined_prompt}\nLanguage: {language}")
            ])
            
            summary = response.content.strip()
            logger.info(f"Image Specialist: Generated summary: {summary}")
            return summary
        except Exception as e:
            logger.error(f"Summary generation failed: {e}")
            return f"正在为您生成图片：{original_prompt}"

    async def invoke(self, state: AgentState):
        """
        Main entry point for the Agent Workflow.
        Validates request, Calculates cost, Deducts points, and Enqueues task.
        Returns a 'Task Pending' state.
        """
        model_id = "unknown"
        try:
            logger.info("Image Specialist: Preparing task...")
            
            user_id = state.get("user_id")
            original_prompt = state["prompt"]
            
            # --- MIDDLEWARE: RESOURCE HYDRATION ---
            selected_id = state.get("selected_resource_id")
            if selected_id:
                logger.info(f"Image Specialist: Hydrating context from resource {selected_id}")
                resource = resource_manager.get_resource(selected_id)
                if resource:
                    meta = resource.get("generation_meta", {})
                    # Inject Seed
                    if "seed" in meta and "seed" not in (state.get("generation_params") or {}):
                         if not state.get("generation_params"): state["generation_params"] = {}
                         state["generation_params"]["seed"] = meta["seed"]
                         logger.info(f"Image Specialist: Inherited seed {meta['seed']}")
                    
                    # Inject Model if not explicit
                    if "model_id" in meta and (not state.get("model_selection") or state.get("model_selection") == "auto"):
                         state["model_selection"] = meta["model_id"]
                         logger.info(f"Image Specialist: Inherited model {meta['model_id']}")
            # --------------------------------------

            vision_output = state.get("vision_output")
            base_prompt = vision_output if vision_output else original_prompt
            
            # 0. Prompt Optimization
            config_data = state.get("config", {})
            language = config_data.get("language", "zh")
            final_prompt = await self.optimize_prompt(base_prompt, language)

            # 1. Generate Summary
            summary = await self.generate_summary(original_prompt, final_prompt, language)
            
            assets = state.get("input_assets", []) or []
            
            # 1. Candidate Images Logic (Validation only here)
            candidate_images = [a for a in assets if a.get("type") in ["user_upload", "reference_image"]]
            
            # Ensure model registry is up to date
            registry.refresh_if_needed()

            # Get Model Selection
            model_id = state.get("model_selection")
            if not model_id or model_id == "auto":
                model_id = registry.auto_select_model(final_prompt, "image", len(candidate_images) > 0)
                logger.info(f"Image Specialist: Auto-selected model {model_id}")
                # Update state with selected model for the worker
                state["model_selection"] = model_id
                
            if not registry.models.get(model_id):
                return self._error_response(state, f"Model {model_id} not found.")

            # Check Model Config & Quantity
            model_config = registry.get_model_config(model_id)
            gen_params = state.get("generation_params", {}) or {}
            
            req_qty = gen_params.get("quantity", 1)
            max_qty = model_config.get("max_quantity", 1)
            if req_qty > max_qty:
                req_qty = max_qty
                # Update state
                if not state.get("generation_params"): state["generation_params"] = {}
                state["generation_params"]["quantity"] = req_qty
            
            if candidate_images and not model_config.get("supports_reference_image", False):
                # Just warn, don't fail, worker will ignore images
                logger.warning(f"Image Specialist: Model {model_id} does not support reference images.")

            # Billing Check
            cost_per_unit = await get_pricing(model_id, "generate_image")
            total_cost = cost_per_unit * req_qty
            logger.info(f"Billing: Estimated cost for {model_id} x {req_qty} is {total_cost} credits.")
            
            if user_id:
                success = await deduct_fee(user_id, total_cost, f"Generated {req_qty} image(s) with {model_id}", {"model": model_id, "prompt": final_prompt[:50]})
                if not success:
                    return self._error_response(state, "Insufficient credits or billing error.")
            else:
                logger.warning("Billing: No user_id found. Skipping deduction (Dev Mode).")

            # Enqueue Task
            # We need to serialize the state. 
            # Note: messages in state might not be JSON serializable easily if they are objects.
            # We should probably convert them or just rely on what is needed.
            # For simplicity, we assume state is mostly dicts/primitives except messages.
            # We'll rely on the worker to reconstruct what it needs.
            
            # Simple serializer helper
            def json_default(obj):
                if hasattr(obj, 'dict'): return obj.dict()
                if hasattr(obj, 'json'): return obj.json()
                return str(obj)

            # NOTE: We set next_agent="image_specialist" so the worker knows who to execute
            # We inject the OPTIMIZED prompt (English) into the state for the worker
            # But we do NOT update the global state with it, to avoid showing English to the user.
            worker_state = state.copy()
            worker_state["refined_prompt"] = final_prompt

            input_state_json = json.dumps({
                "state": worker_state,
                "next_agent": "image_specialist" 
            }, default=json_default)
            
            task_id = queue.enqueue_task(
                task_type="image_generation",
                model_id=model_id,
                input_state=input_state_json,
                user_id=user_id,
                cost=total_cost
            )
            
            logger.info(f"Image Specialist: Task Enqueued. ID: {task_id}")
            
            # Return State with Task ID and Refined Prompt
            # AND set next_agent="planner" to trigger re-entry summary
            msg_content = f"I have started the task for you. Task ID: {task_id}. Please wait for the result."
            if language == "zh":
                msg_content = f"任务已创建（ID: {task_id}）。正在为您生成 {req_qty} 张图片，请稍候..."
                
            return {
                # "messages": [AIMessage(content=msg_content)], # Planner will handle the summary
                "task_id": task_id,
                "task_status": "pending",
                "refined_prompt": final_prompt, # Pass optimized prompt back to planner
                "summary": summary, # Pass creative summary back to planner
                "next_agent": "planner" # Explicitly route back to planner for summary
            }

        except Exception as e:
            logger.error(f"Image Specialist: Invoke failed: {e}", exc_info=True)
            return self._error_response(state, str(e))

    async def execute(self, state: AgentState):
        """
        Executed by the QueueWorker.
        Performs the actual heavy lifting (Generation).
        """
        model_id = "unknown"
        try:
            logger.info("Image Specialist: Executing generation...")
            
            # Recover params from state
            original_prompt = state.get("prompt")
            if not original_prompt:
                logger.warning(f"Image Specialist: State missing 'prompt'. Keys: {list(state.keys())}")
                # Try to use refined_prompt if available
                original_prompt = state.get("refined_prompt")
                
            if not original_prompt:
                 raise ValueError("Missing 'prompt' in task state.")

            # Check if refined_prompt is already available (from invoke)
            # state passed from invoke has not been updated with return of invoke yet 
            # because queue.enqueue_task used the 'state' variable passed in.
            # But 'invoke' updated 'state["generation_params"]' in place.
            # 'refined_prompt' might not be in 'state' yet if we didn't put it there.
            
            # Check refined_prompt key or fall back to optimization (avoid double optimization if possible)
            # But worker state is snapshot at enqueue time.
            # In invoke, we calculated final_prompt but didn't put it in 'state' dict until return.
            # So here we might need to re-optimize OR better: put it in state before enqueueing.
            
            # Let's assume we need to re-calc or use what we have.
            # Ideally, invoke should have updated state.
            # Let's check invoke again: 
            # state["generation_params"] was updated.
            # final_prompt was calculated.
            
            # If we want to avoid re-optimization, we should trust the prompt in state or re-run it.
            # Re-running is safer if state didn't capture it.
            
            vision_output = state.get("vision_output")
            final_prompt = vision_output if vision_output else original_prompt
            
            # If the state has "refined_prompt", use it?
            if state.get("refined_prompt"):
                 final_prompt = state.get("refined_prompt")
            
            # But wait, did we put it in state in invoke?
            # No, we returned it.
            # So in 'execute', we might not have it.
            # However, 'invoke' calls optimize_prompt. 
            # If we want 'execute' to use it, we should re-optimize OR rely on prompt.
            # Since optimization is cheap compared to generation, re-running is okay-ish, 
            # BUT we want consistency.
            # The 'state' in worker is what was passed to input_state_json.
            
            # Fix: We will assume we need to use the prompt from state.
            # If we want to persist the optimized prompt, we should have updated state["prompt"] or similar.
            # But we didn't.
            # So, let's just re-optimize if needed, or check if 'refined_prompt' is in state.
            
            config_data = state.get("config", {})
            language = config_data.get("language", "zh")
            
            # Optimization logic again (idempotent ideally)
            # But wait, invoke already did it.
            # Let's trust that if we want to save it, we should have.
            # For now, let's just use the prompt as is or optimize again.
            # Re-optimization is safer to ensure quality.
            
            if not state.get("refined_prompt"):
                 final_prompt = await self.optimize_prompt(final_prompt, language)
            else:
                 final_prompt = state.get("refined_prompt")

            assets = state.get("input_assets", []) or []
            model_id = state.get("model_selection") # Should be set by invoke
            
            if not model_id:
                # Fallback if somehow missing
                model_id = registry.auto_select_model(final_prompt, "image", False)
            
            adapter = registry.get_adapter(model_id)
            if not adapter:
                 raise ValueError(f"Model {model_id} adapter not found during execution.")

            # Params
            model_config = registry.get_model_config(model_id)
            gen_params = state.get("generation_params", {}) or {}
            req_qty = gen_params.get("quantity", 1)
            
            # Size/Resolution
            width, height = 1024, 1024
            req_size = gen_params.get("size")
            req_resolution = gen_params.get("resolution")
            
            if req_size:
                 supported_sizes = model_config.get("supported_sizes", [])
                 if "x" in req_size:
                     parts = req_size.split("x")
                     if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                         width, height = int(parts[0]), int(parts[1])
                 elif ":" in req_size:
                      if req_size == "16:9": width, height = 1024, 576
                      elif req_size == "9:16": width, height = 576, 1024
                      elif req_size == "4:3": width, height = 1024, 768
                      elif req_size == "3:4": width, height = 768, 1024
            
            quality = None
            if req_resolution and req_resolution in model_config.get("supported_resolutions", []):
                quality = req_resolution

            # Candidate Images
            candidate_images = [a for a in assets if a.get("type") in ["user_upload", "reference_image"]]
            if candidate_images and not model_config.get("supports_reference_image", False):
                candidate_images = [] # Ignore if not supported

            # Prepare Init Images
            init_image = None
            extra_images = []
            if candidate_images:
                candidate_images.sort(key=get_image_area, reverse=True)
                primary_asset = candidate_images[0]
                init_image = primary_asset.get("dataUrl") or primary_asset.get("url")
                for img in candidate_images[1:]:
                    url = img.get("dataUrl") or img.get("url")
                    if url: extra_images.append(url)
            
            # Generate Loop
            all_new_assets = []
            last_error = None
            
            for i in range(req_qty):
                try:
                    # Check for Mask
                    mask_asset = next((a for a in assets if a.get("type") == "mask"), None)
                    result = None
                    
                    if mask_asset and hasattr(adapter, "edit"):
                         if not candidate_images: raise ValueError("Mask but no source image.")
                         candidate_images.sort(key=get_image_area, reverse=True)
                         source_asset = candidate_images[0]
                         image_bytes = get_image_bytes(source_asset.get("dataUrl") or source_asset.get("url"))
                         mask_bytes = get_image_bytes(mask_asset.get("dataUrl") or mask_asset.get("url"))
                         
                         result = adapter.edit(
                             image=image_bytes,
                             mask=mask_bytes,
                             prompt=final_prompt,
                             size=f"{width}x{height}" if width and height else None,
                             quality=quality
                         )
                    else:
                        result = adapter.generate(
                            prompt=final_prompt, 
                            init_image=init_image, 
                            extra_images=extra_images, 
                            width=width, 
                            height=height,
                            num_outputs=1,
                            quality=quality
                        )
                    
                    images = result.get("images", [])
                    if result.get("image"): images.append(result.get("image"))
                    if result.get("url"): images.append(result.get("url"))
                    
                    for img_url in images:
                        asset_id = f"gen-{os.urandom(4).hex()}"
                        all_new_assets.append({
                            "id": asset_id,
                            "type": "image",
                            "url": img_url,
                            "source": "generated",
                            "model": model_id,
                            "width": width,
                            "height": height
                        })
                except Exception as e:
                    logger.error(f"Error generating batch {i+1}: {e}")
                    last_error = e

            if not all_new_assets:
                 if last_error:
                     # Re-raise the actual error to be caught by worker
                     raise last_error
                 else:
                     raise ValueError("Generation produced no assets (unknown reason).")

            config = state.get("config", {})
            language = config.get("language", "en")
            
            # The synchronous invoke already informed the user.
            # Here we just return the assets.
            
            return {
                "assets": all_new_assets,
                "task_status": "completed"
            }

        except Exception as e:
            logger.error(f"Image Specialist: Execution failed: {e}")
            # Worker catches this and handles refund
            raise e

    def _error_response(self, state, message):
        config = state.get("config", {})
        language = config.get("language", "en")
        if language == "zh" and "Insufficient credits" in message:
             message = "积分不足或扣费失败。"
        elif language == "zh":
             message = f"错误: {message}"
        return {"messages": [AIMessage(content=message)], "task_status": "failed"}
