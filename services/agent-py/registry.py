from typing import Dict, Any, List, Optional, Type
import os
import json
import requests
from adapters import (
    BaseAdapter, ImageModelAdapter, VideoModelAdapter, ThreeDModelAdapter,
    OpenAIAdapter, BananaAdapter, SeedreamAdapter,
    RunwayAdapter, MeshyAdapter, TuZiAdapter, TuZiVideoAdapter, SDKAdapter
)
from model_catalog import PROVIDERS
from logger import logger

import time

class ModelRegistry:
    _instance = None
    
    def __init__(self):
        self.models: Dict[str, Dict[str, Any]] = {}
        self.last_load_time = 0
        self._load_models()
    
    @classmethod
    def get_instance(cls):
        if cls._instance is None:
            cls._instance = ModelRegistry()
        return cls._instance

    def refresh_if_needed(self, ttl=5):
        """Reload models if cache is older than ttl seconds"""
        if time.time() - self.last_load_time > ttl:
            logger.info("Refreshing model registry...")
            self._load_models()
        
    def _load_models(self):
        """
        Load models from updated MODEL_CATALOG structure.
        Resolves the best available provider for each abstract model.
        """
        self.last_load_time = time.time()
        adapter_map = {
            "OpenAIAdapter": OpenAIAdapter,
            "BananaAdapter": BananaAdapter,
            "SeedreamAdapter": SeedreamAdapter,
            "RunwayAdapter": RunwayAdapter,
            "MeshyAdapter": MeshyAdapter,
            "TuZiAdapter": SDKAdapter, # Use SDK for TuZi
            "TuZiVideoAdapter": TuZiVideoAdapter,
            "SDKAdapter": SDKAdapter
        }

        # 1. Fetch Remote Configs
        remote_models = {}
        try:
            api_url = os.environ.get("API_URL", "http://localhost:8000")
            print(f"Fetching models from {api_url}/billing/pricing")
            resp = requests.get(f"{api_url}/billing/pricing", timeout=3)
            print(f"Response status: {resp.status_code}")
            if resp.status_code == 200:
                data = resp.json()
                print(f"Got {len(data)} rules from backend")
                for rule in data:
                    try:
                        cfg = json.loads(rule.get("config") or "{}")
                        mid = rule.get("model_name")
                        
                        # Support new implementation list structure
                        implementations = []
                        if "implementations" in rule and len(rule["implementations"]) > 0:
                            for impl in rule["implementations"]:
                                implementations.append({
                                    "provider": impl.get("provider_type"),
                                    "model_id": impl.get("model_id"),
                                    "api_config": impl.get("api_config", {}),
                                    "priority": impl.get("priority", 0),
                                    "qps": impl.get("qps", 2.0)
                                })
                        else:
                            # Fallback to legacy fields
                            provider = rule.get("provider")
                            if provider:
                                implementations.append({
                                    "provider": provider,
                                    "model_id": mid, 
                                    "api_config": cfg.get("api_config", {})
                                })
                        
                        if mid and len(implementations) > 0:
                            tt = rule.get("task_type", "image")
                            mtype = "image"
                            if "video" in tt: mtype = "video"
                            elif "3d" in tt: mtype = "3d"
                            elif "vision" in tt: mtype = "vision"
                            elif "text" in tt or "chat" in tt: mtype = "text"
                            
                            remote_models[mid] = {
                                "name": mid, 
                                "description": rule.get("description", ""),
                                "type": mtype,
                                "capabilities": cfg.get("capabilities", []), 
                                "max_quantity": cfg.get("max_quantity", 1),
                                "supported_sizes": cfg.get("supported_sizes", []),
                                "supported_resolutions": cfg.get("supported_resolutions", []),
                                "supports_reference_image": cfg.get("supports_reference_image", False),
                                "implementations": implementations
                            }
                    except Exception as e:
                        logger.warning(f"Failed to parse rule {rule.get('id')}: {e}")
        except Exception as e:
            logger.warning(f"Failed to fetch remote models: {e}")

        # 2. Use Remote Models
        combined_models = remote_models
        if not combined_models:
             logger.warning("No remote models found. Registry will be empty.")
        
        for m_id, m_def in combined_models.items():
            # Find a valid implementation
            selected_impl = None
            config = {}
            is_configured = False
            
            # 1. Check for explicit provider override via Env (e.g. MODEL_NANO_BANANA_PROVIDER=tuzi)
            # env_provider_override = os.environ.get(f"MODEL_{m_id.upper().replace('-', '_')}_PROVIDER")
            env_provider_override = None
            
            implementations = m_def["implementations"]
            if env_provider_override:
                # Filter to only the overridden provider if it exists
                implementations = [i for i in implementations if i["provider"] == env_provider_override.lower()] or implementations
            
            # 2. Iterate implementations to find the first configured one
            for impl in implementations:
                provider_id = impl["provider"]
                provider_def = PROVIDERS.get(provider_id)
                if not provider_def: 
                    print(f"Provider {provider_id} not found in PROVIDERS")
                    continue
                
                # Check configuration
                cfg = self._resolve_config(m_id, provider_id, provider_def)
                print(f"Checking config for {m_id} with provider {provider_id}: {cfg}")
                
                # Merge explicit api_config from implementation (remote)
                if impl.get("api_config"):
                    cfg.update(impl["api_config"])
                
                if cfg.get("api_key"):
                    selected_impl = impl
                    config = cfg
                    # Inject provider-specific model ID into config
                    config["model_name"] = impl.get("model_id", m_id)
                    # Inject provider defaults if not present
                    if not config.get("base_url") and provider_def.get("default_base_url"):
                        config["base_url"] = provider_def["default_base_url"]
                    
                    is_configured = True
                    break # Found a working implementation
            
            # 3. Fallback if no configured implementation found
            if not selected_impl:
                default_impl = m_def["implementations"][0]
                provider_id = default_impl["provider"]
                provider_def = PROVIDERS.get(provider_id)
                selected_impl = default_impl
                
                config = self._resolve_config(m_id, provider_id, provider_def)
                if default_impl.get("api_config"):
                    config.update(default_impl["api_config"])

                config["model_name"] = default_impl.get("model_id", m_id)
                if not config.get("base_url") and provider_def and provider_def.get("default_base_url"):
                    config["base_url"] = provider_def["default_base_url"]

            if not selected_impl:
                logger.warning(f"Model {m_id} has no valid implementations.")
                continue
                
            adapter_name = PROVIDERS[selected_impl["provider"]]["adapter"]
            
            self.models[m_id] = {
                "id": m_id,
                "name": m_def["name"],
                "description": m_def.get("description", ""),
                "type": m_def["type"],
                "capabilities": m_def.get("capabilities", []),
                "provider": selected_impl["provider"], # The active provider
                "adapter_cls": adapter_map.get(adapter_name),
                "config": config,
                "qps": selected_impl.get("qps", 2.0),
                "max_quantity": m_def.get("max_quantity", 1),
                "supported_sizes": m_def.get("supported_sizes", []),
                "supported_resolutions": m_def.get("supported_resolutions", []),
                "supports_reference_image": m_def.get("supports_reference_image", False),
                "configured": is_configured
            }

    def _resolve_config(self, model_id: str, provider_id: str, provider_def: Dict) -> Dict[str, Any]:
        """
        Load config from env.
        1. MODEL_{ID}_API_KEY (Specific Override)
        2. {PROVIDER}_API_KEY (Provider Global)
        """
        # env = os.environ
        # m_upper = model_id.upper().replace("-", "_")
        # p_upper = provider_def["env_prefix"]
        
        # api_key = env.get(f"MODEL_{m_upper}_API_KEY") or env.get(f"{p_upper}_API_KEY")
        # base_url = env.get(f"MODEL_{m_upper}_BASE_URL") or env.get(f"{p_upper}_BASE_URL")
        
        return {
            "api_key": None,
            "base_url": None
        }
        
    def get_adapter(self, model_id: str) -> Optional[BaseAdapter]:
        model = self.models.get(model_id)
        if not model:
            return None
            
        # Inject the loaded config into the adapter
        cfg = {
            "provider": model["provider"],
            **model["config"]
        }
        
        if not model["adapter_cls"]:
            logger.error(f"Adapter class not found for model {model_id}")
            return None
            
        return model["adapter_cls"](cfg)

    def get_model_config(self, model_id: str) -> Optional[Dict[str, Any]]:
        model = self.models.get(model_id)
        if not model:
            return None
        
        # Return a merged dict of config + metadata
        # This allows consumers to access capabilities like supports_reference_image
        # which are stored on the model definition, not inside the 'config' dict.
        cfg = model["config"].copy()
        cfg["max_quantity"] = model.get("max_quantity", 1)
        cfg["supported_sizes"] = model.get("supported_sizes", [])
        cfg["supported_resolutions"] = model.get("supported_resolutions", [])
        cfg["supports_reference_image"] = model.get("supports_reference_image", False)
        
        return cfg
        
    def list_models(self, model_type: Optional[str] = None) -> List[Dict[str, Any]]:
        results = []
        for mid, data in self.models.items():
            if model_type and data["type"] != model_type:
                continue
                
            results.append({
                "id": mid,
                "name": data["name"],
                "description": data.get("description", ""),
                "type": data["type"],
                "provider": data["provider"],
                "configured": data["configured"],
                "capabilities": {cap: True for cap in data["capabilities"]}
            })
        return results

    def auto_select_model(self, prompt: str, task_type: str = "image", has_ref_image: bool = False) -> str:
        """
        Heuristic based auto-selection.
        Only selects from configured models.
        """
        logger.debug(f"Registry: Auto-selecting model for task '{task_type}' with prompt length {len(prompt)}")
        prompt = prompt.lower()
        
        # Filter for available models of the requested type
        available = [
            m for m in self.models.values() 
            if m["type"] == task_type and m["configured"]
        ]
        
        # Filter by reference image support if required
        if has_ref_image:
            available_with_ref = [m for m in available if m.get("supports_reference_image", False)]
            if available_with_ref:
                available = available_with_ref
            else:
                logger.warning(f"Registry: No configured models support reference image for task '{task_type}'. Falling back to all available.")

        if not available:
            logger.warning(f"Registry: No configured models found for task '{task_type}'. Falling back to defaults.")
            # Return any model of that type
            candidates = [m for m in self.models.values() if m["type"] == task_type]
            if candidates:
                return candidates[0]["id"]
            return "nano-banana"
            
        # Scoring mechanism based on capabilities
        scored_models = []
        for m in available:
            score = 0
            caps = m.get("capabilities", [])
            m_id = m["id"]
            
            # Exact/Partial Model Name Match in Prompt (Highest Priority)
            # This handles cases where LLM failed to extract model_id but user mentioned it
            if m_id in prompt:
                score += 100 + len(m_id) # Prefer longer/more specific matches (e.g. "pro")
            elif m_id.replace("-", " ") in prompt:
                score += 90 + len(m_id)
            
            # Match capabilities with prompt keywords
            if "fast" in caps:
                score += 1 # Base preference for speed
            
            if "high-quality" in caps and ("high quality" in prompt or "hd" in prompt or "detailed" in prompt):
                score += 5
                
            if "artistic" in caps and ("art" in prompt or "painting" in prompt or "style" in prompt):
                score += 5
                
            if "control-net" in caps and ("control" in prompt or "pose" in prompt):
                score += 10 # High priority for control requests
                
            if "text-to-image" in caps and task_type == "image":
                score += 1
                
            # Prefer models with more specific capabilities matching the prompt
            # (Simple keyword matching)
            
            scored_models.append((score, m))
            
        # Sort by score descending
        scored_models.sort(key=lambda x: x[0], reverse=True)
        
        selection = scored_models[0][1]["id"]
        logger.info(f"Registry: Selected model '{selection}' with score {scored_models[0][0]}")
        
        return selection
