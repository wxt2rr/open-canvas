import time
import json
import asyncio
from langchain_core.messages import AIMessage, SystemMessage, HumanMessage
from langchain_openai import ChatOpenAI
from registry import ModelRegistry
from .state import AgentState
from utils import execute_with_retry
from logger import logger
from config import load_config
from billing import deduct_fee, get_pricing
from queue_manager import QueueManager
from resource_manager import resource_manager

config = load_config()
registry = ModelRegistry.get_instance()
queue = QueueManager("tasks.db")

class VideoSpecialist:
    def __init__(self):
        # Initialize LLM for summary generation
        api_key = config.text_model.api_key or "dummy-key"
        self.llm = ChatOpenAI(
            model=config.text_model.model_name,
            api_key=api_key,
            base_url=config.text_model.base_url,
            temperature=0.7
        )

    async def generate_summary(self, prompt: str, language: str = "zh") -> str:
        """Generate a creative summary of the video generation task."""
        try:
            logger.info("Video Specialist: Generating summary...")
            system_prompt = """You are a creative AI assistant.
Your task is to generate a brief, engaging summary of the video being generated based on the user's request.
The summary should be in the user's language (default to Chinese if not specified).
It should sound like a confirmation that the dynamic vision is understood and being created.
Example: "完成！我已经为您构思了一段视频：红色的跑车在赛道上飞驰..."
Keep it under 50 words."""

            response = await self.llm.ainvoke([
                SystemMessage(content=system_prompt),
                HumanMessage(content=f"User Request: {prompt}\nLanguage: {language}")
            ])
            
            summary = response.content.strip()
            logger.info(f"Video Specialist: Generated summary: {summary}")
            return summary
        except Exception as e:
            logger.error(f"Summary generation failed: {e}")
            return f"正在为您生成视频：{prompt}"

    async def invoke(self, state: AgentState):
        """
        Main entry point for the Agent Workflow.
        Validates request, Calculates cost, Deducts points, and Enqueues task.
        Returns a 'Task Pending' state.
        """
        logger.info("Video Specialist: Preparing task...")
        
        # --- MIDDLEWARE: RESOURCE HYDRATION ---
        selected_id = state.get("selected_resource_id")
        if selected_id:
            logger.info(f"Video Specialist: Hydrating context from resource {selected_id}")
            resource = resource_manager.get_resource(selected_id)
            if resource:
                meta = resource.get("generation_meta", {})
                # Inject Seed
                if "seed" in meta and "seed" not in (state.get("generation_params") or {}):
                     if not state.get("generation_params"): state["generation_params"] = {}
                     state["generation_params"]["seed"] = meta["seed"]
                     logger.info(f"Video Specialist: Inherited seed {meta['seed']}")
                
                # Inject Model if not explicit
                if "model_id" in meta and (not state.get("model_selection") or state.get("model_selection") == "auto"):
                     state["model_selection"] = meta["model_id"]
                     logger.info(f"Video Specialist: Inherited model {meta['model_id']}")
        # --------------------------------------

        # 1. Validation & Model Selection
        prompt = state.get("prompt")
        if not prompt:
            return {
                "messages": [AIMessage(content="Error: No prompt provided for video generation.")],
                "task_status": "failed"
            }

        assets = state.get("input_assets", []) or []
        user_uploads = [a for a in assets if a.get("type") == "user_upload"]
        
        # Model Selection
        model_id = state.get("model_selection")
        if not model_id or model_id == "auto":
            model_id = registry.auto_select_model(prompt, "video", len(user_uploads) > 0)
            logger.info(f"Video Specialist: Auto-selected model {model_id}")
            state["model_selection"] = model_id
            
        if not registry.models.get(model_id):
            return self._error_response(state, f"Model {model_id} not found.")

        # Check Params
        gen_params = state.get("generation_params", {}) or {}
        req_qty = gen_params.get("quantity", 1)
        if req_qty > 1:
            logger.warning(f"Video Specialist: Video generation only supports 1 video at a time. Capping quantity to 1.")
            req_qty = 1
            if not state.get("generation_params"): state["generation_params"] = {}
            state["generation_params"]["quantity"] = 1

        # Billing Check
        user_id = state.get("user_id")
        cost_per_unit = await get_pricing(model_id, "generate_video")
        total_cost = cost_per_unit * req_qty
        logger.info(f"Billing: Estimated cost for {model_id} x {req_qty} is {total_cost} credits.")
        
        if user_id:
            success = await deduct_fee(user_id, total_cost, f"Generated {req_qty} video(s) with {model_id}", {"model": model_id, "prompt": prompt[:50]})
            if not success:
                return self._error_response(state, "Insufficient credits or billing error.")
        else:
            logger.warning("Billing: No user_id found. Skipping deduction (Dev Mode).")

        # Enqueue Task
        def json_default(obj):
            if hasattr(obj, 'dict'): return obj.dict()
            if hasattr(obj, 'json'): return obj.json()
            return str(obj)

        # NOTE: We set next_agent="video_specialist" so the worker knows who to execute
        input_state_json = json.dumps({
            "state": state,
            "next_agent": "video_specialist" 
        }, default=json_default)
        
        task_id = queue.enqueue_task(
            task_type="video_generation",
            model_id=model_id,
            input_state=input_state_json,
            user_id=user_id,
            cost=total_cost
        )
        
        logger.info(f"Video Specialist: Task Enqueued. ID: {task_id}")
        
        # Return State with Task ID
        config_data = state.get("config", {})
        language = config_data.get("language", "zh")
        
        # Generate Summary
        summary = await self.generate_summary(prompt, language)

        msg_content = f"I have started the video generation task. Task ID: {task_id}. Please wait for the result."
        if language == "zh":
            msg_content = f"视频生成任务已创建（ID: {task_id}）。正在为您生成视频，请稍候..."
            
        return {
            # "messages": [AIMessage(content=msg_content)], # Planner will handle the summary
            "task_id": task_id,
            "task_status": "pending",
            "summary": summary, # Pass creative summary back to planner
            "next_agent": "planner" # Route back to planner
        }

    async def execute(self, state: AgentState):
        """
        Executed by the QueueWorker.
        Performs the actual heavy lifting (Generation).
        """
        logger.info("Video Specialist: Executing generation...")
        try:
            prompt = state.get("prompt")
            model_id = state.get("model_selection")
            
            # Prepare Assets
            assets = state.get("input_assets", []) or []
            user_uploads = [a for a in assets if a.get("type") == "user_upload"]
            init_image = None
            if user_uploads:
                init_image = user_uploads[0].get("dataUrl") or user_uploads[0].get("url")
            
            adapter = registry.get_adapter(model_id)
            if not adapter:
                raise ValueError(f"Model {model_id} adapter not found.")
                
            # Process Params (Size/Resolution)
            gen_params = state.get("generation_params", {}) or {}
            req_size = gen_params.get("size")
            req_resolution = gen_params.get("resolution")
            width, height = None, None
            quality = None
            
            if req_size:
                 if "x" in req_size:
                     parts = req_size.split("x")
                     if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                         width, height = int(parts[0]), int(parts[1])
                 elif ":" in req_size:
                      if req_size == "16:9": width, height = 1024, 576
                      elif req_size == "9:16": width, height = 576, 1024
            
            model_config = registry.get_model_config(model_id)
            if req_resolution and req_resolution in model_config.get("supported_resolutions", []):
                quality = req_resolution

            # Execution Logic
            result = None
            
            # 1. Check if adapter supports async submit/poll pattern
            if hasattr(adapter, "submit") and hasattr(adapter, "check_status"):
                logger.info(f"Video Specialist: Submitting async task to {model_id}...")
                task_id = adapter.submit(
                    prompt=prompt, 
                    init_image=init_image,
                    width=width,
                    height=height,
                    quality=quality
                )
                
                # Poll until complete (Blocking the worker thread is fine as it's a background worker)
                logger.info(f"Video Specialist: Polling task {task_id}...")
                max_retries = 60 # 5 minutes approx (5s interval)
                for _ in range(max_retries):
                    await asyncio.sleep(5)
                    status_info = adapter.check_status(task_id)
                    status = status_info["status"]
                    
                    if status == "succeeded":
                        result = status_info["result"]
                        break
                    elif status == "failed":
                        raise ValueError(f"Video generation failed: {status_info.get('error')}")
                    # else: running
                else:
                    raise TimeoutError("Video generation timed out.")
                    
            else:
                # 2. Synchronous/Blocking Generation
                logger.info(f"Video Specialist: Calling blocking generate on {model_id}...")
                def _call_gen():
                    return adapter.generate(
                        prompt=prompt, 
                        init_image=init_image,
                        width=width,
                        height=height,
                        quality=quality
                    )
                result = execute_with_retry(_call_gen)

            # Process Result
            if not result or "url" not in result:
                raise ValueError("No URL returned from video generation.")
                
            logger.info(f"Video Specialist: Generation successful. URL: {result['url']}")
            
            return {
                "assets": [{"type": "video", "url": result["url"], "source": "generation", "metadata": result.get("metadata")}],
                "task_status": "completed"
            }

        except Exception as e:
            logger.error(f"Video Specialist: Execution failed: {e}", exc_info=True)
            raise e

    def _error_response(self, state, message):
        config_data = state.get("config", {})
        language = config_data.get("language", "en")
        if language == "zh" and "Insufficient credits" in message:
             message = "积分不足或扣费失败。"
        elif language == "zh":
             message = f"错误: {message}"
        return {"messages": [AIMessage(content=message)], "task_status": "failed"}
