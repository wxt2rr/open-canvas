from typing import Optional, Union
from ..providers.base import BaseProvider
from ..providers.tuzi import TuZiProvider
# from ..providers.openai import OpenAIProvider
from .types import ImageEditRequest, ImageGenerationResponse

class LovartAI:
    def __init__(self, provider: str, api_key: str, base_url: Optional[str] = None):
        self.provider_name = provider.lower()
        self.provider: BaseProvider
        
        if self.provider_name == "tuzi":
            self.provider = TuZiProvider(api_key, base_url or "https://api.tu-zi.com")
        # elif self.provider_name == "openai":
        #     self.provider = OpenAIProvider(api_key, base_url)
        else:
            raise ValueError(f"Unsupported provider: {provider}")
            
    @property
    def image(self):
        return self._ImageNamespace(self.provider)
        
    @property
    def chat(self):
        return self._ChatNamespace(self.provider)

    class _ImageNamespace:
        def __init__(self, provider: BaseProvider):
            self.provider = provider
            
        def edit(self, image: bytes, prompt: str, mask: Optional[bytes] = None, **kwargs):
            req = ImageEditRequest(
                image=image,
                mask=mask,
                prompt=prompt,
                **kwargs
            )
            return self.provider.edit_image(req)
            
        def remove_background(self, image: bytes, **kwargs):
            return self.provider.remove_background(image, **kwargs)

        def generate(self, prompt: str, **kwargs):
            return self.provider.generate_image(prompt, **kwargs)

    class _ChatNamespace:
        def __init__(self, provider: BaseProvider):
            self.provider = provider
            
        def completions(self, **kwargs):
            # Simplified for now
            pass
