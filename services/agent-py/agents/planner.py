from typing import Literal, Optional, List, Dict, Any
from langchain_core.messages import SystemMessage, HumanMessage, AIMessage, BaseMessage
from pydantic import BaseModel, Field
from langchain_openai import ChatOpenAI
from langgraph.graph import END
from config import load_config
from registry import ModelRegistry
from .state import AgentState
from logger import logger

config = load_config()
registry = ModelRegistry.get_instance()

from context_builder import ContextBuilder
from resource_manager import resource_manager

class RouteDecision(BaseModel):
    """Decision on which specialist agent to route the user request to."""
    next_agent: Literal["image_specialist", "image_editing_specialist", "video_specialist", "three_d_specialist", "screenshot_vision_specialist", "markup_vision_specialist", "ppt_specialist", "general_assistant"] = Field(
        ..., description="The agent to route the request to."
    )
    reasoning: str = Field(..., description="The reason for selecting this agent.")
    missing_info_query: Optional[str] = Field(
        None, 
        description="If the user's intent is ambiguous (e.g., 'auto' model and no subject), provide a question to ask the user for clarification. Only use this when routing to 'general_assistant' for clarification."
    )
    refined_prompt: Optional[str] = Field(
        None,
        description="If routing to a specialist (image/video/3d), provide a self-contained prompt that merges the conversation history and user's intent (e.g., 'Generate an image of a cat' instead of just 'image')."
    )
    is_modification: bool = Field(
        default=False,
        description="True if the user wants to modify, edit, refine, or update a previously generated image/video/asset (e.g., 'change text to Chinese', 'make it brighter', 'edit the second image'). False if it's a new generation request."
    )
    ref_resource_id: Optional[str] = Field(
        None,
        description="The ID of the resource to be modified or used as reference. Extract from Context Snapshot if the user says 'this image' or 'modify it'."
    )
    quantity: Optional[int] = Field(
        None,
        description="The number of items to generate. Max 2 for images, Max 1 for videos. Only set if explicitly requested by user (e.g. 'generate 2 images')."
    )
    size: Optional[str] = Field(
        None,
        description="The size/aspect ratio requested by user (e.g. '1024x1024', '16:9', 'square')."
    )
    resolution: Optional[str] = Field(
        None,
        description="The resolution requested (e.g. '4k', 'hd', 'high quality')."
    )
    model_id: Optional[str] = Field(
        None,
        description="The specific model ID to use (e.g. 'nano-banana', 'sora-2'). Select based on user request and model descriptions. Leave None or 'auto' if unsure."
    )
    model_config = {'protected_namespaces': ()}

class PlannerAgent:
    def __init__(self):
        # Ensure we have a valid API key, otherwise this will fail
        api_key = config.text_model.api_key
        if not api_key:
            logger.warning("No API key for Planner Agent (Text Model). Using dummy key to allow startup.")
            api_key = "dummy-key"
            
        self.llm = ChatOpenAI(
            model=config.text_model.model_name,
            api_key=api_key,
            base_url=config.text_model.base_url,
            temperature=0
        )
        self.structured_llm = self.llm.with_structured_output(RouteDecision)
        self.system_prompt = """You are the Planner Agent for a creative studio system.
Your job is to analyze the user's request, available assets, model selection, and conversation history to route the task to the most appropriate specialist.

Available Agents:
- screenshot_vision_specialist: For "Magic Generation" (Screenshot Mode). Use this ONLY if there is a 'canvas_screenshot' asset AND the user wants to analyze/transform the whole scene.
- markup_vision_specialist: For "Markup/Edit" requests (Reference Mode). Use this if the user provides Reference Images (type 'user_upload' or 'reference_image') OR combines text with selected assets.
- image_editing_specialist: For "Modification/Editing" requests. Use this when the user wants to CHANGE, EDIT, REPLACE, or REFINE an EXISTING image (e.g., "change the cat to a dog", "make it brighter", "remove background"). Requires a reference image (from context or history).
- image_specialist: For generating NEW static images (drawings, photos, paintings) based on TEXT description or STYLE reference.
- video_specialist: For generating videos, animations, or movies.
- three_d_specialist: For generating 3D models, meshes, or objects.
- ppt_specialist: For generating PowerPoint presentations (PPT, slides).
- general_assistant: For general chat, questions, or CLARIFYING ambiguous requests.

Intent Analysis:
- Check if the user wants to **MODIFY** a previous result (e.g., "change to blue", "add a hat", "make it 3D"). If so, set `is_modification` to True.
- If `is_modification` is True, assume the user refers to the last generated asset.

Model Information:
If the user (or system) has pre-selected a specific model, use its type to infer the task.
You should also intelligently select the best model based on the user's request and the model descriptions below.
For example, if the user asks for a "logo", choose a model described as good for logos.
Only use 'auto' if you are unsure or if the user explicitly asks for auto selection.

- Image Models: 
{image_models}

- Video Models: 
{video_models}

- 3D Models: 
{three_d_models}

Routing Logic (CRITICAL - FOLLOW STRICTLY):

Context Snapshot (The "Scene" you are looking at):
{context_snapshot}

Current Context:
{last_agent_info}

**AMBIGUITY RESOLUTION**: 
- If the user prompt is "magic generate" (or similar) AND the `Last Agent` was `screenshot_vision_specialist`, it means **"PROCEED TO IMAGE GENERATION"**. 
- It does **NOT** mean "Start Over" or "Analyze Again".
- You MUST route to `image_specialist`.

1. **Check History First (HIGHEST PRIORITY)**: 
   - **IF `Last Agent` is `screenshot_vision_specialist`**:
     - The vision analysis is COMPLETE.
     - **YOU MUST ROUTE TO `image_specialist`**.
     - **Refined Prompt**: You MUST set `refined_prompt` to the EXACT content of that last message (the Vision Output). Do not change it.
     - **Reasoning**: "Vision analysis complete. Routing to image generation with analysis result."
   
   - **IF `Last Agent` is `markup_vision_specialist`**:
     - The vision analysis is COMPLETE.
     - **YOU MUST ROUTE TO `image_specialist`**.
     - **Refined Prompt**: Use the content of the last message.
     - **Reasoning**: "Markup analysis complete. Routing to image generation."

2. **Magic Generation Flow** (Start ONLY - Do NOT use if Vision is done):
   - IF 'canvas_screenshot' exists 
     AND (Prompt is empty OR Prompt is generic like "magic generate") 
     AND (`Last Agent` is NOT `screenshot_vision_specialist`):
     - **ROUTE TO `screenshot_vision_specialist`**.

3. **Markup / Reference Image Flow** (Start ONLY):
   - IF User provides Reference Images (assets with type 'user_upload' or 'reference_image') AND prompt implies "combining", "placing", "modifying", or "using" them:
     - **ROUTE TO `markup_vision_specialist`**.

4. **Explicit Model Selection**: If 'model_selection' is set to a specific model ID (not 'auto' or None):
   - If it's an Image Model -> image_specialist.
   - If it's a Video Model -> video_specialist.
   - If it's a 3D Model -> three_d_specialist.

5. **Ambiguous Intent & Auto Model**: If 'model_selection' is 'auto' (or None) AND the prompt is vague AND no clear history:
   - Route to `general_assistant` to ask for clarification.

6. **Explicit Intent**:
   - "modify", "change", "edit", "replace", "fix" -> image_editing_specialist.
   - "generate", "create", "draw", "paint" -> image_specialist.
   - "make a video", "animate", "movie" -> video_specialist.
   - "3D", "mesh" -> three_d_specialist.
   - "PPT", "slide", "presentation", "powerpoint" -> ppt_specialist.

Input Assets:
{assets_desc}

Current Model Selection: {current_model}
"""

    async def invoke(self, state: AgentState):
        logger.info("Planner: Analyzing request...")
        prompt = state.get("prompt")
        assets = state.get("input_assets", []) or []
        messages = state.get("messages", [])
        model_selection = state.get("model_selection")
        language = state.get("config", {}).get("language", "zh")

        # --- DIRECT MODE SHORT-CIRCUIT ---
        mode = state.get("config", {}).get("mode", "agent")
        
        if mode == "image":
            logger.info("Planner: Direct Mode (Image) detected. Skipping LLM.")
            return {"next_agent": "image_specialist", "refined_prompt": prompt}
            
        if mode == "video":
            logger.info("Planner: Direct Mode (Video) detected. Skipping LLM.")
            return {"next_agent": "video_specialist", "refined_prompt": prompt}
        # ---------------------------------
        
        # --- RE-ENTRY CHECK (Post-Generation) ---
        # If we just came from a generation agent and have a task_id
        task_id = state.get("task_id")
        task_status = state.get("task_status")
        
        # Check if task is newly created (pending) or polling
        if task_id and task_status in ["pending", "polling", "submitted"]:
             logger.info(f"Planner: Task {task_id} submitted. Handling summary.")
             
             # Use the refined prompt from state, or original prompt
             refined_prompt = state.get("refined_prompt") or prompt
             
             # 1. Check if Specialist provided a summary
             summary_content = state.get("summary")
             
             # 2. If not, fallback to generating one here
             if not summary_content:
                 logger.info("Planner: No summary from specialist. Generating fallback summary...")
                 summary_system_prompt = f"You are a helpful assistant. A creative task has been successfully started (Task ID: {task_id}). Inform the user briefly that the task is running and they can wait for the result. Language: {language}."
                 try:
                     summary_response = await self.llm.ainvoke([
                         SystemMessage(content=summary_system_prompt),
                         HumanMessage(content=f"Task started for: {refined_prompt}")
                     ])
                     summary_content = summary_response.content
                 except Exception as e:
                     logger.error(f"Planner: Error generating summary: {e}")
                     summary_content = "Task started successfully. Please wait for the result."
                     if language == "zh":
                         summary_content = "任务已开始，请耐心等待结果。"
             else:
                 logger.info(f"Planner: Using summary from specialist: {summary_content}")
             
             # Create message with metadata for frontend placeholder
             msg = AIMessage(
                 content=summary_content, 
                 name="planner",
                 additional_kwargs={
                     "task_id": task_id, 
                     "task_status": task_status,
                     "quantity": state.get("generation_params", {}).get("quantity", 1),
                     "summary": summary_content # Include summary in metadata as well if needed
                 }
             )

             return {
                 "next_agent": END,
                 "messages": [msg],
                 "task_id": task_id,
                 "task_status": task_status,
                 "summary": summary_content,
                 "progress_info": summary_content,
                 # Preserve task_id and status in state
             }
        
        if task_status == "failed":
             logger.warning(f"Planner: Task failed. Ending workflow.")
             msg = "Sorry, the task failed to start."
             if language == "zh":
                 msg = "抱歉，任务启动失败。"
             return {
                 "next_agent": END,
                 "messages": [AIMessage(content=msg, name="planner")],
                 "progress_info": msg
             }
        # ----------------------------------------

        # --- FORCED ROUTING (Python Hard Logic) ---
        # Override LLM decision for deterministic flow control
        if messages and len(messages) > 0:
            last_msg = messages[-1]
            last_agent = getattr(last_msg, "name", "")
            
            # If Vision Analysis is done, force route to Image Specialist
            if last_agent in ["screenshot_vision_specialist", "markup_vision_specialist"]:
                 logger.info(f"Planner: Hard Logic - Detected return from {last_agent}. Forcing route to image_specialist.")
                 
                 # Use vision output as prompt
                 refined_prompt = last_msg.content
                 
                 # Clean up prefix if exists
                 if "Vision Analysis:" in str(refined_prompt):
                     refined_prompt = str(refined_prompt).replace("Vision Analysis:", "").strip()
                     
                 return {
                    "next_agent": "image_specialist", 
                    "reasoning": f"Hard Logic: Vision analysis ({last_agent}) complete. Routing to generation.",
                    "refined_prompt": refined_prompt
                }
        # ------------------------------------------

        # --- ASSET ANALYSIS ---
        screenshot = next((a for a in assets if a.get("type") == "canvas_screenshot"), None)
        reference_images = [a for a in assets if a.get("type") in ["user_upload", "image", "layer_image", "reference_image"]] # Broaden check
        
        # --- MAGIC GENERATE HEURISTIC (Deterministic) ---
        is_empty_prompt = not prompt or not prompt.strip() or prompt.lower().strip() in ["magic generate", "generate"]
        
        # Check history for loops
        last_msg = messages[-1] if messages else None
        last_agent = ""
        if last_msg and isinstance(last_msg, AIMessage):
             last_agent = getattr(last_msg, "name", "")
             # Also check content for legacy markers
             if "Vision Analysis:" in str(last_msg.content): last_agent = "screenshot_vision_specialist"
        
        # 1. Magic Screenshot Flow
        if screenshot and is_empty_prompt and last_agent != "screenshot_vision_specialist":
            logger.info("Planner: Magic Generate flow detected. Routing to screenshot_vision_specialist.")
            return {
                "next_agent": "screenshot_vision_specialist", 
                "reasoning": "Magic Generate flow triggered by screenshot and empty prompt."
            }
            
        # ------------------------------------------------

        # Get model lists for prompt injection
        def format_models(m_list):
            return "\n".join([f"  - {m['id']}: {m.get('description', 'No description')}" for m in m_list])

        image_models = format_models(registry.list_models("image"))
        video_models = format_models(registry.list_models("video"))
        three_d_models = format_models(registry.list_models("3d"))

        # Asset description
        assets_desc = "No assets provided."
        if assets:
            types = [a.get("type", "unknown") for a in assets]
            assets_desc = f"User provided assets: {', '.join(types)}"

        # Determine last agent for context injection
        last_agent_info = "None (No previous messages)"
        if messages:
            last_msg_check = messages[-1]
            l_agent = getattr(last_msg_check, "name", "unknown")
            last_agent_info = f"Last Agent: {l_agent}"
            logger.info(f"Planner Context: {last_agent_info}")

        # --- CONTEXT BUILDER ---
        session_id = state.get("session_id", "default_session")
        selected_id = state.get("selected_resource_id")
        
        snapshot_data = ContextBuilder.build_snapshot(session_id, selected_id)
        snapshot_str = ContextBuilder.format_for_prompt(snapshot_data)
        
        # Store snapshot in state for downstream agents
        # We can't update state here directly as we return a dict, but the graph handles it.
        # However, invoke returns `RouteDecision` fields mostly. 
        # We might need to include `context_snapshot` in the return dict if AgentState has it.
        
        # Format System Prompt
        formatted_system_prompt = self.system_prompt.format(
            assets_desc=assets_desc,
            image_models=image_models,
            video_models=video_models,
            three_d_models=three_d_models,
            current_model=model_selection or "None/Auto",
            last_agent_info=last_agent_info,
            context_snapshot=snapshot_str
        )
        
        formatted_system_prompt += f"\n\nIMPORTANT: You MUST respond in {language} language."
        
        conversation = [SystemMessage(content=formatted_system_prompt)]
        if messages:
             conversation.extend(messages[-5:])
        if not messages or (prompt and messages[-1].content != prompt):
             conversation.append(HumanMessage(content=prompt or ""))

        try:
            logger.debug(f"Planner Prompt: {formatted_system_prompt}")
            decision: RouteDecision = await self.structured_llm.ainvoke(conversation)
            
            next_agent = decision.next_agent
            has_modification_intent = decision.is_modification
            ref_resource_id = decision.ref_resource_id
            logger.info(f"Planner Decision: Route to '{next_agent}'. Reasoning: {decision.reasoning}. Modification: {has_modification_intent} RefID: {ref_resource_id}")
            
            # --- HISTORY MODIFICATION SUPPORT ---
            # Now we use the LLM's decision to trigger history search
            assets_updated = False
            if not assets and has_modification_intent and messages:
                logger.info("Planner: LLM detected modification intent with no assets. Searching history...")
                found_asset = None
                # Search backwards
                for msg in reversed(messages):
                    # Check for assets in additional_kwargs
                    msg_assets = msg.additional_kwargs.get("assets", [])
                    if msg_assets:
                        # Find first image or video
                        valid_asset = next((a for a in msg_assets if a.get("type") in ["image", "video"]), None)
                        if valid_asset:
                            import copy
                            found_asset = copy.deepcopy(valid_asset)
                            # Treat historical image as reference/init image
                            if found_asset["type"] == "image":
                                 found_asset["type"] = "reference_image"
                                 logger.info(f"Planner: Converted historical asset {found_asset.get('id')} to reference_image.")
                            break
                
                if found_asset:
                    logger.info(f"Planner: Found historical asset: {found_asset.get('url', 'unknown')}")
                    assets = [found_asset]
                    assets_updated = True
                    
                    # Force route to appropriate specialist if LLM didn't (it might have chosen 'general_assistant' thinking no image exists)
                    if next_agent not in ["image_specialist", "image_editing_specialist", "markup_vision_specialist", "video_specialist"]:
                         if has_modification_intent:
                             logger.info("Planner: Forcing route to image_editing_specialist because historical asset was found and modification requested.")
                             next_agent = "image_editing_specialist"
                         else:
                             logger.info("Planner: Forcing route to image_specialist because historical asset was found.")
                             next_agent = "image_specialist"
                         # Update refined prompt if needed? LLM likely already produced a good refined prompt like "Change text to Chinese"
                         if not decision.refined_prompt:
                             decision.refined_prompt = prompt

            # --- COMPLETION CHECK (Post-LLM) ---
            # Check if task is actually done.
            if messages:
                last_msg = messages[-1]
                if hasattr(last_msg, "content"):
                    content = str(last_msg.content).lower()
                    if any(k in content for k in ["generated", "completed", "error", "生成", "完成", "出错"]):
                         if last_msg.type == "ai" and last_agent not in ["screenshot_vision_specialist", "markup_vision_specialist"]:
                             logger.info("Planner: Task appears completed. Ending.")
                             return {"next_agent": END, "consecutive_agent_count": 0}
            # -----------------------------------
            
            # --- LOOP PREVENTION / HANDOFF ---
            consecutive_agent_count = state.get("consecutive_agent_count", 0) or 0
            if last_agent == next_agent:
                consecutive_agent_count += 1
                if consecutive_agent_count >= 3:
                    logger.warning(f"Planner: Loop detected (consecutive {last_agent} calls). Ending task.")
                    return {"next_agent": END, "consecutive_agent_count": 0}
            else:
                consecutive_agent_count = 0 # Reset if agent changed

            # If we just came from a Vision Agent, force route to Image Specialist (or appropriate generation agent)
            # if last_agent in ["screenshot_vision_specialist", "markup_vision_specialist"] and next_agent == last_agent:
            #      logger.warning(f"Planner: Loop detected ({last_agent} -> {next_agent}). Forcing route to image_specialist.")
            #      next_agent = "image_specialist"
            #      
            #      # Use the vision output as the refined prompt
            #      clean_prompt = str(last_msg.content).replace("Vision Analysis:", "").strip()
            #      if clean_prompt:
            #          decision.refined_prompt = clean_prompt
            
            # If coming from vision, and LLM didn't set refined prompt properly, use the last message
            if last_agent in ["screenshot_vision_specialist", "markup_vision_specialist"] and not decision.refined_prompt:
                 decision.refined_prompt = str(last_msg.content)
            # ---------------------------------

            # Prepare result dictionary
            result = {
                "next_agent": next_agent,
                "consecutive_agent_count": consecutive_agent_count,
                "context_snapshot": snapshot_data, # Propagate snapshot to state
                "input_assets": assets if assets_updated else None, # Pass updated assets (e.g. from history)
                "logs": [{
                    "agent": "planner",
                    "action": "route",
                    "next_agent": next_agent,
                    "reasoning": decision.reasoning,
                    "refined_prompt": decision.refined_prompt or prompt,
                    "timestamp": 0
                }]
            }
            
            # Clean up None values
            result = {k: v for k, v in result.items() if v is not None}
            
            if decision.ref_resource_id:
                # If Planner explicitly identified a resource to modify
                result["selected_resource_id"] = decision.ref_resource_id
                
                # --- ASSET HYDRATION ---
                # Load the actual resource data so downstream agents (Vision/Editing) can access it
                res = resource_manager.get_resource(decision.ref_resource_id)
                if res and res.get("image_url"):
                    logger.info(f"Planner: Hydrating input_assets with resource {decision.ref_resource_id}")
                    # Create a standard asset object
                    asset_obj = {
                        "type": "reference_image", # Force type to reference_image so it's picked up by ImageSpecialist
                        "url": res.get("image_url"),
                        "id": res.get("resource_id"),
                        "storage_path": res.get("storage_path"),
                        "source": "hydration"
                    }
                    
                    # Merge with existing input_assets
                    current_assets = state.get("input_assets") or []
                    # Avoid duplicates
                    if not any(a.get("id") == res.get("resource_id") for a in current_assets):
                        new_assets = current_assets + [asset_obj]
                        result["input_assets"] = new_assets
                # -----------------------
            
            # If prompt was refined, update it in state
            if decision.refined_prompt:
                result["refined_prompt"] = decision.refined_prompt
        
            # --- GENERATION PARAMS EXTRACTION & VALIDATION ---
            # Only process params if going to generation agents
            if next_agent in ["image_specialist", "video_specialist", "three_d_specialist"]:
                gen_params = {}
                
                # 1. Quantity Validation
                qty = decision.quantity
                if qty:
                    if next_agent == "image_specialist":
                        if qty > 2:
                            logger.warning(f"Planner: Requested image quantity {qty} exceeds limit. Cap to 2.")
                            qty = 2
                    elif next_agent == "video_specialist":
                        if qty > 1:
                            logger.warning(f"Planner: Requested video quantity {qty} exceeds limit. Cap to 1.")
                            qty = 1
                    gen_params["quantity"] = qty

                # 2. Size/Resolution
                if decision.size:
                    gen_params["size"] = decision.size
                if decision.resolution:
                    gen_params["resolution"] = decision.resolution
                    
                if gen_params:
                    result["generation_params"] = gen_params
                    logger.info(f"Planner: Extracted generation params: {gen_params}")
            # -------------------------------------------------

            # --- MODEL SELECTION LOGIC ---
            if next_agent not in ["general_assistant", "screenshot_vision_specialist", "markup_vision_specialist"]:
                # Priority 1: User explicit selection (already in state 'model_selection')
                if model_selection and model_selection != "auto":
                    result["model_selection"] = model_selection 
                
                # Priority 2: LLM semantic selection
                elif decision.model_id and decision.model_id.lower() != "auto":
                        logger.info(f"Planner: LLM selected model '{decision.model_id}'")
                        # Verify if model exists
                        if decision.model_id in registry.models:
                            result["model_selection"] = decision.model_id
                        else:
                            logger.warning(f"Planner: LLM selected invalid model '{decision.model_id}'. Falling back to auto.")
                            task_type = "image"
                            if next_agent == "video_specialist": task_type = "video"
                            if next_agent == "three_d_specialist": task_type = "3d"
                            
                            has_ref = any(a.get("type") in ["user_upload", "reference_image"] for a in assets)
                            # Use original prompt for auto-selection to catch model names that might be stripped in refined_prompt
                            selected_model = registry.auto_select_model(prompt or decision.refined_prompt, task_type, has_ref)
                            result["model_selection"] = selected_model

                # Priority 3: Registry fallback (keyword/default)
                else:
                    # Defer to middleware if modifying an existing resource (Resource Hydration)
                    if state.get("selected_resource_id") and next_agent == "image_specialist":
                        logger.info("Planner: Deferring model selection to Middleware (Resource Hydration)")
                        result["model_selection"] = "auto"
                    else:
                        task_type = "image"
                        if next_agent == "video_specialist": task_type = "video"
                        if next_agent == "three_d_specialist": task_type = "3d"
                        
                        has_ref = any(a.get("type") in ["user_upload", "reference_image"] for a in assets)
                        # Use original prompt for auto-selection to catch model names
                        selected_model = registry.auto_select_model(prompt or decision.refined_prompt, task_type, has_ref)
                        logger.info(f"Planner: Auto-selected model '{selected_model}' for task '{task_type}' (Fallback)")
                        result["model_selection"] = selected_model
            # -----------------------------

            if decision.refined_prompt:
                result["prompt"] = decision.refined_prompt
                result["refined_prompt"] = decision.refined_prompt
                
                # Generate Plan Message for User
                plan_msg = ""
                model_name = result.get("model_selection", "Auto")
                
                if language == "zh":
                    if next_agent == "image_specialist":
                        plan_msg = f"我将为您生成一张图片。"
                        if model_name and model_name != "auto": plan_msg += f" 使用 {model_name} 模型。"
                    elif next_agent == "screenshot_vision_specialist":
                        plan_msg = "正在分析您的截图..."
                    elif next_agent == "markup_vision_specialist":
                        plan_msg = "正在分析您的参考图片和需求..."
                else:
                    if next_agent == "image_specialist":
                        plan_msg = f"Generating image..."
                    elif next_agent == "screenshot_vision_specialist":
                        plan_msg = "Analyzing screenshot..."
                    elif next_agent == "markup_vision_specialist":
                        plan_msg = "Analyzing reference images..."

                if plan_msg:
                    result["messages"] = [AIMessage(content=plan_msg)]

                if assets_updated:
                    result["input_assets"] = assets

                return result
            
            # Fallback if no refined prompt (should rarely happen)
            logger.warning("Planner: No refined prompt generated. Using original prompt.")
            result["refined_prompt"] = prompt
            return result
            
        except Exception as e:
            logger.error(f"Planner LLM failed: {e}. Fallback to General Assistant.", exc_info=True)
            return {"next_agent": "general_assistant"}
