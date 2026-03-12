import os
import asyncio
import functools
import json
from typing import TypedDict, List, Dict, Any, Annotated, Literal, Union, Optional
from langgraph.graph import StateGraph, END
from config import load_config
from logger import logger
from agents.state import AgentState
from agents.planner import PlannerAgent
from agents.vision import ScreenshotVisionAgent, MarkupVisionAgent
from agents.image import ImageSpecialist
from agents.image_editing import ImageEditingSpecialist
from agents.video import VideoSpecialist
from agents.three_d import ThreeDSpecialist
from agents.ppt import PPTSpecialist
from agents.general import GeneralAssistant

# Initialize Agents
planner_agent = PlannerAgent()
screenshot_vision_agent = ScreenshotVisionAgent()
markup_vision_agent = MarkupVisionAgent()
image_agent = ImageSpecialist()
image_editing_agent = ImageEditingSpecialist()
video_agent = VideoSpecialist()
three_d_agent = ThreeDSpecialist()
ppt_agent = PPTSpecialist()
general_agent = GeneralAssistant()

def log_node_execution(func):
    """Decorator to log input state and output result of a node."""
    node_name = func.__name__
    
    # Helper to serialize state safely
    def safe_serialize(obj):
        try:
            return json.dumps(obj, ensure_ascii=False, indent=2, default=str)
        except:
            return str(obj)

    if asyncio.iscoroutinefunction(func):
        @functools.wraps(func)
        async def async_wrapper(state: AgentState):
            logger.info(f"\n{'='*20} ENTERING NODE: {node_name} {'='*20}")
            logger.info(f"INPUT STATE:\n{safe_serialize(state)}")
            try:
                result = await func(state)
                logger.info(f"OUTPUT RESULT:\n{safe_serialize(result)}")
                logger.info(f"{'='*20} EXITING NODE: {node_name} {'='*20}\n")
                return result
            except Exception as e:
                logger.error(f"ERROR IN NODE {node_name}: {e}", exc_info=True)
                raise e
        return async_wrapper
    else:
        @functools.wraps(func)
        def sync_wrapper(state: AgentState):
            logger.info(f"\n{'='*20} ENTERING NODE: {node_name} {'='*20}")
            logger.info(f"INPUT STATE:\n{safe_serialize(state)}")
            try:
                result = func(state)
                logger.info(f"OUTPUT RESULT:\n{safe_serialize(result)}")
                logger.info(f"{'='*20} EXITING NODE: {node_name} {'='*20}\n")
                return result
            except Exception as e:
                logger.error(f"ERROR IN NODE {node_name}: {e}", exc_info=True)
                raise e
        return sync_wrapper

# --- Nodes Wrappers ---
@log_node_execution
async def planner_node(state: AgentState):
    return await planner_agent.invoke(state)

@log_node_execution
def screenshot_vision_node(state: AgentState):
    return screenshot_vision_agent.invoke(state)

@log_node_execution
def markup_vision_node(state: AgentState):
    return markup_vision_agent.invoke(state)

@log_node_execution
async def image_node(state: AgentState):
    return await image_agent.invoke(state)

@log_node_execution
async def image_editing_node(state: AgentState):
    return await image_editing_agent.invoke(state)

@log_node_execution
def video_node(state: AgentState):
    return video_agent.invoke(state)

@log_node_execution
def three_d_node(state: AgentState):
    return three_d_agent.invoke(state)

@log_node_execution
def ppt_node(state: AgentState):
    return ppt_agent.invoke(state)

@log_node_execution
def general_node(state: AgentState):
    return general_agent.invoke(state)

# --- Graph Construction ---
workflow = StateGraph(AgentState)

workflow.add_node("planner", planner_node)
workflow.add_node("screenshot_vision_specialist", screenshot_vision_node)
workflow.add_node("markup_vision_specialist", markup_vision_node)
workflow.add_node("image_specialist", image_node)
workflow.add_node("image_editing_specialist", image_editing_node)
workflow.add_node("video_specialist", video_node)
workflow.add_node("three_d_specialist", three_d_node)
workflow.add_node("ppt_specialist", ppt_node)
workflow.add_node("general_assistant", general_node)

# Edges
workflow.set_entry_point("planner")

workflow.add_conditional_edges(
    "planner",
    lambda x: x["next_agent"],
    {
        "screenshot_vision_specialist": "screenshot_vision_specialist",
        "markup_vision_specialist": "markup_vision_specialist",
        "image_specialist": "image_specialist",
        "image_editing_specialist": "image_editing_specialist",
        "video_specialist": "video_specialist",
        "three_d_specialist": "three_d_specialist",
        "ppt_specialist": "ppt_specialist",
        "general_assistant": "general_assistant",
        END: END
    }
)

# Video Specialist: Loop if polling, else return to planner
def check_video_status(state: AgentState):
    if state.get("task_status") == "polling":
        return "video_specialist"
    return "planner"

workflow.add_conditional_edges(
    "video_specialist",
    check_video_status,
    {
        "video_specialist": "video_specialist",
        "planner": "planner"
    }
)

workflow.add_edge("screenshot_vision_specialist", "planner") 
workflow.add_edge("markup_vision_specialist", "planner") 
workflow.add_edge("image_specialist", "planner")
workflow.add_edge("image_editing_specialist", "planner")
# workflow.add_edge("video_specialist", "planner") # Replaced by conditional edge
workflow.add_edge("three_d_specialist", "planner")
workflow.add_edge("ppt_specialist", "planner")
workflow.add_edge("general_assistant", END)

graph = workflow.compile()
