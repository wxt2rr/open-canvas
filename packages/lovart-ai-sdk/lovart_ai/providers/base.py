from abc import ABC, abstractmethod
from typing import Dict, Any, Optional
from ..core.types import ImageEditRequest, ImageGenerationResponse

class BaseProvider(ABC):
    def __init__(self, api_key: str, base_url: Optional[str] = None):
        self.api_key = api_key
        self.base_url = base_url

    @abstractmethod
    def chat_complete(self, model: str, messages: list, **kwargs) -> Dict[str, Any]:
        pass

    @abstractmethod
    def generate_image(self, prompt: str, **kwargs) -> Dict[str, Any]:
        pass

    @abstractmethod
    def edit_image(self, request: ImageEditRequest) -> ImageGenerationResponse:
        pass

    @abstractmethod
    def remove_background(self, image: bytes, **kwargs) -> ImageGenerationResponse:
        pass
