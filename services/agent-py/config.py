import os
import requests
import json
from typing import Dict, Optional, Literal, Any
from pydantic import BaseModel, Field, ConfigDict

class ModelConfig(BaseModel):
    model_config = ConfigDict(protected_namespaces=())
    provider: str
    model_name: str
    api_key: Optional[str] = None
    base_url: Optional[str] = None
    api_version: Optional[str] = None

class AppConfig(BaseModel):
    # Primary Text/Planning Model
    text_model: ModelConfig = Field(default_factory=lambda: ModelConfig(
        provider="unconfigured",
        model_name="unconfigured"
    ))

    # Vision Analysis Model (Multimodal)
    vision_model: ModelConfig = Field(default_factory=lambda: ModelConfig(
        provider="unconfigured",
        model_name="unconfigured"
    ))
    
    # Image Generation Model
    image_model: ModelConfig = Field(default_factory=lambda: ModelConfig(
        provider="unconfigured", 
        model_name="unconfigured"
    ))
    
    # Video Generation Model
    video_model: ModelConfig = Field(default_factory=lambda: ModelConfig(
        provider="unconfigured",
        model_name="unconfigured"
    ))
    
    # 3D Generation Model
    three_d_model: ModelConfig = Field(default_factory=lambda: ModelConfig(
        provider="unconfigured",
        model_name="unconfigured"
    ))

def _fetch_from_backend() -> Dict[str, Any]:
    api_url = os.environ.get("API_URL", "http://localhost:8000")
    config_overrides = {}
    
    try:
        # 1. Fetch System Settings
        try:
            resp = requests.get(f"{api_url}/system/settings", timeout=2)
        except requests.exceptions.RequestException:
            # Backend might not be up yet
            return {}
            
        if resp.status_code != 200:
            return {}
        settings = resp.json()
        
        planner_id = settings.get("system_planner_model_id")
        vision_id = settings.get("system_vision_model_id")
        
        if not planner_id and not vision_id:
            return {}

        # 2. Fetch Pricing Rules to resolve IDs
        try:
            resp = requests.get(f"{api_url}/billing/pricing", timeout=3)
        except requests.exceptions.RequestException:
            return {}
            
        if resp.status_code != 200:
            return {}
        rules = resp.json()
        
        def resolve_model(rule_id: str) -> Optional[ModelConfig]:
            rule = next((r for r in rules if r["id"] == rule_id), None)
            if not rule: return None
            
            # Find best implementation
            impls = rule.get("implementations", [])
            if not impls: return None
            
            # Sort by priority (asc)
            impls.sort(key=lambda x: x.get("priority", 0))
            impl = impls[0]
            
            api_config = impl.get("api_config", {})
            
            return ModelConfig(
                provider=impl.get("provider_type", "openai"),
                model_name=impl.get("model_id", rule.get("model_name")),
                api_key=api_config.get("api_key"),
                base_url=api_config.get("base_url")
            )

        if planner_id:
            cfg = resolve_model(planner_id)
            if cfg: 
                print(f"Config: Using backend Planner Model: {cfg.model_name} ({cfg.provider})")
                config_overrides["text_model"] = cfg
            
        if vision_id:
            cfg = resolve_model(vision_id)
            if cfg: 
                print(f"Config: Using backend Vision Model: {cfg.model_name} ({cfg.provider})")
                config_overrides["vision_model"] = cfg
            
    except Exception as e:
        print(f"Failed to fetch config from backend: {e}")
        
    return config_overrides

def load_config() -> AppConfig:
    overrides = _fetch_from_backend()
    
    # Create default config (env vars)
    config = AppConfig()
    
    # Apply overrides
    if "text_model" in overrides:
        config.text_model = overrides["text_model"]
    if "vision_model" in overrides:
        config.vision_model = overrides["vision_model"]
        
    return config
