from langchain_core.messages import AIMessage
from registry import ModelRegistry
from .state import AgentState
from utils import execute_with_retry
from logger import logger
from resource_manager import resource_manager

registry = ModelRegistry.get_instance()

class ThreeDSpecialist:
    def __init__(self):
        pass

    def invoke(self, state: AgentState):
        logger.info("3D Specialist: Generating 3D model...")

        # --- MIDDLEWARE: RESOURCE HYDRATION ---
        selected_id = state.get("selected_resource_id")
        if selected_id:
            logger.info(f"3D Specialist: Hydrating context from resource {selected_id}")
            resource = resource_manager.get_resource(selected_id)
            if resource:
                meta = resource.get("generation_meta", {})
                # Inject Seed (if applicable for 3D, usually yes)
                if "seed" in meta and "seed" not in (state.get("generation_params") or {}):
                     if not state.get("generation_params"): state["generation_params"] = {}
                     state["generation_params"]["seed"] = meta["seed"]
                     logger.info(f"3D Specialist: Inherited seed {meta['seed']}")
                
                # Inject Model
                if "model_id" in meta and (not state.get("model_selection") or state.get("model_selection") == "auto"):
                     state["model_selection"] = meta["model_id"]
                     logger.info(f"3D Specialist: Inherited model {meta['model_id']}")
        # --------------------------------------

        prompt = state.get("prompt")
        if not prompt:
            return {
                "messages": [AIMessage(content="Error: No prompt provided for 3D generation.")],
                "task_status": "failed"
            }
        
        # Handle assets
        assets = state.get("input_assets", []) or []
        user_uploads = [a for a in assets if a.get("type") == "user_upload"]
        
        # Prepare Init Image (if any)
        init_image = None
        if user_uploads:
            init_image = user_uploads[0].get("dataUrl") or user_uploads[0].get("url")
        
        # Model Selection
        model_id = state.get("model_selection")
        if not model_id or model_id == "auto":
            model_id = registry.auto_select_model(prompt, "3d", len(user_uploads) > 0)
            logger.info(f"3D Specialist: Auto-selected model {model_id}")
            
        adapter = registry.get_adapter(model_id)
        if not adapter:
            logger.error(f"3D Specialist: Model {model_id} not found.")
            return {"messages": [AIMessage(content=f"Error: 3D model {model_id} not found.")]}
            
        try:
            def _call_gen():
                logger.info(f"3D Specialist: Calling model {model_id} with prompt: {prompt[:100]}...")
                return adapter.generate(prompt=prompt, init_image=init_image)
                
            result = execute_with_retry(_call_gen)
            
            logger.info(f"3D Specialist: Generation successful. URL: {result['url']}")
            return {
                "messages": [AIMessage(content=f"Generated 3D model using {model_id}")],
                "assets": [{"type": "3d", "url": result["url"], "source": "generation", "metadata": result.get("metadata")}]
            }
        except Exception as e:
            logger.error(f"3D generation failed: {e}", exc_info=True)
            return {"messages": [AIMessage(content=f"3D generation failed: {e}")]}
