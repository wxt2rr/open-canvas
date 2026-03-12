
import sys
import os

# Add services/agent-py to path
sys.path.append(os.path.join(os.getcwd(), "services/agent-py"))

from agents.planner import PlannerAgent
from logger import logger

# Mock Config to avoid loading everything
import config
config.load_config = lambda: config.Config(
    text_model=config.TextModelConfig(
        model_name="gemini-2.0-flash-exp", # Use a smart model for planning
        base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        api_key=os.environ.get("GEMINI_API_KEY", "dummy")
    ),
    image_model=config.ImageModelConfig(),
    video_model=config.VideoModelConfig(),
    three_d_model=config.ThreeDModelConfig(),
    vision_model=config.VisionModelConfig(),
    server=config.ServerConfig()
)

def test_selection():
    planner = PlannerAgent()
    
    test_cases = [
        ("Generate a professional corporate logo for a tech company", "image", ["dall-e-3", "gemini-3-pro"]), # Expecting logic/reasoning model
        ("Create an artistic oil painting of a sunset", "image", ["seed-dream-4"]), # Expecting artistic model
        ("Generate a video of a cat running", "video", ["sora-2", "sora-2-pro"]),
        ("Generate a high quality 3D model of a chair", "3d", ["meshy-4"])
    ]
    
    print("\n=== Testing Planner Model Selection ===\n")
    
    for prompt, task, expected_candidates in test_cases:
        print(f"Prompt: {prompt}")
        
        state = {
            "prompt": prompt,
            "messages": [],
            "input_assets": [],
            "model_selection": "auto" # Force auto
        }
        
        try:
            result = planner.invoke(state)
            selected = result.get("model_selection")
            reasoning = result.get("logs", [{}])[0].get("reasoning", "No reasoning")
            
            print(f"Selected Model: {selected}")
            print(f"Reasoning: {reasoning}")
            
            if selected == "auto" or selected is None:
                print("⚠️  Planner returned 'auto' (Fallback to registry rules will happen)")
            else:
                print(f"✅ Planner selected specific model: {selected}")
                
        except Exception as e:
            print(f"Error: {e}")
        
        print("-" * 30)

if __name__ == "__main__":
    test_selection()
