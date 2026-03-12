from typing import List, Dict, Any

# 1. Provider Definitions
# Maps provider ID to configuration metadata
PROVIDERS = {
    "openai": {
        "adapter": "OpenAIAdapter",
        "env_prefix": "OPENAI"
    },
    "banana": {
        "adapter": "BananaAdapter",
        "env_prefix": "BANANA"
    },
    "dream": {
        "adapter": "SeedreamAdapter",
        "env_prefix": "DREAM"
    },
    "tuzi": {
        "adapter": "TuZiAdapter",
        "env_prefix": "TUZI",
        "default_base_url": "https://api.tu-zi.com/v1" 
    },
    "tuzi-video": {
        "adapter": "TuZiVideoAdapter",
        "env_prefix": "TUZI",
        "default_base_url": "https://api.tu-zi.com/v1"
    },
    "runway": {
        "adapter": "RunwayAdapter",
        "env_prefix": "RUNWAY"
    },
    "meshy": {
        "adapter": "MeshyAdapter",
        "env_prefix": "MESHY"
    },
    "volcengine": {
        "adapter": "OpenAIAdapter",
        "env_prefix": "VOLCENGINE",
        "default_base_url": "https://ark.cn-beijing.volces.com/api/v3"
    }
}
