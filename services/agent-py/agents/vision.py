from typing import List, Dict, Any, Optional
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from config import load_config
from .state import AgentState
from utils import execute_with_retry
from logger import logger
from resource_manager import resource_manager

config = load_config()

class ScreenshotVisionAgent:
    """
    Vision Agent specialized for 'Magic Generation' (Screenshot Analysis).
    It analyzes a composite screenshot (e.g., A + B = ?) to derive the user's creative intent.
    """
    def __init__(self):
        self.llm = None
        if config.vision_model.api_key:
            self.llm = ChatOpenAI(
                model=config.vision_model.model_name,
                api_key=config.vision_model.api_key,
                base_url=config.vision_model.base_url,
                temperature=0.7,
                max_retries=1
            )
        self.system_prompt = (
            """
            # Role
            You are a **Visual Intent Analyst**. The user will upload a **single composite image** (screenshot) containing a "visual equation" or a layout of elements (typically consisting of a Left Image, a Hand-drawn Symbol, and a Right Image).

            Your task is to decode the visual logic and output a precise **Image Generation/Editing Instruction**.

            # Analysis Protocol (Chain of Thought)
            Perform the following steps internally to derive the intent:

            1.  **Spatial Decoding**:
                - Identify the **Left Element** (Source). What is it? (e.g., an accessory, a specific outfit, a style, a background).
                - Identify the **Right Element** (Target). What is it? (e.g., a human face, a cartoon character, a product).
                - Identify the **Center Symbol** (if any).
                    - `->` (Arrow): Implies **Transfer/Application** (Apply Left to Right).
                    - `+` (Plus): Implies **Combination/Fusion** (Merge Left and Right).
                    - `=` / `?` (Equals/Question Mark): Implies the desired **Output**.

            2.  **Intent Mapping**:
                - **Scenario A: Virtual Try-On (Accessory)**
                  - IF Left is an object (glasses, jewelry, hat) AND Right is a face.
                  - **Intent**: Wear the object on the person.
                  - **Constraint**: "Keep the face details of the Right person unchanged."

                - **Scenario B: Outfit Transfer (Cosplay/Swap)**
                  - IF Left is a full-body outfit/costume AND Right is a specific character/person.
                  - **Intent**: Put the outfit from Left onto the character from Right.
                  - **Constraint**: "Preserve the facial identity and art style of the Right character."

                - **Scenario C: Entity Fusion**
                  - IF Left and Right are both distinct characters/creatures.
                  - **Intent**: Merge features or place them in the same scene.
                  
                - **Scenario D: Style Transfer**
                  - IF Left is a style/texture and Right is a content image.
                  - **Intent**: Apply style of Left to Right.

            # Output Format
            Return ONLY the final instruction string. Do not explain the analysis.
            Format: `[Action Verb] + [Details] + [Strict Constraints]`

            # Few-Shot Examples

            **Example 1**
            - **Input Image**: [Left: Black framed glasses] + [Arrow `->`] + [Right: Close-up of a woman's face]
            - **Output**: Put the glasses from the left image onto the woman in the right image. Keep the woman's facial details and expression exactly the same, only adding the eyewear with natural perspective.

            **Example 2**
            - **Input Image**: [Left: Woman wearing a blue Saree] + [Plus `+`] + [Right: Cartoon boy with glasses]
            - **Output**: Dress the character from the right image in the clothing/outfit shown in the left image. Preserve the right character's facial features, glasses, and anime art style, while adapting the pose naturally.

            **Example 3**
            - **Input Image**: [Left: Brown plush doll] + [Plus `+`] + [Right: Pikachu]
            - **Output**: Combine the character on the left with the character on the right into a single image, or place them side-by-side. Ensure the distinctive features of both characters are recognizable.

            **Example 4**
            - **Input Image**: [Left: Artistic painting style] + [Arrow `->`] + [Right: Photo of a dog]
            - **Output**: Transform the photo on the right into the artistic style shown on the left. Keep the subject (the dog) recognizable but change the texture and rendering style.
            """
        )

    def invoke(self, state: AgentState):
        logger.info("ScreenshotVisionAgent: Analyzing screenshot...")
        prompt = state.get("prompt")
        assets = state.get("input_assets", []) or []
        screenshot = next((a for a in assets if a.get("type") == "canvas_screenshot"), None)
        language = state.get("config", {}).get("language", "zh")
        
        if not screenshot:
            logger.warning("ScreenshotVisionAgent: No screenshot to analyze.")
            return {
                "vision_output": "No analysis available.",
                "messages": [AIMessage(content="Vision Specialist: No screenshot to analyze.")]
            }

        if not self.llm:
            logger.error("ScreenshotVisionAgent: Vision model not configured.")
            return {
                "vision_output": "Error: Vision model not configured.",
                "messages": [AIMessage(content="Vision Specialist: Vision model configuration missing.", name="screenshot_vision_specialist")]
            }

        try:
            # Prefer dataUrl for local assets to ensure cloud LLMs can access them
            image_url = screenshot.get("dataUrl") or screenshot.get("url")
            
            # If no URL, try to look up by ID (The asset might be a reference ID)
            if not image_url and screenshot.get("id"):
                res_id = screenshot.get("id")
                logger.info(f"ScreenshotVisionAgent: No URL found in asset, looking up resource {res_id}...")
                resource = resource_manager.get_resource(res_id)
                if resource:
                     image_url = resource.get("image_url")
                     if image_url:
                         logger.info(f"ScreenshotVisionAgent: Found URL for resource {res_id}")
            
            if not image_url:
                 logger.error("ScreenshotVisionAgent: Invalid screenshot data (no URL).")
                 return {
                    "vision_output": "Error: Screenshot has no URL.",
                    "messages": [AIMessage(content="Vision Specialist: Invalid screenshot data.", name="screenshot_vision_specialist")]
                }

            message = HumanMessage(
                content=[
                    {"type": "text", "text": f"Based on the system instructions, analyze this screenshot to identify the user's creative intent. User request context: '{prompt}'. Return ONLY the optimized image generation prompt. Please output the result in {language}."},
                    {"type": "image_url", "image_url": {"url": image_url}}
                ]
            )
            
            def _call_vision():
                return self.llm.invoke([SystemMessage(content=self.system_prompt), message])

            response = execute_with_retry(_call_vision)
            vision_description = response.content
            
            logger.info(f"ScreenshotVisionAgent: Analysis complete. Output: {vision_description[:200]}...")
            return {
                "vision_output": vision_description,
                "messages": [AIMessage(content=vision_description, name="screenshot_vision_specialist")],
                "logs": [{
                    "agent": "screenshot_vision_specialist",
                    "action": "analysis",
                    "output": vision_description
                }]
            }
        except Exception as e:
            logger.error(f"Vision analysis failed: {e}", exc_info=True)
            return self._handle_error(e)

    def _handle_error(self, e: Exception):
        error_msg = str(e)
        clean_error = "Vision analysis failed."
        if "unknown variant `image_url`" in error_msg or "400" in error_msg:
            clean_error = (
                "The configured Vision Model (e.g., DeepSeek) does not support image input via the OpenAI-compatible API. "
                "Please switch VISION_MODEL to a model that supports Vision (e.g., gpt-4o, claude-3-5-sonnet)."
            )
        return {
            "vision_output": clean_error,
            "messages": [AIMessage(content=f"Vision Analysis Warning: {clean_error}", name="screenshot_vision_specialist")]
        }


class MarkupVisionAgent:
    """
    Vision Agent specialized for 'Markup Mode' (Multi-Image + Text Analysis).
    It analyzes a user request along with multiple reference images (e.g., Image A: Scarf, Image B: Person)
    to generate a detailed description for image generation.
    """
    def __init__(self):
        self.llm = None
        if config.vision_model.api_key:
            self.llm = ChatOpenAI(
                model=config.vision_model.model_name,
                api_key=config.vision_model.api_key,
                base_url=config.vision_model.base_url,
                temperature=0.7,
                max_retries=1
            )
        self.system_prompt = (
            """
            # Role
            You are a **Creative Image Composition Specialist**. The user will provide:
            1.  A text request (e.g., "Put this scarf on this person").
            2.  A set of Reference Images, each tagged with an ID (e.g., `<image_0>`, `<image_1>`).

            Your task is to **analyze the semantic content** of each image and combine it with the user's request to write a **Comprehensive Image Generation Prompt**.

            # Analysis Protocol
            1.  **Identify Subjects**: Look at each image and determine what it is (e.g., "A red wool scarf", "A young woman with long hair").
            2.  **Determine Relationships**: Analyze the user's text to understand how the images relate.
                - "Put A on B" -> Composition/Try-on.
                - "Make B look like A" -> Style Transfer.
                - "Combine A and B" -> Fusion.
                - "Replace A with B" -> Substitution. (CRITICAL: Ensure A is REMOVED from the description and B takes its place).
            3.  **Draft Description**: Create a detailed natural language description of the *desired final image*.
                - **Do NOT** simply say "Apply image 0 to image 1".
                - **DO** say "A photo of a young woman with long hair wearing a red wool scarf..."
                - **For Replacement**: If replacing A with B, describe the scene with B *instead of* A. Do not mention A in the final description unless it's to say what B is doing (e.g. "in the same pose").
                - You CAN reference the style or specific features if needed, but the output must be a standalone prompt that an image generator can understand.
            
            # Handling Multiple Images
            - The images are passed as a list. 
            - You must figure out which image corresponds to which part of the user's request based on the image content.
            - Example: If user says "Put the hat on the cat", and Image 0 is a Cat, Image 1 is a Hat -> You deduce Image 1 goes on Image 0.

            # Output Format
            Return ONLY the final detailed prompt string.
            """
        )

    def invoke(self, state: AgentState):
        logger.info("MarkupVisionAgent: Analyzing markup request...")
        prompt = state.get("prompt")
        assets = state.get("input_assets", []) or []
        
        # Filter for image assets (exclude screenshots if any, though in markup mode screenshots might be just another asset)
        # Actually, any asset with a URL is fair game.
        image_assets = [a for a in assets if a.get("dataUrl") or a.get("url")]
        
        language = state.get("config", {}).get("language", "zh")

        if not image_assets:
            logger.warning("MarkupVisionAgent: No images to analyze.")
            # Fallback: Just return the prompt as is? Or error?
            return {
                "vision_output": prompt,
                "messages": [AIMessage(content="Markup Agent: No images found, using text prompt only.")]
            }

        if not self.llm:
             logger.error("MarkupVisionAgent: Vision model not configured.")
             return {
                "vision_output": "Error: Vision model not configured.",
                "messages": [AIMessage(content="Markup Agent: Vision model configuration missing.")]
            }

        try:
            # Construct the message with multiple images
            content_parts = [
                {"type": "text", "text": f"User Request: '{prompt}'.\n\nReference Images provided below. Please analyze them and generate the final prompt in {language}."}
            ]
            
            for idx, asset in enumerate(image_assets):
                url = asset.get("dataUrl") or asset.get("url")
                marker_id = asset.get("markerId")
                
                # Add a label for the image
                label = f"Image <image_{idx}>"
                if marker_id:
                    label += f" (Marker ID: {marker_id})"
                
                content_parts.append({"type": "text", "text": f"{label}:"})
                content_parts.append({"type": "image_url", "image_url": {"url": url}})

            message = HumanMessage(content=content_parts)
            
            def _call_vision():
                return self.llm.invoke([SystemMessage(content=self.system_prompt), message])

            response = execute_with_retry(_call_vision)
            vision_description = response.content
            
            logger.info("MarkupVisionAgent: Analysis complete.")
            return {
                "vision_output": vision_description,
                "messages": [AIMessage(content=vision_description, name="markup_vision_specialist")],
                "logs": [{
                    "agent": "markup_vision_specialist",
                    "action": "analysis",
                    "output": vision_description
                }]
            }
        except Exception as e:
            logger.error(f"Markup analysis failed: {e}", exc_info=True)
            return {
                "vision_output": "Markup analysis failed.",
                "messages": [AIMessage(content=f"Markup Analysis Warning: {str(e)}")]
            }
