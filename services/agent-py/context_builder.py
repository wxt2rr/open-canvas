from typing import Optional, Dict, Any
from resource_manager import resource_manager
import json

class ContextBuilder:
    @staticmethod
    def build_snapshot(session_id: str, selected_resource_id: Optional[str] = None) -> Dict[str, Any]:
        """
        Constructs the Context Snapshot for the Planner.
        """
        snapshot = {
            "current_selection": None,
            "session_context": {
                "session_id": session_id
            }
        }
        
        resource = None
        if selected_resource_id:
            resource = resource_manager.get_resource(selected_resource_id)
        else:
            # Fallback: Get latest if nothing selected (Implicit Context)
            # This enables "Context Awareness" for chat-only interactions where user implies "modify it"
            # without explicitly clicking/selecting an image.
            resource = resource_manager.get_latest_resource(session_id)
            if resource:
                 # We flag it as implicit so we might treat it differently if needed
                 resource["_is_implicit"] = True 
            
        if resource:
            snapshot["current_selection"] = {
                "id": resource["resource_id"],
                "url": resource["image_url"],
                "meta": resource["generation_meta"]
            }
            
        return snapshot

    @staticmethod
    def format_for_prompt(snapshot: Dict[str, Any]) -> str:
        """
        Formats the snapshot into a string to be injected into System Prompt.
        """
        if not snapshot.get("current_selection"):
            return "No specific image resource is currently selected."
            
        selection = snapshot["current_selection"]
        meta = selection.get("meta", {})
        
        return f"""
[CONTEXT SNAPSHOT]
- Selected Resource ID: {selection['id']}
- Original Prompt: "{meta.get('prompt', 'N/A')}"
- Model ID: {meta.get('model_id', 'unknown')}
- Seed: {meta.get('seed', 'random')}
- Parameters: {json.dumps({k:v for k,v in meta.items() if k not in ['prompt', 'model_id', 'seed']})}
- Image URL: {selection['url']}
"""
