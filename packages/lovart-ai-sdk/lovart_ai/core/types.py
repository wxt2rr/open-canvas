from typing import Optional, Dict, Any, List, Union, Literal
from pydantic import BaseModel

class ImageEditRequest(BaseModel):
    image: bytes
    mask: Optional[bytes] = None
    prompt: str
    n: int = 1
    size: str = "1024x1024"
    response_format: Literal["url", "b64_json"] = "url"
    model: Optional[str] = None

class ImageGenerationResponse(BaseModel):
    created: int
    data: List[Dict[str, Any]]
