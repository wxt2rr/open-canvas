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
    if asset.get("width") and asset.get("height"):
        return asset["width"] * asset["height"]
    return 0

class ImageEditingSpecialist:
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
        """Optimize the user prompt for image editing/modification."""
        try:
            logger.info("Image Editing Specialist: Optimizing prompt...")
            system_prompt = """You are an expert AI image editor.
Your task is to analyze the user's request to MODIFY an existing image and rewrite it into an optimized English prompt.

Strategy:
- Use instruction-based language (e.g., "Change X to Y", "Replace X with Y", "Make the image more...").
- MANDATORY: Add a strong constraint at the end: "Keep the rest of the image, background, and composition unchanged."
- Enhance the description of the modified element for better visual quality.

Directly output the optimized English prompt. Do not add explanations."""
            
            response = await self.llm.ainvoke([
                SystemMessage(content=system_prompt),
                HumanMessage(content=f"User modification request ({language}): {prompt}")
            ], config={"tags": ["hidden"]})
            
            optimized = response.content.strip()
            logger.info(f"Image Editing Specialist: Optimized prompt: {optimized}")
            return optimized
        except Exception as e:
            logger.error(f"Prompt optimization failed: {e}")
            return prompt # Fallback to original

    async def generate_summary(self, original_prompt: str, refined_prompt: str, language: str = "zh") -> str:
        """Generate a creative summary of the image editing task."""
        try:
            logger.info("Image Editing Specialist: Generating summary...")
            system_prompt = """You are a creative AI image editor.
Your task is to generate a brief, engaging summary of the MODIFICATION being applied based on the user's request.
The summary should be in the user's language (default to Chinese if not specified).
It should sound like a professional editor confirming the change.
Example: "收到！正在为您将画面中的小猫修改为一只可爱的小狗，同时保持背景不变..."
Keep it under 50 words."""

            response = await self.llm.ainvoke([
                SystemMessage(content=system_prompt),
                HumanMessage(content=f"User Request: {original_prompt}\nRefined Prompt: {refined_prompt}\nLanguage: {language}")
            ])
            
            summary = response.content.strip()
            logger.info(f"Image Editing Specialist: Generated summary: {summary}")
            return summary
        except Exception as e:
            logger.error(f"Summary generation failed: {e}")
            return f"正在为您修改图片：{original_prompt}"

    async def invoke(self, state: AgentState):
        """
        Main entry point for the Editing Agent Workflow.
        """
        model_id = "unknown"
        try:
            logger.info("Image Editing Specialist: Preparing task...")
            
            user_id = state.get("user_id")
            original_prompt = state["prompt"]
            
            # --- MIDDLEWARE: RESOURCE HYDRATION ---
            selected_id = state.get("selected_resource_id")
            if selected_id:
                logger.info(f"Image Editing Specialist: Hydrating context from resource {selected_id}")
                resource = resource_manager.get_resource(selected_id)
                if resource:
                    meta = resource.get("generation_meta", {})
                    # Inject Seed if not present (to keep consistency if desired, though editing usually needs new seed or specific handling)
                    # For modification, keeping seed might help structure, but changing content usually requires variation.
                    # We'll leave seed management to the user/params for now.
                    
                    # Inject Model if not explicit
                    if "model_id" in meta and (not state.get("model_selection") or state.get("model_selection") == "auto"):
                         state["model_selection"] = meta["model_id"]
                         logger.info(f"Image Editing Specialist: Inherited model {meta['model_id']}")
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
            
            # --- HYDRATION FIX: Merge Planner's found asset if not already in input_assets ---
            # Planner might have put the found asset in state["input_assets"] before calling this agent,
            # BUT LangGraph state updates are merged.
            # If Planner returned {"input_assets": [...]}, it should be here.
            # However, if Planner's return was not merged correctly or overwritten, we might miss it.
            # Let's double check if we need to pull from somewhere else or trust state.
            
            # In modification flow, Planner specifically injects 'input_assets' if it finds historical ones.
            # But let's also check if we have a selected_resource_id that we should hydrate explicitly as an asset
            # if it's not in the list.
            if selected_id and not any(a.get("resource_id") == selected_id or a.get("id") == selected_id for a in assets):
                 logger.info(f"Image Editing Specialist: Explicitly adding hydrated resource {selected_id} to assets.")
                 # We already fetched 'resource' above for meta
                 if 'resource' in locals() and resource:
                     hydrated_asset = {
                         "type": "reference_image",
                         "url": resource.get("image_url"),
                         "id": resource.get("resource_id"),
                         "storage_path": resource.get("storage_path"),
                         "source": "hydration_fix"
                     }
                     assets.append(hydrated_asset)
                     # Update state assets so worker gets it too
                     state["input_assets"] = assets
            # ---------------------------------------------------------------------------------

            # 1. Candidate Images Logic
            # We MUST have a reference image for editing
            candidate_images = [a for a in assets if a.get("type") in ["user_upload", "reference_image"]]
            
            if not candidate_images:
                return self._error_response(state, "No reference image found for editing. Please select an image to modify.")

            # Ensure model registry is up to date
            registry.refresh_if_needed()

            # Get Model Selection
            model_id = state.get("model_selection")
            if not model_id or model_id == "auto":
                model_id = registry.auto_select_model(final_prompt, "image", True) # Force reference support
                logger.info(f"Image Editing Specialist: Auto-selected model {model_id}")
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
                if not state.get("generation_params"): state["generation_params"] = {}
                state["generation_params"]["quantity"] = req_qty
            
            if not model_config.get("supports_reference_image", False):
                # Fallback or Error? 
                # If model doesn't support ref image, we can't edit.
                return self._error_response(state, f"Model {model_id} does not support image modification.")

            # Billing Check
            cost_per_unit = await get_pricing(model_id, "generate_image") # Assume same price for now
            total_cost = cost_per_unit * req_qty
            logger.info(f"Billing: Estimated cost for {model_id} x {req_qty} is {total_cost} credits.")
            
            if user_id:
                success = await deduct_fee(user_id, total_cost, f"Edited {req_qty} image(s) with {model_id}", {"model": model_id, "prompt": final_prompt[:50]})
                if not success:
                    return self._error_response(state, "Insufficient credits or billing error.")
            else:
                logger.warning("Billing: No user_id found. Skipping deduction (Dev Mode).")

            # Enqueue Task
            def json_default(obj):
                if hasattr(obj, 'dict'): return obj.dict()
                if hasattr(obj, 'json'): return obj.json()
                return str(obj)

            worker_state = state.copy()
            worker_state["refined_prompt"] = final_prompt

            input_state_json = json.dumps({
                "state": worker_state,
                "next_agent": "image_editing_specialist" 
            }, default=json_default)
            
            task_id = queue.enqueue_task(
                task_type="image_editing", # Distinct task type if needed, but worker handles by agent name
                model_id=model_id,
                input_state=input_state_json,
                user_id=user_id,
                cost=total_cost
            )
            
            logger.info(f"Image Editing Specialist: Task Enqueued. ID: {task_id}")
            
            # Return State
            return {
                "task_id": task_id,
                "task_status": "pending",
                "refined_prompt": final_prompt,
                "summary": summary,
                "next_agent": "planner" 
            }

        except Exception as e:
            logger.error(f"Image Editing Specialist: Invoke failed: {e}", exc_info=True)
            return self._error_response(state, str(e))

    async def execute(self, state: AgentState):
        """
        Executed by the QueueWorker.
        Performs the actual modification/inpainting.
        """
        try:
            logger.info("Image Editing Specialist: Executing modification...")
            
            final_prompt = state.get("refined_prompt") or state.get("prompt")
            
            # Re-optimize if missing (safety net)
            if not state.get("refined_prompt"):
                config_data = state.get("config", {})
                language = config_data.get("language", "zh")
                final_prompt = await self.optimize_prompt(final_prompt, language)
            
            assets = state.get("input_assets", []) or []
            model_id = state.get("model_selection")
            
            # Load Adapter
            adapter = registry.get_adapter(model_id)
            if not adapter:
                 raise ValueError(f"Model {model_id} adapter not found.")

            # Params
            gen_params = state.get("generation_params", {}) or {}
            req_qty = gen_params.get("quantity", 1)
            
            # Prepare Reference Images
            candidate_images = [a for a in assets if a.get("type") in ["user_upload", "reference_image"]]
            candidate_images.sort(key=get_image_area, reverse=True)
            
            init_image_url = None
            if candidate_images:
                init_image_url = candidate_images[0].get("dataUrl") or candidate_images[0].get("url")
            
            if not init_image_url:
                raise ValueError("No reference image for editing.")
                
            init_image_bytes = get_image_bytes(init_image_url)

            # Execution
            # We prefer 'edit' if available (Inpainting/InstructPix2Pix), else 'generate' with init_image (Img2Img)
            # Most current adapters use 'generate' with 'init_image' for Img2Img.
            
            # Check for Mask
            mask_asset = next((a for a in assets if a.get("type") == "mask"), None)
            
            result = None
            
            # 1. Mask-based Editing (Inpainting)
            if mask_asset and hasattr(adapter, "edit"):
                mask_bytes = get_image_bytes(mask_asset.get("dataUrl") or mask_asset.get("url"))
                result = adapter.edit(
                    image=init_image_bytes,
                    mask=mask_bytes,
                    prompt=final_prompt,
                    size="1024x1024", # TODO: Respect aspect ratio of init image
                    quality=gen_params.get("resolution")
                )
            
            # 2. Global Editing (Img2Img)
            else:
                # For modification, we usually want high strength (low similarity to original if changing subject) 
                # or low strength (high similarity if changing style).
                # But 'modification' usually implies structural changes or object replacement.
                # Standard Img2Img might need careful strength tuning.
                # For now, we rely on the adapter's default or params.
                
                # If adapter has 'edit' but we provided no mask, maybe it supports instruction editing?
                # Some adapters might support edit(image, prompt) without mask for Pix2Pix.
                # Let's check adapter signature dynamically or just try generate with init_image.
                
                # Convert bytes to base64 string for adapters (TuZi, OpenAI, etc expect string)
                init_image_str = None
                if init_image_bytes:
                    b64_data = base64.b64encode(init_image_bytes).decode('utf-8')
                    init_image_str = f"data:image/png;base64,{b64_data}"

                # We'll use generate with init_image which triggers Img2Img in most of our adapters.
                result = adapter.generate(
                    prompt=final_prompt,
                    negative_prompt="blurry, bad quality, distortion",
                    width=1024, # Should ideally match init image aspect
                    height=1024,
                    num_outputs=req_qty,
                    init_image=init_image_str,
                    strength=gen_params.get("strength", 0.75) # Default strength for modification
                )

            # Process result (Adapter returns dict, not object)
            generated_images = []
            if isinstance(result, dict):
                if result.get("images"): generated_images.extend(result.get("images"))
                if result.get("image"): generated_images.append(result.get("image"))
                if result.get("url"): generated_images.append(result.get("url"))
            # Fallback if adapter returns object
            elif hasattr(result, "assets"):
                 return {
                    "assets": result.assets,
                    "messages": [AIMessage(content=f"Edited {len(result.assets)} image(s).")],
                    "task_status": "completed"
                }

            new_assets = []
            for img_url in generated_images:
                asset_id = f"edit-{os.urandom(4).hex()}"
                new_assets.append({
                    "id": asset_id,
                    "type": "image",
                    "url": img_url,
                    "source": "generated",
                    "model": model_id,
                    "width": 1024,
                    "height": 1024
                })

            return {
                "assets": new_assets,
                "messages": [AIMessage(content=f"Edited {len(new_assets)} image(s).")],
                "task_status": "completed"
            }

        except Exception as e:
            logger.error(f"Image Editing Execution failed: {e}", exc_info=True)
            raise e

    def _error_response(self, state, error_msg):
        return {
            "messages": [AIMessage(content=f"Error: {error_msg}")],
            "task_status": "failed",
            "next_agent": "planner"
        }
