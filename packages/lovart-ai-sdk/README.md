# Lovart AI SDK

Internal SDK for unifying AI model access across Lovart microservices.

## Usage

```python
from lovart_ai import LovartAI

client = LovartAI(
    provider="tuzi",
    api_key="...",
    base_url="..."
)

# Chat
response = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Hello"}]
)

# Image Edit (Erase/Expand)
result = client.image.edit(
    image=image_bytes,
    mask=mask_bytes,
    prompt="Remove the cat",
    model="tuzi-editor-v1"
)
```
