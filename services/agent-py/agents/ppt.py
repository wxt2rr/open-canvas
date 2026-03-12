import os
import uuid
import requests
import tempfile
from typing import List, Optional, Dict, Any
from pydantic import BaseModel, Field
from langchain_core.messages import AIMessage
from langchain_openai import ChatOpenAI
try:
    from pptx import Presentation
    from pptx.util import Inches, Pt
    PPTX_AVAILABLE = True
except ImportError:
    PPTX_AVAILABLE = False
    Presentation = None

from registry import ModelRegistry
from .state import AgentState
from logger import logger
from config import load_config
from resource_manager import resource_manager

config = load_config()
registry = ModelRegistry.get_instance()

class SlideContent(BaseModel):
    title: str = Field(..., description="The title of the slide.")
    content: str = Field(..., description="The main text content/bullet points of the slide.")
    image_prompt: str = Field(..., description="A detailed prompt to generate an image for this slide.")

class PPTOutline(BaseModel):
    slides: List[SlideContent] = Field(..., description="List of slides to generate.")

class PPTSpecialist:
    def __init__(self):
        # Ensure we have a valid API key
        api_key = config.text_model.api_key
        if not api_key:
            logger.warning("No API key for PPT Specialist (Text Model). Using dummy key.")
            api_key = "dummy-key"

        self.llm = ChatOpenAI(
            model=config.text_model.model_name,
            api_key=api_key,
            base_url=config.text_model.base_url,
            temperature=0.7
        )
        self.structured_llm = self.llm.with_structured_output(PPTOutline)

    def invoke(self, state: AgentState):
        if not PPTX_AVAILABLE:
            msg = "PPT generation is not available. Please install 'python-pptx' (pip install python-pptx)."
            logger.error(msg)
            return {"messages": [AIMessage(content=msg)]}

        logger.info("PPT Specialist: Starting generation...")
        
        user_prompt = state.get("prompt")
        if not user_prompt:
             return {
                 "messages": [AIMessage(content="Error: No prompt provided for PPT generation.")],
                 "task_status": "failed"
             }
        
        # 1. Generate Outline
        logger.info("PPT Specialist: Generating outline...")
        system_prompt = """You are an expert presentation designer.
        Based on the user's request, create a structured outline for a PowerPoint presentation.
        The presentation should have exactly 5 slides unless specified otherwise.
        For each slide, provide:
        - A catchy Title.
        - Concise Content (bullet points).
        - A detailed Image Prompt that describes a visual to accompany the slide (e.g., 'A futuristic city skyline with flying cars, neon lights, cyberpunk style').
        """
        
        try:
            outline = self.structured_llm.invoke([
                ("system", system_prompt),
                ("user", f"Create a PPT about: {user_prompt}")
            ])
        except Exception as e:
            logger.error(f"PPT Specialist: Failed to generate outline: {e}")
            return {"messages": [AIMessage(content="Failed to generate PPT outline. Please try again.")]}
        
        if not outline or not outline.slides:
            return {"messages": [AIMessage(content="Failed to generate PPT outline.")]}
            
        logger.info(f"PPT Specialist: Generated {len(outline.slides)} slides.")
        
        # 2. Generate Images and Build PPT
        prs = Presentation()
        
        # Create output directory
        output_dir = "static/generated_ppts"
        os.makedirs(output_dir, exist_ok=True)
        
        for i, slide_data in enumerate(outline.slides):
            logger.info(f"PPT Specialist: Processing slide {i+1}: {slide_data.title}")
            
            # Generate Image
            image_path = self._generate_and_download_image(slide_data.image_prompt, output_dir)
            
            # Add Slide (Layout 1: Title and Content)
            slide_layout = prs.slide_layouts[1] 
            slide = prs.slides.add_slide(slide_layout)
            
            # Set Title
            title = slide.shapes.title
            title.text = slide_data.title
            
            # Set Content
            if slide.placeholders[1].has_text_frame:
                tf = slide.placeholders[1].text_frame
                tf.text = slide_data.content
            
            # Add Image if generated
            if image_path:
                try:
                    # Place image on the right side
                    # Layout dimensions: standard 10x7.5 inches
                    left = Inches(5.5)
                    top = Inches(2)
                    width = Inches(4)
                    # height will be calculated to preserve aspect ratio
                    slide.shapes.add_picture(image_path, left, top, width=width)
                except Exception as e:
                    logger.error(f"PPT Specialist: Failed to add image to slide: {e}")
        
        # 3. Save PPT
        filename = f"presentation_{uuid.uuid4().hex[:8]}.pptx"
        file_path = os.path.join(output_dir, filename)
        prs.save(file_path)
        
        logger.info(f"PPT Specialist: Saved PPT to {file_path}")
        
        # Convert to absolute path for user convenience
        abs_path = os.path.abspath(file_path)
        
        # Register with Resource Manager
        ppt_url = f"http://localhost:8000/{file_path}"
        res = resource_manager.register_resource(
            user_id=state.get("user_id") or "anonymous",
            session_id=state.get("session_id"),
            type="ppt",
            url=ppt_url,
            storage_path=abs_path,
            provider="python-pptx",
            prompt=user_prompt,
            generation_meta={"slides": len(outline.slides)}
        )
        
        msg = f"PPT generated successfully! (Slides: {len(outline.slides)})\nFile saved at: {abs_path}"
        return {
            "messages": [AIMessage(content=msg)],
            "assets": [{
                "id": res["id"],
                "type": "ppt",
                "url": ppt_url,
                "source": "generation"
            }]
        }

    def _generate_and_download_image(self, prompt: str, output_dir: str) -> Optional[str]:
        try:
            # Try to get a fast model first, fallback to auto
            adapter = registry.get_adapter("flux-schnell")
            if not adapter:
                 model_id = registry.auto_select_model(prompt, "image", False)
                 adapter = registry.get_adapter(model_id)
            
            if not adapter:
                logger.warning("PPT Specialist: No image model found.")
                return None
                
            logger.info(f"PPT Specialist: Generating image with {adapter.config.get('model_name')}...")
            result = adapter.generate(prompt=prompt, width=1024, height=1024)
            
            image_url = result.get("url")
            if not image_url:
                logger.warning("PPT Specialist: No image URL returned.")
                return None
                
            # Download image
            response = requests.get(image_url)
            if response.status_code == 200:
                image_filename = f"img_{uuid.uuid4().hex[:8]}.png"
                image_path = os.path.join(output_dir, image_filename)
                with open(image_path, 'wb') as f:
                    f.write(response.content)
                return image_path
            else:
                logger.warning(f"PPT Specialist: Failed to download image from {image_url}")
                return None
                
        except Exception as e:
            logger.error(f"PPT Specialist: Image generation error: {e}")
            return None
