import asyncio
import json
import traceback
import httpx
import os
from logger import logger
from queue_manager import QueueManager, RateLimiter
from registry import ModelRegistry
from agents.planner import PlannerAgent
from agents.image import ImageSpecialist
from agents.image_editing import ImageEditingSpecialist
from agents.video import VideoSpecialist
from agents.three_d import ThreeDSpecialist
from agents.ppt import PPTSpecialist
from resource_manager import resource_manager

# Initialize agents
planner_agent = PlannerAgent()
image_agent = ImageSpecialist()
image_editing_agent = ImageEditingSpecialist()
video_agent = VideoSpecialist()
three_d_agent = ThreeDSpecialist()
ppt_agent = PPTSpecialist()

# Map agent names to instances
AGENTS = {
    "image_specialist": image_agent,
    "image_editing_specialist": image_editing_agent,
    "video_specialist": video_agent,
    "three_d_specialist": three_d_agent,
    "ppt_specialist": ppt_agent
}

class QueueWorker:
    def __init__(self, db_path="tasks.db"):
        self.queue = QueueManager(db_path)
        self.rate_limiter = RateLimiter()
        self.running = False
        
        # Ensure registry is loaded
        if ModelRegistry:
            ModelRegistry.get_instance()

    async def start(self):
        self.running = True
        logger.info("QueueWorker started...")
        while self.running:
            try:
                task = self.queue.get_pending_task()
                if not task:
                    await asyncio.sleep(1)
                    continue

                logger.info(f"Processing task {task['id']} (Type: {task['task_type']})")
                self.queue.mark_processing(task['id'])

                # 1. Rate Limiting
                model_id = task['model_id']
                provider = "default"
                qps = 2.0
                rate_limit_key = "default"

                if ModelRegistry:
                    registry = ModelRegistry.get_instance()
                    model_info = registry.models.get(model_id)
                    if model_info:
                        provider = model_info.get("provider", "default")
                        qps = float(model_info.get("qps", 2.0))
                        # Use provider + model_name (implementation ID) as key for granular control
                        impl_model_id = model_info.get("config", {}).get("model_name", model_id)
                        rate_limit_key = f"{provider}:{impl_model_id}"
                    else:
                        rate_limit_key = provider
                
                await self.rate_limiter.acquire(rate_limit_key, rate=qps)

                # 2. Execution
                input_data = json.loads(task['input_state'])
                # Extract inner state if wrapped
                if "state" in input_data and "next_agent" in input_data:
                    state = input_data["state"]
                    next_agent_name = input_data["next_agent"]
                else:
                    state = input_data
                    next_agent_name = input_data.get("next_agent")
                
                agent = AGENTS.get(next_agent_name)
                if not agent:
                    raise ValueError(f"Unknown agent: {next_agent_name}")

                # Run the specialist agent
                logger.info(f"Invoking {next_agent_name}...")
                execution_result = {}
                if hasattr(agent, "execute"):
                    if asyncio.iscoroutinefunction(agent.execute):
                        execution_result = await agent.execute(state)
                    else:
                        execution_result = agent.execute(state)
                elif asyncio.iscoroutinefunction(agent.invoke):
                    execution_result = await agent.invoke(state)
                else:
                    execution_result = agent.invoke(state)
                
                # Merge execution result into state
                if isinstance(execution_result, dict):
                    new_state = state.copy()
                    new_state.update(execution_result)
                else:
                    # Fallback if agent returns something else (unlikely for our agents)
                    new_state = execution_result

                # 3. Completion (Direct)
                # We do NOT call Planner here. The Specialist result is final.
                
                # Extract assets and messages directly from the execution result
                # Note: 'new_state' is the merged state.
                
                # Specialist usually returns: {"assets": [...], "messages": [...], "task_status": "completed"}
                assets = new_state.get("assets", [])
                
                # We can construct a simple result object.
                # The 'messages' from Specialist (like "Generated 4 images") are good to keep if available,
                # but typically for the frontend Task API, we mostly care about 'assets'.
                # The chat UI has already received the "Task Started" message via the synchronous flow.
                # The 'messages' here might be used if the frontend polls for "completion message".
                
                result_messages = []
                if new_state.get("messages"):
                    # Convert LangChain messages to dicts if needed, or just extract content
                    for msg in new_state["messages"]:
                        if hasattr(msg, "content"):
                            result_messages.append({"role": "assistant", "content": msg.content, "type": "summary"})
                        elif isinstance(msg, dict):
                            result_messages.append(msg)
                
                if not result_messages:
                    result_messages.append({"role": "assistant", "content": "Task completed.", "type": "summary"})

                # --- SAVE RESOURCES TO GRAPH ---
                session_id = state.get("session_id", "default_session")
                parent_id = state.get("selected_resource_id") # If modification
                
                for asset in assets:
                    if asset.get("type") in ["image", "video"]:
                        url = asset.get("url")
                        if url:
                            # Construct Meta
                            meta = {
                                "prompt": state.get("prompt", ""),
                                "model_id": state.get("model_selection", "unknown"),
                                "seed": state.get("generation_params", {}).get("seed", -1),
                                "cfg_scale": state.get("generation_params", {}).get("cfg_scale", 7.0),
                                "generation_params": state.get("generation_params", {})
                            }
                            
                            # Generate semantic slug from prompt
                            import re
                            prompt_text = state.get("prompt", "")
                            slug_hint = None
                            if prompt_text:
                                # Remove special chars but keep spaces
                                clean = re.sub(r'[^a-zA-Z0-9\s]', '', prompt_text)
                                words = clean.split()
                                stop_words = {"a", "an", "the", "in", "on", "at", "with", "of", "to", "for", "is", "are", "and", "or", "make", "create", "generate"}
                                keywords = [w for w in words if w.lower() not in stop_words]
                                if keywords:
                                    slug_hint = "_".join(keywords[:4])

                            new_id = resource_manager.add_resource(
                                session_id=session_id,
                                image_url=url,
                                meta=meta,
                                parent_id=parent_id,
                                slug_hint=slug_hint
                            )
                            asset["resource_id"] = new_id # Inject ID back to asset for frontend
                            logger.info(f"Worker: Registered new resource {new_id}")
                # -------------------------------

                # Clean up state for serialization
                # Remove non-serializable objects from full_state before saving
                serializable_state = {}
                for k, v in new_state.items():
                    if k == "messages":
                         # Convert messages to list of dicts
                         msgs = []
                         for m in v:
                             if hasattr(m, "content"):
                                 msgs.append({"role": "assistant" if m.type=="ai" else "user", "content": m.content})
                             elif isinstance(m, dict):
                                 msgs.append(m)
                             else:
                                 msgs.append(str(m))
                         serializable_state[k] = msgs
                    elif isinstance(v, (str, int, float, bool, list, dict, type(None))):
                        # Simple check, might need deep recursion but usually top-level is enough for our states
                        try:
                            json.dumps(v) # Check if serializable
                            serializable_state[k] = v
                        except:
                            serializable_state[k] = str(v)
                    else:
                        serializable_state[k] = str(v)

                result = {
                    "messages": result_messages,
                    "assets": assets,
                    "full_state": serializable_state # Optional
                }

                self.queue.complete_task(task['id'], result)
                logger.info(f"Task {task['id']} completed successfully.")

            except Exception as e:
                logger.error(f"Task {task.get('id')} failed: {e}")
                traceback.print_exc()
                if task:
                    self.queue.fail_task(task['id'], str(e))
                    # Refund
                    cost = task.get('cost', 0)
                    if cost > 0:
                        await self.refund_user(task['user_id'], cost, f"Task {task['id']} failed: {str(e)}")

    async def refund_user(self, user_id: str, amount: float, reason: str):
        if amount <= 0:
            return
            
        backend_url = os.environ.get("BACKEND_URL", "http://localhost:8000")
        api_token = os.environ.get("ADMIN_API_TOKEN", "123456") # Matches hardcoded token in backend
        
        try:
            async with httpx.AsyncClient() as client:
                resp = await client.post(
                    f"{backend_url}/billing/refund",
                    json={
                        "user_id": user_id,
                        "amount": amount,
                        "reason": reason
                    },
                    headers={"x-token": api_token}
                )
                if resp.status_code != 200:
                    logger.error(f"Refund failed: {resp.text}")
                else:
                    logger.info(f"Refunded {amount} to user {user_id}")
        except Exception as e:
            logger.error(f"Failed to refund user {user_id}: {e}")

    def stop(self):
        self.running = False
