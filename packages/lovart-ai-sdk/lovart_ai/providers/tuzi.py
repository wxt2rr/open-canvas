import httpx
import base64
import re
import time
from typing import Dict, Any, Optional
from .base import BaseProvider
from ..core.types import ImageEditRequest, ImageGenerationResponse

class TuZiProvider(BaseProvider):
    def __init__(self, api_key: str, base_url: str = "https://api.tu-zi.com"):
        super().__init__(api_key, base_url)
        self.client = httpx.Client(
            base_url=base_url,
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=120.0
        )

    def chat_complete(self, model: str, messages: list, **kwargs) -> Dict[str, Any]:
        # TuZi uses standard OpenAI Chat Completions format
        endpoint = "/v1/chat/completions"
        if "chat/completions" in self.base_url: # Handle case where base_url already includes it
             endpoint = ""
        
        # Clean up base_url if it ends with /v1
        if self.base_url.endswith("/v1"):
            url = "/chat/completions"
        else:
            url = "/v1/chat/completions"

        response = self.client.post(url, json={
            "model": model,
            "messages": messages,
            **kwargs
        })
        response.raise_for_status()
        return response.json()

    def generate_image(self, prompt: str, init_image: Optional[str] = None, extra_images: list = None, model: str = "gemini-3-pro-image-preview", **kwargs) -> ImageGenerationResponse:
        """
        Generates image using TuZi's Chat Completion API (Multimodal -> Image).
        """
        # Construct Chat Messages
        content = [{"type": "text", "text": prompt}]
        
        # Add reference image if present (Image-to-Image)
        if init_image:
            content.append({
                "type": "image_url",
                "image_url": {"url": init_image}
            })
            
        # Add extra images if present (Multi-Image Reference)
        if extra_images:
            for img_url in extra_images:
                content.append({
                    "type": "image_url",
                    "image_url": {"url": img_url}
                })
            
        payload = {
            "model": model,
            "messages": [
                {
                    "role": "user",
                    "content": content
                }
            ],
            "stream": False
        }
        
        # Call Chat Completion
        # We use the raw client to ensure we hit the right endpoint structure expected by TuZi
        # TuZiAdapter uses /chat/completions.
        
        # Determine endpoint
        url = "/chat/completions"
        if "/v1" not in self.base_url and "api.tu-zi.com" in self.base_url:
             url = "/v1/chat/completions"
             
        response = self.client.post(url, json=payload)
        response.raise_for_status()
        data = response.json()
        
        # Parse Response to extract URL
        msg_content = data["choices"][0]["message"]["content"]
        
        # URL extraction
        url_match = re.search(r'https?://[^\s\)]+', msg_content)
        
        if url_match:
            image_url = url_match.group(0)
            if image_url.endswith(")"): image_url = image_url[:-1]
        else:
             # Fallback: check if there is an explicit image field (rare for this specific flow but good for robustness)
             raise ValueError(f"Could not find URL in TuZi response: {msg_content}")

        # Construct ImageGenerationResponse
        return ImageGenerationResponse(
            created=int(time.time()),
            data=[{"url": image_url, "revised_prompt": msg_content}]
        )

    def _get_closest_aspect_ratio(self, width: int, height: int) -> str:
        """
        Maps pixel dimensions to the closest supported aspect ratio for TuZi API.
        Supported: 1x1, 2x3, 3x2, 3x4, 4x3, 4x5, 5x4, 9x16, 16x9, 21x9
        """
        supported_ratios = {
            "1x1": 1.0,
            "2x3": 2/3,
            "3x2": 3/2,
            "3x4": 3/4,
            "4x3": 4/3,
            "4x5": 4/5,
            "5x4": 5/4,
            "9x16": 9/16,
            "16x9": 16/9,
            "21x9": 21/9
        }
        
        target_ratio = width / height
        
        closest_ratio_name = "1x1"
        min_diff = float('inf')
        
        for name, ratio in supported_ratios.items():
            diff = abs(target_ratio - ratio)
            if diff < min_diff:
                min_diff = diff
                closest_ratio_name = name
                
        return closest_ratio_name

    def edit_image(self, request: ImageEditRequest) -> ImageGenerationResponse:
        """
        Implements TuZi's Image Edit API: POST /v1/images/edits
        """
        files = {
            "image": ("image.png", request.image, "image/png")
        }
        
        if request.mask:
            files["mask"] = ("mask.png", request.mask, "image/png")
        
        # Handle size parameter (convert WxH to aspect ratio enum if needed)
        size_param = request.size
        if size_param and "x" in size_param:
            try:
                w, h = map(int, size_param.split("x"))
                size_param = self._get_closest_aspect_ratio(w, h)
            except ValueError:
                # If parsing fails, pass it as is (might be already in correct format or strictly invalid)
                pass

        data = {
            "prompt": request.prompt,
            "n": str(request.n),
            "size": size_param,
            "response_format": request.response_format
        }
        
        if request.model:
            data["model"] = request.model
            
        # Determine endpoint
        url = "/images/edits"
        if "/v1" not in self.base_url:
             url = "/v1/images/edits"

        response = self.client.post(
            url,
            data=data,
            files=files
        )
        
        if response.status_code != 200:
            print(f"[TuZiProvider] Error: {response.text}")
            
        response.raise_for_status()
        json_data = response.json()
        
        return ImageGenerationResponse(**json_data)

    def remove_background(self, image: bytes, **kwargs) -> ImageGenerationResponse:
        """
        TuZi does not support remove_background currently.
        """
        raise NotImplementedError("TuZi provider does not support remove_background")
