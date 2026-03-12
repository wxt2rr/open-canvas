from ultralytics import SAM
import numpy as np
import sys

# Redirect stdout/stderr to capture output
# model = SAM("sam2.1_l.pt") 
# We might need to download it if not present, but the service should have it.
# Let's check if the file exists first, otherwise use a smaller one or assume it downloads.
import os
if not os.path.exists("sam2.1_l.pt") and not os.path.exists("sam2_l.pt"):
    print("Model file not found in current dir, it might try to download.")

try:
    model = SAM("sam2.1_l.pt")
except:
    print("Loading sam2.1_l.pt failed, trying sam2_l.pt")
    try:
        model = SAM("sam2_l.pt")
    except:
        # Fallback to a small model if needed just to test API signature
        print("Loading sam2_b.pt")
        model = SAM("sam2_b.pt")

img = np.zeros((100, 100, 3), dtype=np.uint8)

print("--- Test 1: With multimask_output=True ---")
try:
    # Note: Ultralytics SAM 2 usually takes 'bboxes' or 'points'/'labels'
    # The error was in passing kwargs to predict
    results = model.predict(source=img, points=[[50, 50]], labels=[1], multimask_output=True, verbose=False)
    print("Success!")
except Exception as e:
    print(f"Failed: {e}")

print("\n--- Test 2: Without multimask_output ---")
try:
    results = model.predict(source=img, points=[[50, 50]], labels=[1], verbose=False)
    print("Success!")
    if results[0].masks is not None:
        print(f"Masks shape: {results[0].masks.data.shape}")
    else:
        print("No masks returned")
except Exception as e:
    print(f"Failed: {e}")
