from typing import TypedDict, List, Dict, Any, Annotated, Optional
import operator
from langchain_core.messages import BaseMessage

class AgentState(TypedDict):
    prompt: str
    context: Dict[str, Any]
    model_selection: Optional[str] # User selected or Auto selected
    config: Dict[str, Any] # User preferences
    input_assets: Optional[List[Dict[str, Any]]]
    assets: Annotated[List[Dict[str, Any]], operator.add] # Output assets
    messages: Annotated[List[BaseMessage], operator.add]
    next_agent: str
    vision_output: Optional[str] # Stores the analysis of the screenshot
    task_status: Optional[str] # pending, in_progress, completed
    consecutive_agent_count: Optional[int] # Track consecutive calls to the same agent to prevent loops
    logs: Annotated[List[Dict[str, Any]], operator.add] # Structured logs for frontend display
    progress_info: Optional[str] # Current progress message (replaces previous)
    user_id: Optional[str]
    user_balance: Optional[int]
    generation_params: Optional[Dict[str, Any]] # quantity, size, resolution extracted from prompt
    task_id: Optional[str] # Async Task ID
    refined_prompt: Optional[str] # Optimized prompt used for generation
    summary: Optional[str] # Creative summary of the generated result
    # Context Injection Fields
    selected_resource_id: Optional[str] # Input: ID of the resource user is referring to
    context_snapshot: Optional[Dict[str, Any]] # The full snapshot data
    session_id: Optional[str] # Session ID for resource tracking
