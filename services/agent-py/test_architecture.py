import asyncio
import os
import json
from resource_manager import resource_manager
from context_builder import ContextBuilder
from agents.planner import PlannerAgent
from agents.image import ImageSpecialist
from agents.state import AgentState
from unittest.mock import MagicMock, AsyncMock

async def test_end_to_end_architecture():
    print("=== Starting Architecture Test ===")
    
    # 1. Setup Data
    session_id = "test_session_123"
    resource_manager._init_db() # Reset/Ensure DB
    
    # --- SCENARIO 1: Generate Initial Image ---
    print("\n[Step 1] User: 'Draw a cat'")
    
    # Mock Worker saving a resource (Simulating successful generation)
    original_meta = {
        "prompt": "Draw a cat",
        "model_id": "test-model-v1",
        "seed": 999888,
        "cfg_scale": 7.0
    }
    resource_id = resource_manager.add_resource(
        session_id=session_id,
        image_url="http://fake.url/cat.png",
        meta=original_meta
    )
    print(f" > Mocked Worker: Created resource {resource_id} with Seed {original_meta['seed']}")
    
    # --- SCENARIO 2: Modify Image (Explicit Selection) ---
    print("\n[Step 2] User: 'Make it brighter' (Explicit Selection)")
    
    state: AgentState = {
        "messages": [],
        "prompt": "Make it brighter",
        "session_id": session_id,
        "selected_resource_id": resource_id,
        "config": {"language": "en"},
        "input_assets": []
    }
    
    # A. Test Context Builder
    print(" > Testing Context Builder (Explicit)...")
    snapshot = ContextBuilder.build_snapshot(session_id, resource_id)
    assert snapshot["current_selection"]["id"] == resource_id
    print("   [PASS] Context Builder correctly fetched resource metadata.")
    
    # B. Test Planner
    print(" > Testing Planner (Explicit)...")
    planner = PlannerAgent()
    
    mock_decision = {
        "next_agent": "image_specialist", 
        "reasoning": "Modification detected",
        "is_modification": True,
        "ref_resource_id": resource_id,
        "refined_prompt": "Make the cat brighter"
    }
    planner.structured_llm = AsyncMock()
    planner.structured_llm.ainvoke.return_value = MagicMock(**mock_decision)
    # Mock attributes
    planner.structured_llm.ainvoke.return_value.next_agent = "image_specialist"
    planner.structured_llm.ainvoke.return_value.is_modification = True
    planner.structured_llm.ainvoke.return_value.reasoning = "Test"
    planner.structured_llm.ainvoke.return_value.refined_prompt = "Make the cat brighter"
    planner.structured_llm.ainvoke.return_value.ref_resource_id = resource_id
    planner.structured_llm.ainvoke.return_value.quantity = 1
    planner.structured_llm.ainvoke.return_value.size = None
    planner.structured_llm.ainvoke.return_value.resolution = None
    planner.structured_llm.ainvoke.return_value.model_id = None

    result = await planner.invoke(state)
    assert result["context_snapshot"]["current_selection"]["id"] == resource_id
    print("   [PASS] Planner successfully processed explicit modification.")

    # --- SCENARIO 3: Implicit Context Modification (Bug Fix Verification) ---
    print("\n[Step 3] User: 'Change it to a dog' (Implicit Context - No Selection)")
    
    state_implicit = {
        "messages": [],
        "prompt": "Change it to a dog",
        "session_id": session_id,
        "selected_resource_id": None, # Explicitly None
        "config": {"language": "en"},
        "input_assets": []
    }
    
    print(" > Testing ContextBuilder Fallback...")
    snapshot_implicit = ContextBuilder.build_snapshot(session_id, selected_resource_id=None)
    assert snapshot_implicit["current_selection"]["id"] == resource_id
    print("   [PASS] Context Builder correctly inferred latest resource.")
    
    print(" > Testing Planner with Implicit Context...")
    mock_decision_implicit = {
        "next_agent": "image_specialist", 
        "reasoning": "Modification detected (implicit)",
        "is_modification": True,
        "ref_resource_id": resource_id,
        "refined_prompt": "Draw a dog"
    }
    planner.structured_llm.ainvoke.return_value = MagicMock(**mock_decision_implicit)
    planner.structured_llm.ainvoke.return_value.next_agent = "image_specialist"
    planner.structured_llm.ainvoke.return_value.is_modification = True
    planner.structured_llm.ainvoke.return_value.reasoning = "Test Implicit"
    planner.structured_llm.ainvoke.return_value.refined_prompt = "Draw a dog"
    planner.structured_llm.ainvoke.return_value.ref_resource_id = resource_id
    planner.structured_llm.ainvoke.return_value.quantity = 1
    planner.structured_llm.ainvoke.return_value.size = None
    planner.structured_llm.ainvoke.return_value.resolution = None
    planner.structured_llm.ainvoke.return_value.model_id = None
    
    result_implicit = await planner.invoke(state_implicit)
    
    # Verify hydration happened
    assert result_implicit["selected_resource_id"] == resource_id
    assert len(result_implicit["input_assets"]) > 0
    assert result_implicit["input_assets"][0]["id"] == resource_id
    assert result_implicit["input_assets"][0]["url"] == "http://fake.url/cat.png"
    
    print("   [PASS] Planner successfully handled implicit context modification.")

    print("\n=== All Architecture Tests Passed ===")

if __name__ == "__main__":
    asyncio.run(test_end_to_end_architecture())
