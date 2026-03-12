from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from paddleocr import PaddleOCR
import base64
import numpy as np
import cv2
import uvicorn
import os
import logging

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="OCR Service")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize OCR engine
# use_textline_orientation=True enables orientation classification (replaces use_angle_cls)
# lang='ch' supports Chinese and English
logger.info("Initializing PaddleOCR...")
try:
    ocr = PaddleOCR(use_textline_orientation=True, lang='ch') 
    logger.info("PaddleOCR initialized successfully.")
except Exception as e:
    logger.error(f"Failed to initialize PaddleOCR: {e}")
    ocr = None

class OCRRequest(BaseModel):
    image_base64: str

@app.get("/health")
def health_check():
    return {"status": "ok", "ocr_initialized": ocr is not None}

@app.post("/ocr/detect")
async def detect_text(request: OCRRequest):
    if not ocr:
        raise HTTPException(status_code=500, detail="OCR engine not initialized")
        
    try:
        # Decode base64
        if "," in request.image_base64:
            img_str = request.image_base64.split(",")[1]
        else:
            img_str = request.image_base64
            
        img_bytes = base64.b64decode(img_str)
        
        # Convert to numpy array
        nparr = np.frombuffer(img_bytes, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        
        if img is None:
            raise HTTPException(status_code=400, detail="Invalid image data")

        # Run OCR
        logger.info("Running OCR on image...")
        result = ocr.ocr(img, use_textline_orientation=True)
        logger.info("OCR completed.")
        
        # Parse results
        parsed_results = []
        if result and len(result) > 0:
            ocr_res = result[0]
            
            if ocr_res is None:
                logger.info("OCR result is None (no text detected).")
                return {"texts": []}

            # Case 1: Old format (list of line results)
            if isinstance(ocr_res, list):
                for idx, line in enumerate(ocr_res):
                    if not line or len(line) < 2:
                        continue
                    coords = line[0]
                    text_info = line[1]
                    if not text_info or len(text_info) < 2:
                        continue
                    text = text_info[0]
                    confidence = text_info[1]
                    
                    # Calculate bounding box [x, y, w, h]
                    xs = [p[0] for p in coords]
                    ys = [p[1] for p in coords]
                    x_min = min(xs)
                    y_min = min(ys)
                    width = max(xs) - x_min
                    height = max(ys) - y_min
                    
                    parsed_results.append({
                        "id": idx + 1,
                        "text": text,
                        "confidence": float(confidence),
                        "bbox": [int(x_min), int(y_min), int(width), int(height)],
                    })
            
            # Case 2: New format (OCRResult object or dict)
            else:
                # Try to access as dict (paddlex OCRResult)
                try:
                    # Log type for debugging
                    logger.info(f"Processing OCR result type: {type(ocr_res)}")
                    
                    texts = ocr_res['rec_texts']
                    scores = ocr_res['rec_scores']
                    boxes = ocr_res['dt_polys']
                    
                    if not isinstance(texts, list):
                        logger.warning(f"rec_texts is not a list: {type(texts)}")
                        texts = [] if texts is None else [str(texts)]
                        
                    for i in range(len(texts)):
                         text = texts[i]
                         score = scores[i] if scores and i < len(scores) else 0.0
                         box = boxes[i] if boxes and i < len(boxes) else []
                         
                         if box is None or len(box) == 0:
                             continue

                         if hasattr(box, 'tolist'):
                             coords = box.tolist()
                         else:
                             coords = box
                         
                         # Calculate bounding box [x, y, w, h]
                         xs = [p[0] for p in coords]
                         ys = [p[1] for p in coords]
                         x_min = min(xs)
                         y_min = min(ys)
                         width = max(xs) - x_min
                         height = max(ys) - y_min
                         
                         parsed_results.append({
                            "id": i + 1,
                            "text": text,
                            "confidence": float(score),
                            "bbox": [int(x_min), int(y_min), int(width), int(height)]
                         })
                except Exception as e:
                    logger.error(f"Failed to parse new OCR format: {e}", exc_info=True)
                    # If parsing fails, we return empty list or partial results
                    pass
                
        return {"texts": parsed_results}

    except Exception as e:
        logger.error(f"OCR processing error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

if __name__ == "__main__":
    port = int(os.environ.get("OCR_PORT", 8002))
    uvicorn.run(app, host="0.0.0.0", port=port)
