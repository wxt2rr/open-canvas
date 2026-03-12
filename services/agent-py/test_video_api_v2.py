import os
import time
import requests
import json
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

class TestVideoGenerationV2:
    def __init__(self):
        self.api_key = os.environ.get("TUZI_API_KEY")
        self.base_url = os.environ.get("TUZI_BASE_URL", "https://api.tu-zi.com/v1")
        
        if not self.api_key:
            print("❌ Error: TUZI_API_KEY not found in environment variables.")
            return

        print(f"✅ Configuration loaded.")
        print(f"   Base URL: {self.base_url}")

    def test_sora_generation(self):
        print("\n🚀 Starting Test: Sora-2 Video Generation (New Endpoint)")
        
        # Endpoint
        endpoint = f"{self.base_url.rstrip('/')}/videos"
        
        # Headers (requests handles multipart boundary automatically if we don't set Content-Type)
        headers = {
            "Authorization": f"Bearer {self.api_key}"
        }
        
        # Payload
        prompt = "A cinematic drone shot of a futuristic city at sunset, neon lights, flying cars, 4k resolution"
        
        # Multipart form data
        data = {
            "model": "sora-2",
            "prompt": prompt,
            "seconds": "10",
            "size": "1280x720"
        }
        
        # Requests automatically sets Content-Type to multipart/form-data with boundary
        # But we need to make sure we are not sending JSON
        
        print(f"📡 Sending POST request to {endpoint}...")
        print(f"📝 Payload: {json.dumps(data, indent=2)}")

        try:
            # 1. Submit Task
            # IMPORTANT: data=data sends form-urlencoded by default if no files
            # To force multipart, we might need to provide a dummy file or explicitly construct it.
            # But let's try standard requests behavior first. 
            # Actually, to force multipart without files, we can just use the files parameter with None for content?
            # Or just let requests handle it if we have no files? 
            # Wait, the error "*** is not iterable" usually comes from server side python code failing to iterate something.
            # Maybe it expects 'files' to be present?
            
            # Let's try sending an empty files dict to force multipart logic if needed, 
            # or just use data.
            # However, requests.post(url, data=dict) sends application/x-www-form-urlencoded
            # Documentation says "Body 参数 multipart/form-data". 
            # So we MUST send multipart.
            
            # Trick to force multipart in requests without actual files:
            # files = {'dummy': (None, 'dummy')}
            # But that adds a field.
            
            # A cleaner way is using MultipartEncoder, but that requires toolbelt.
            # Let's try adding a dummy file input if the API allows optional files, 
            # or just rely on the fact that we might need to be more explicit.
            
            # Let's try with requests and verify headers.
            # If we don't provide 'files', requests sends form-urlencoded.
            # We need to send multipart.
            
            files = {
                'model': (None, 'sora-2'),
                'prompt': (None, prompt),
                'seconds': (None, '10'),
                'size': (None, '1280x720')
            }
            
            response = requests.post(endpoint, headers=headers, files=files, timeout=60)
            
            print(f"\n📥 Submit Response Status: {response.status_code}")
            
            if response.status_code != 200:
                print(f"❌ Request failed: {response.text}")
                return

            task_data = response.json()
            print(f"📄 Task Data: {json.dumps(task_data, indent=2)}")
            
            task_id = task_data.get("id")
            if not task_id:
                print("❌ No Task ID returned.")
                return
                
            print(f"\n🔄 Polling for task {task_id}...")
            
            # 2. Poll Task
            # Assuming GET /v1/videos/{id} or /v1/tasks/{id}
            # Let's try /v1/videos/{id} first as it's most standard for REST
            poll_endpoint = f"{endpoint}/{task_id}"
            
            max_retries = 30
            for i in range(max_retries):
                time.sleep(2)
                
                poll_resp = requests.get(poll_endpoint, headers=headers, timeout=30)
                if poll_resp.status_code != 200:
                    print(f"⚠️ Poll failed ({poll_resp.status_code}): {poll_resp.text}")
                    continue
                    
                poll_data = poll_resp.json()
                status = poll_data.get("status")
                progress = poll_data.get("progress")
                
                print(f"   [{i+1}/{max_retries}] Status: {status}, Progress: {progress}%")
                
                if status == "succeeded" or status == "completed":
                    # Check for result
                    # The doc doesn't explicitly say where the URL is, but usually it's in 'output' or 'url'
                    # Or maybe in 'data' list
                    print(f"\n✅ Generation Complete!")
                    print(f"📄 Full Result: {json.dumps(poll_data, indent=2)}")
                    return
                
                if status == "failed":
                    print(f"\n❌ Generation Failed: {poll_data.get('error')}")
                    return

        except Exception as e:
            print(f"\n❌ Exception occurred: {e}")

if __name__ == "__main__":
    tester = TestVideoGenerationV2()
    tester.test_sora_generation()
