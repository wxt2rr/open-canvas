import os
try:
    import jwt
except ImportError:
    jwt = None
import httpx
import datetime
from logger import logger

# Configuration
API_URL = os.environ.get("API_URL", "http://localhost:8000")
JWT_SECRET = os.environ.get("JWT_SECRET", "lovart-secret-key-change-me")

def create_token(user_id: str) -> str:
    """Create a JWT token for the user to authenticate with the backend."""
    if jwt is None:
        logger.warning("Billing: PyJWT not installed. Returning dummy token.")
        return "dummy-token"

    payload = {
        "id": user_id,
        "username": "agent-proxy", # Placeholder
        "exp": datetime.datetime.utcnow() + datetime.timedelta(minutes=5)
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")

async def deduct_fee(user_id: str, amount: int, description: str, metadata: dict = None) -> bool:
    """
    Deduct fee from user's wallet via Backend API.
    Returns True if successful, False otherwise.
    """
    if not user_id:
        logger.warning("Billing: No user_id provided. Skipping deduction.")
        return True # Skip billing for anonymous/dev usage if needed

    token = create_token(user_id)
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json"
    }
    
    payload = {
        "amount": amount,
        "description": description,
        "metadata": metadata or {}
    }
    
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.post(f"{API_URL}/billing/deduct", json=payload, headers=headers)
            
            if resp.status_code == 200:
                logger.info(f"Billing: Deducted {amount} credits for user {user_id}. Desc: {description}")
                return True
            else:
                logger.error(f"Billing: Failed to deduct credits. Status: {resp.status_code}, Body: {resp.text}")
                return False
    except Exception as e:
        logger.error(f"Billing: Connection error: {e}")
        return False

async def get_pricing(model_name: str, task_type: str) -> int:
    """
    Get pricing for a specific model and task.
    For now, we can hardcode defaults or fetch from backend.
    """
    # Simple hardcoded defaults for MVP
    defaults = {
        "flux-schnell": 10,
        "sdxl": 20,
        "dall-e-3": 50,
        "gen-3-alpha": 100, # Video
        "meshy-4": 40, # 3D
        "qwen-vl": 15 # Edit
    }
    
    return defaults.get(model_name, 10) # Default to 10 credits
