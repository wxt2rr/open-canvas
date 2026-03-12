import os
import requests
import json
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

class TestVideoGeneration:
    def __init__(self):
        self.api_key = os.environ.get("TUZI_API_KEY")
        self.base_url = os.environ.get("TUZI_BASE_URL", "https://api.tu-zi.com/v1")
        
        if not self.api_key:
            print("❌ Error: TUZI_API_KEY not found in environment variables.")
            print("Please ensure you have a .env file with TUZI_API_KEY configured.")
            return

        print(f"✅ Configuration loaded.")
        print(f"   Base URL: {self.base_url}")
        print(f"   API Key: {self.api_key[:8]}...{self.api_key[-4:]}")

    def test_sora_generation(self):
        if not self.api_key:
            return

        models_to_test = ["sora-2"]
        
        for model_id in models_to_test:
            print(f"\n🚀 Starting Test: {model_id}")
            
            # Endpoint
            endpoint = f"{self.base_url.rstrip('/')}/chat/completions"
            
            # Headers
            headers = {
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json"
            }
            
            # Payload (Matching TuZiAdapter logic)
            prompt = "A cinematic drone shot of a futuristic city at sunset, neon lights, flying cars, 4k resolution"
            payload = {
                "model": model_id, 
                "messages": [
                    {
                        "role": "user",
                        "content": [{"type": "text", "text": prompt}]
                    }
                ],
                "stream": False
            }
            
            print(f"📡 Sending request to {endpoint}...")
            print(f"📝 Model: {payload['model']}")

            try:
                response = requests.post(endpoint, headers=headers, json=payload, timeout=60)
                
                print(f"📥 Response Status: {response.status_code}")
                
                if response.status_code != 200:
                    print(f"❌ Request failed: {response.text}")
                    continue

                data = response.json()
                
                # Extract content
                try:
                    content = data["choices"][0]["message"]["content"]
                    print("\n📄 Raw Response Content:")
                    print("-" * 50)
                    print(content)
                    print("-" * 50)
                    
                    # Check for URL
                    import re
                    url_match = re.search(r'https?://[^\s\)]+', content)
                    
                    if url_match:
                        print(f"\n✅ SUCCESS: Found URL in response: {url_match.group(0)}")
                    else:
                        print(f"\n❌ FAILURE: No URL found in response.")
                        if "can't generate" in content or "cannot generate" in content:
                            print("   !!! REPRODUCED: Model explicitly refused to generate video.")
                        
                except KeyError as e:
                    print(f"\n❌ Failed to parse standard chat completion structure: {e}")
                    print(f"Full JSON: {json.dumps(data, indent=2)}")

            except Exception as e:
                print(f"\n❌ Exception occurred: {e}")

if __name__ == "__main__":
    tester = TestVideoGeneration()
    tester.test_sora_generation()
