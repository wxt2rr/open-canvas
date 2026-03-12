from abc import ABC, abstractmethod
from typing import Dict, Any, Optional, List
import time
import random
import requests
import json
import os
from openai import OpenAI
from PIL import Image
import io
try:
    from lovart_ai import LovartAI
    from lovart_ai.core.types import ImageEditRequest
except ImportError:
    # Fallback for when SDK is not yet installed in environment (e.g. CI)
    LovartAI = None
    ImageEditRequest = None

class BaseAdapter(ABC):
    @abstractmethod
    def generate(self, prompt: str, **kwargs) -> Dict[str, Any]:
        pass

class ImageModelAdapter(BaseAdapter):
    @abstractmethod
    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        """
        Returns:
            {
                "url": str,
                "content": str (optional explanation),
                "metadata": dict
            }
        """
        pass

class VideoModelAdapter(BaseAdapter):
    @abstractmethod
    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        pass

class ThreeDModelAdapter(BaseAdapter):
    @abstractmethod
    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        pass

class OpenAIAdapter(ImageModelAdapter):
    def __init__(self, config):
        self.config = config
        
    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        api_key = self.config.get("api_key")
        if not api_key:
            raise ValueError("OpenAI API Key not configured")
            
        print(f"[OpenAIAdapter] Generating with prompt: {prompt[:50]}...")
        
        try:
            client = OpenAI(api_key=api_key, base_url=self.config.get("base_url"))
            response = client.images.generate(
                model=self.config.get("model_name", "dall-e-3"),
                prompt=prompt,
                n=1,
                size="1024x1024",
                quality="standard",
                response_format="url"
            )
            
            image_url = response.data[0].url
            return {
                "url": image_url,
                "content": f"Generated using {self.config.get('model_name', 'dall-e-3')}",
                "metadata": {"provider": "openai", "model": self.config.get("model_name")}
            }
        except Exception as e:
            print(f"[OpenAIAdapter] Error: {e}")
            raise e

class GenericRestAdapter(ImageModelAdapter):
    """
    A generic adapter for REST-based inference APIs.
    Assumes POST request with JSON body containing 'prompt'.
    """
    def __init__(self, config, provider_name: str):
        self.config = config
        self.provider_name = provider_name
        
    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        api_key = self.config.get("api_key")
        base_url = self.config.get("base_url")
        
        if not api_key or not base_url:
            # Fallback to mock if no config (or raise error if strict)
            # User requested "No fake data", so we raise error if not configured
            raise ValueError(f"{self.provider_name} API Key or Base URL not configured")
            
        print(f"[{self.provider_name}Adapter] Generating with prompt: {prompt[:50]}...")
        
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json"
        }
        
        payload = {
            "prompt": prompt,
            "model": self.config.get("model_name"),
            **kwargs
        }
        if init_image:
            payload["init_image"] = init_image
            print(f"[{self.provider_name}Adapter] Added init_image to payload. Length: {len(init_image)}")
            
        # Handle extra images if provided (for multi-image workflows)
        extra_images = kwargs.get("extra_images", [])
        if extra_images:
            payload["extra_images"] = extra_images
            
        try:
            response = requests.post(base_url, headers=headers, json=payload, timeout=60)
            response.raise_for_status()
            data = response.json()
            
            # Try to find URL in common response fields
            url = data.get("url") or data.get("output") or data.get("image_url")
            if not url and "data" in data and isinstance(data["data"], list):
                 url = data["data"][0].get("url")
                 
            if not url:
                raise ValueError(f"Could not parse URL from response: {data}")
                
            return {
                "url": url,
                "content": f"Generated using {self.config.get('model_name')}",
                "metadata": {"provider": self.provider_name, "model": self.config.get("model_name")}
            }
        except Exception as e:
            print(f"[{self.provider_name}Adapter] Error: {e}")
            raise e

class BananaAdapter(GenericRestAdapter):
    def __init__(self, config):
        super().__init__(config, "Banana")

    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        # Banana models often use "image" or "init_image" depending on the template.
        # We will inject "image" if init_image is present to be safe.
        if init_image:
            kwargs["image"] = init_image
            # Some APIs expect raw base64 without header
            if init_image.startswith("data:"):
                try:
                    kwargs["image_base64"] = init_image.split(",", 1)[1]
                except IndexError:
                    pass

        return super().generate(prompt, init_image, **kwargs)

class TuZiAdapter(ImageModelAdapter):
    """
    Adapter for TuZi API which uses an OpenAI-compatible Chat Completions endpoint 
    for image generation (Multimodal input -> Image Output).
    """
    def __init__(self, config):
        self.config = config
        
    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        return self._generate_common(prompt, init_image, **kwargs)

    def _generate_common(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        api_key = self.config.get("api_key")
        base_url = self.config.get("base_url")
        
        if not api_key:
            raise ValueError("TuZi API Key not configured")
            
        print(f"[TuZiAdapter] Generating with prompt: {prompt[:50]}...")
        
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json"
        }
        
        # Construct Chat Messages
        content = [{"type": "text", "text": prompt}]
        
        # Add reference image if present (Image-to-Image)
        if init_image:
            content.append({
                "type": "image_url",
                "image_url": {"url": init_image}
            })
            
        # Add extra images if present (Multi-Image Reference)
        extra_images = kwargs.get("extra_images", [])
        if extra_images:
            for img_url in extra_images:
                content.append({
                    "type": "image_url",
                    "image_url": {"url": img_url}
                })
            
        payload = {
            "model": self.config.get("model_name", "gemini-3-pro-image-preview"),
            "messages": [
                {
                    "role": "user",
                    "content": content
                }
            ],
            "stream": False
        }
        
        try:
            # Use manual request to control endpoint exactly as documented
            endpoint = f"{base_url.rstrip('/')}/chat/completions"
            response = requests.post(endpoint, headers=headers, json=payload, timeout=120)
            response.raise_for_status()
            data = response.json()
            
            # Parse Response
            msg_content = data["choices"][0]["message"]["content"]
            print(f"[TuZiAdapter] Raw response content: {msg_content[:100]}...")
            
            # Simple URL extraction (regex-free for now, just looking for http)
            import re
            url_match = re.search(r'https?://[^\s\)]+', msg_content)
            
            if url_match:
                image_url = url_match.group(0)
                # Clean up markdown parenthesis if caught
                if image_url.endswith(")"): image_url = image_url[:-1]
            else:
                # Fallback: Check if there's an 'images' or 'data' field in the raw response
                raise ValueError(f"Could not find URL in response: {msg_content}")
                
            return {
                "url": image_url,
                "content": f"Generated using {self.config.get('model_name')}",
                "metadata": {"provider": "tuzi", "model": self.config.get("model_name")}
            }
            
        except Exception as e:
            print(f"[TuZiAdapter] Error: {e}")
            raise e

class TuZiVideoAdapter(VideoModelAdapter):
    """
    Adapter for TuZi API video generation (Sora).
    Uses multipart/form-data for submission and polling for results.
    """
    def __init__(self, config):
        self.config = config

    def submit(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> str:
        api_key = self.config.get("api_key")
        base_url = self.config.get("base_url")
        
        if not api_key:
            raise ValueError("TuZi API Key not configured")
            
        print(f"[TuZiVideoAdapter] Submitting video task with prompt: {prompt[:50]}...")
        
        # 1. Submit Task
        endpoint = f"{base_url.rstrip('/')}/videos"
        
        headers = {
            "Authorization": f"Bearer {api_key}"
            # Content-Type handled by requests for multipart
        }
        
        # Prepare multipart fields
        files = {
            'model': (None, self.config.get("model_name", "sora-2")),
            'prompt': (None, prompt),
            'seconds': (None, kwargs.get("seconds", "10")),
            'size': (None, kwargs.get("size", "1280x720"))
        }
        
        # Handle init image if provided
        if init_image:
            if init_image.startswith("http"):
                 files['input_reference'] = (None, init_image)
            elif init_image.startswith("data:"):
                 try:
                     header, encoded = init_image.split("base64,", 1)
                     import base64
                     img_data = base64.b64decode(encoded)
                     ext = "png"
                     if "jpeg" in header: ext = "jpg"
                     
                     files['input_reference'] = (f"init_image.{ext}", img_data, header.split(":")[1].split(";")[0])
                 except Exception as e:
                     print(f"[TuZiVideoAdapter] Failed to process init_image base64: {e}")
        
        try:
            response = requests.post(endpoint, headers=headers, files=files, timeout=60)
            
            if response.status_code != 200:
                try:
                    err_msg = response.json()
                except:
                    err_msg = response.text
                raise ValueError(f"TuZi Video API Error: {response.status_code} - {err_msg}")
                
            task_data = response.json()
            task_id = task_data.get("id")
            if not task_id:
                raise ValueError(f"No Task ID returned from TuZi API: {task_data}")
                
            print(f"[TuZiVideoAdapter] Task submitted: {task_id}")
            return task_id

        except Exception as e:
            print(f"[TuZiVideoAdapter] Submit Error: {e}")
            raise e

    def check_status(self, task_id: str) -> Dict[str, Any]:
        api_key = self.config.get("api_key")
        base_url = self.config.get("base_url")
        endpoint = f"{base_url.rstrip('/')}/videos/{task_id}"
        headers = {"Authorization": f"Bearer {api_key}"}

        try:
            poll_resp = requests.get(endpoint, headers=headers, timeout=30)
            if poll_resp.status_code != 200:
                print(f"[TuZiVideoAdapter] Poll warning: {poll_resp.status_code} - {poll_resp.text}")
                # Return 'running' to keep retrying unless 404?
                if poll_resp.status_code == 404:
                     return {"status": "failed", "error": "Task not found"}
                return {"status": "running", "progress": "polling"}

            poll_data = poll_resp.json()
            status = poll_data.get("status")
            
            # Map status
            if status in ["succeeded", "completed"]:
                video_url = poll_data.get("url") or poll_data.get("output")
                if isinstance(video_url, list) and video_url:
                    video_url = video_url[0]
                if not video_url and "data" in poll_data and isinstance(poll_data["data"], dict):
                    video_url = poll_data["data"].get("url")
                
                if not video_url:
                    print(f"[TuZiVideoAdapter] Warning: Could not find explicit URL in success response: {poll_data.keys()}")
                    # Consider it failed or partial?
                    # Let's return raw data in metadata if needed
                
                return {
                    "status": "succeeded",
                    "url": video_url,
                    "result": {
                        "url": video_url,
                        "content": f"Generated video using {self.config.get('model_name')}",
                        "metadata": {
                            "provider": "tuzi", 
                            "model": self.config.get("model_name"),
                            "task_id": task_id
                        }
                    }
                }
            elif status == "failed":
                return {"status": "failed", "error": poll_data.get("error") or "Unknown error"}
            else:
                # running, processing, queued
                progress_val = poll_data.get("progress")
                if progress_val:
                     # Add % if it's a number
                     p_str = str(progress_val)
                     if p_str.replace('.', '', 1).isdigit():
                         return {"status": "running", "progress": f"{p_str}%"}
                     return {"status": "running", "progress": p_str}
                return {"status": "running", "progress": status}
        
        except Exception as e:
            print(f"[TuZiVideoAdapter] Check Status Error: {e}")
            # Don't fail the loop immediately on transient network error
            return {"status": "running", "error": str(e)}

    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        task_id = self.submit(prompt, init_image, **kwargs)
        
        # Poll
        max_retries = 120
        for _ in range(max_retries):
            time.sleep(2)
            status_info = self.check_status(task_id)
            status = status_info["status"]
            
            if status == "succeeded":
                return status_info["result"]
            elif status == "failed":
                raise ValueError(f"TuZi Video Task Failed: {status_info.get('error')}")
            # Else running
            
        raise TimeoutError("TuZi Video Task timed out")

class SeedreamAdapter(GenericRestAdapter):
    def __init__(self, config):
        super().__init__(config, "Seedream")

class RunwayAdapter(VideoModelAdapter):
    def __init__(self, config):
        self.config = config

    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        api_key = self.config.get("api_key")
        if not api_key:
             raise ValueError("Runway API Key not configured")
             
        print(f"[RunwayAdapter] Generating video with prompt: {prompt[:50]}...")
        
        # Using official-ish Runway API structure (Gen-3 Alpha)
        # POST https://api.runwayml.com/v1/image_to_video (or text_to_video)
        base_url = self.config.get("base_url", "https://api.runwayml.com/v1")
        
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "X-Runway-Version": "2024-09-13" # Example version
        }
        
        payload = {
            "promptText": prompt,
            "model": "gen3a_turbo", # or similar
            "duration": 5,
            "ratio": "1280:768"
        }
        if init_image:
            payload["image"] = init_image # Assuming base64 or url
            endpoint = f"{base_url}/image_to_video"
        else:
            endpoint = f"{base_url}/text_to_video" # Hypothetical endpoint if separate
            # Actually Runway Gen-3 is often tasks/ structure. 
            # Let's assume standard Task API: POST /tasks
            endpoint = f"{base_url}/tasks"
            payload = {
                "taskType": "gen3a_turbo",
                "promptText": prompt
            }
            
        try:
            # 1. Submit Task
            resp = requests.post(endpoint, headers=headers, json=payload)
            resp.raise_for_status()
            task_id = resp.json().get("id")
            
            # 2. Poll Task
            print(f"[RunwayAdapter] Task submitted: {task_id}. Polling...")
            max_retries = 60
            for _ in range(max_retries):
                time.sleep(2)
                status_resp = requests.get(f"{base_url}/tasks/{task_id}", headers=headers)
                status_resp.raise_for_status()
                status_data = status_resp.json()
                status = status_data.get("status")
                
                if status == "SUCCEEDED":
                    output = status_data.get("output", [])
                    if output and len(output) > 0:
                        return {
                            "url": output[0],
                            "content": "Generated Video using Gen-3 Alpha",
                            "metadata": {"provider": "runway", "model": "gen-3-alpha"}
                        }
                elif status == "FAILED":
                    raise ValueError(f"Runway task failed: {status_data.get('error')}")
                    
            raise TimeoutError("Runway task timed out")
            
        except Exception as e:
            print(f"[RunwayAdapter] Error: {e}")
            raise e

class MeshyAdapter(ThreeDModelAdapter):
    def __init__(self, config):
        self.config = config

    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        api_key = self.config.get("api_key")
        if not api_key:
             raise ValueError("Meshy API Key not configured")

        print(f"[MeshyAdapter] Generating 3D model with prompt: {prompt[:50]}...")
        
        base_url = self.config.get("base_url", "https://api.meshy.ai/v1")
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json"
        }
        
        payload = {
            "mode": "preview",
            "prompt": prompt,
            "art_style": "realistic"
        }
        if init_image:
             payload["image_url"] = init_image
             endpoint = f"{base_url}/image-to-3d"
        else:
             endpoint = f"{base_url}/text-to-3d"
             
        try:
            # 1. Submit
            resp = requests.post(endpoint, headers=headers, json=payload)
            resp.raise_for_status()
            result_id = resp.json().get("result")
            
            # 2. Poll
            print(f"[MeshyAdapter] Task submitted: {result_id}. Polling...")
            max_retries = 60
            for _ in range(max_retries):
                time.sleep(2)
                status_resp = requests.get(f"{endpoint}/{result_id}", headers=headers)
                status_resp.raise_for_status()
                status_data = status_resp.json()
                status = status_data.get("status")
                
                if status == "SUCCEEDED":
                    return {
                        "url": status_data.get("model_urls", {}).get("glb"),
                        "content": "Generated 3D Model using Meshy",
                        "metadata": {"provider": "meshy", "model": "meshy-4"}
                    }
                elif status == "FAILED":
                     raise ValueError(f"Meshy task failed: {status_data.get('message')}")
                     
            raise TimeoutError("Meshy task timed out")
            
        except Exception as e:
            print(f"[MeshyAdapter] Error: {e}")
            raise e

class SDKAdapter(ImageModelAdapter):
    """
    Adapter that uses the internal lovart-ai-sdk.
    Bridge between legacy Adapter interface and new SDK.
    """
    def __init__(self, config):
        self.config = config
        provider = config.get("provider", "tuzi")
        api_key = config.get("api_key")
        base_url = config.get("base_url")
        
        if not LovartAI:
            raise ImportError("lovart-ai-sdk is not installed.")
            
        if not api_key:
             # Try to find from env if not in config
             p_upper = provider.upper()
             api_key = os.environ.get(f"{p_upper}_API_KEY")
             
        if not api_key:
             raise ValueError(f"API Key not configured for provider {provider}")
             
        self.client = LovartAI(
            provider=provider,
            api_key=api_key,
            base_url=base_url
        )
        self.provider_name = provider
        
    def generate(self, prompt: str, init_image: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        """
        Adapts SDK generate_image to legacy adapter format.
        """
        extra_images = kwargs.pop("extra_images", [])
        model = self.config.get("model_name")
        
        try:
            print(f"[SDKAdapter:{self.provider_name}] Generating with prompt: {prompt[:50]}...")
            response = self.client.image.generate(
                prompt=prompt,
                model=model,
                init_image=init_image,
                extra_images=extra_images,
                **kwargs
            )
            
            image_url = response.data[0]["url"]
            
            return {
                "url": image_url,
                "content": response.data[0].get("revised_prompt") or f"Generated using {model}",
                "metadata": {
                    "provider": self.provider_name, 
                    "model": model,
                    "sdk": True
                }
            }
            
        except Exception as e:
            print(f"[SDKAdapter:{self.provider_name}] Error: {e}")
            raise e

    def edit(self, image: bytes, prompt: str, mask: Optional[bytes] = None, **kwargs) -> Dict[str, Any]:
        """
        New method for Image Editing (Expand/Erase/Isolate).
        """
        model = self.config.get("model_name")
        
        try:
            # Setup Debug Directory
            import os
            import time
            debug_dir = os.path.join(os.getcwd(), "debug_masks")
            os.makedirs(debug_dir, exist_ok=True)
            timestamp = int(time.time())

            # 1. Save Original Input Image
            try:
                img_pil = Image.open(io.BytesIO(image)).convert("RGBA")
                img_pil.save(os.path.join(debug_dir, f"{timestamp}_1_input.png"))
            except Exception as e:
                print(f"[SDKAdapter] Failed to save debug input image: {e}")

            # Pre-process mask for TuZi/OpenAI compatibility
            # Convert Black(Keep)/White(Edit) Opaque mask to Opaque(Keep)/Transparent(Edit) RGBA
            if mask:
                try:
                    mask_img = Image.open(io.BytesIO(mask)).convert("L")
                    
                    # 2. Create and Save Overlay (Input + Mask)
                    try:
                        # Create a red overlay for the mask area
                        # Mask: White (255) is Edit area.
                        overlay = Image.new("RGBA", img_pil.size, (255, 0, 0, 100)) # Red with alpha
                        # Use mask as alpha for the overlay (White parts of mask become Red)
                        overlay_mask = mask_img.copy() # 255 is Edit
                        
                        # We want to show RED where we are editing (White in mask)
                        # So we can paste the overlay using the mask itself
                        debug_overlay = img_pil.copy()
                        debug_overlay.paste(overlay, (0, 0), overlay_mask)
                        debug_overlay.save(os.path.join(debug_dir, f"{timestamp}_2_input_with_mask.png"))
                    except Exception as e:
                        print(f"[SDKAdapter] Failed to save debug overlay: {e}")

                    # Save original mask for debugging
                    try:
                        mask_img.save(os.path.join(debug_dir, f"{timestamp}_mask_raw.png"))
                    except Exception as debug_e:
                        print(f"Debug save failed: {debug_e}")

                    # Final Strategy Check based on Failure Analysis:
                    # 1. "Inverted" (White Background, Black Mask) -> Background Erased. Conclusion: White = Edit.
                    # 2. "White Base + Transparent Mask" -> Full Image Erased. Conclusion: API ignores Alpha, sees White Base = Full Edit.
                    # 
                    # Correct Strategy based on TuZi API Docs:
                    # "fully transparent areas (e.g., alpha is zero) indicate where image should be edited"
                    # 
                    # Input from frontend: Black(0)=Background/Keep, White(255)=Stroke/Edit.
                    # 
                    # We need to convert:
                    # White (255) -> Transparent (Alpha 0)
                    # Black (0) -> Opaque (Alpha 255)
                    
                    new_mask = Image.new("RGBA", mask_img.size)
                    width, height = mask_img.size
                    
                    # Convert L mask to numpy array for faster processing if needed, 
                    # but pure PIL is fine for now.
                    # Let's use point() or simple pixel manipulation logic
                    
                    # Create the Alpha channel: 
                    # Where Input is 255 (White/Edit), Alpha should be 0.
                    # Where Input is 0 (Black/Keep), Alpha should be 255.
                    # Logic: Alpha = 255 - Input
                    
                    alpha_channel = mask_img.point(lambda p: 255 - p)
                    
                    # Create RGB channels (doesn't matter much if alpha is 0, but keep it black/white)
                    # Let's just make it all black, and let alpha control visibility
                    # Or better: Standard masking usually has the visible part as the image content?
                    # No, this is the MASK file.
                    
                    # Set RGB to Black (0,0,0) or White(255,255,255)?
                    # Usually: Transparent pixels are edited. Opaque pixels are KEPT.
                    # So the Opaque pixels should ideally match the image or be black?
                    # OpenAI docs say: "The transparent areas of the mask indicate where the image should be edited."
                    # It doesn't explicitly say what color the opaque areas should be, but usually it doesn't matter.
                    
                    # Let's create a black image with the calculated alpha
                    new_mask = Image.new("RGBA", mask_img.size, (0, 0, 0, 0))
                    new_mask.putalpha(alpha_channel)
                    
                    # Save converted mask for debugging
                    try:
                        new_mask.save(os.path.join(debug_dir, f"{timestamp}_mask_final_transparent_edit.png"))
                        print(f"[SDKAdapter] Saved debug mask (Transparent=Edit, Opaque=Keep) to {debug_dir}")
                    except: pass
                    
                    # Save back to bytes
                    byte_arr = io.BytesIO()
                    new_mask.save(byte_arr, format='PNG')
                    mask = byte_arr.getvalue()
                except Exception as e:
                    print(f"[SDKAdapter:{self.provider_name}] Mask conversion failed: {e}")

            print(f"[SDKAdapter:{self.provider_name}] Editing image...")
            response = self.client.image.edit(
                image=image,
                prompt=prompt,
                mask=mask,
                model=model,
                **kwargs
            )
            
            image_url = response.data[0]["url"]

            # 3. Download and Save Result Image
            try:
                res_img_resp = requests.get(image_url, timeout=30)
                if res_img_resp.status_code == 200:
                    with open(os.path.join(debug_dir, f"{timestamp}_3_result.png"), "wb") as f:
                        f.write(res_img_resp.content)
            except Exception as e:
                print(f"[SDKAdapter] Failed to save debug result image: {e}")
            
            return {
                "url": image_url,
                "content": response.data[0].get("revised_prompt") or "Edited image",
                "metadata": {
                    "provider": self.provider_name,
                    "model": model,
                    "sdk": True
                }
            }
        except Exception as e:
            print(f"[SDKAdapter:{self.provider_name}] Edit Error: {e}")
            raise e

    def remove_background(self, image: bytes, **kwargs) -> Dict[str, Any]:
        """
        Method for Background Removal.
        """
        model = self.config.get("model_name")
        
        try:
            print(f"[SDKAdapter:{self.provider_name}] Removing background...")
            response = self.client.image.remove_background(
                image=image,
                model=model,
                **kwargs
            )
            
            image_url = response.data[0]["url"]
            
            return {
                "url": image_url,
                "content": "Removed background",
                "metadata": {
                    "provider": self.provider_name,
                    "model": model,
                    "sdk": True
                }
            }
        except Exception as e:
            print(f"[SDKAdapter:{self.provider_name}] Remove BG Error: {e}")
            # Fallback if API fails? Maybe not, SDK should handle it.
            raise e
