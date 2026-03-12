import time
import base64
import os
import uuid
import cv2
import numpy as np
import torch
import uvicorn
import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from typing import List
from PIL import Image
from dotenv import load_dotenv

# --- 新增依赖 ---
from ultralytics import SAM, FastSAM
from ultralytics.models.sam.predict import Predictor
from ultralytics.utils import ops
from transformers import AutoModel, AutoTokenizer, AutoProcessor, AutoModelForCausalLM, AutoModelForVision2Seq, Qwen2VLForConditionalGeneration
from qwen_vl_utils import process_vision_info

# 加载环境变量
load_dotenv()

# ================= 配置区域 =================
# 模型路径/ID
# Microsoft Florence-2 (Large: 0.77B, Base: 0.23B)
# FLORENCE_MODEL_ID = "microsoft/Florence-2-large"
# SmolVLM (256M/500M/2B params) - 256M version for extreme speed and efficiency
# VLM_MODEL_ID = "HuggingFaceTB/SmolVLM-Instruct"
# Qwen2-VL-2B-Instruct (2B params, SOTA, Chinese Support)
VLM_MODEL_ID = os.getenv("VLM_MODEL_ID", "Qwen/Qwen2-VL-2B-Instruct")
# InternVL2-1B (1B params, Supports Chinese)
# VLM_MODEL_ID = "OpenGVLab/InternVL2-1B"
# FastSAM (YOLO-based, faster)
# SAM_MODEL_PATH = "FastSAM-s.pt" 
# FastSAM-x (Extra Large)
SAM_MODEL_PATH = os.getenv("SAM_MODEL_PATH", "FastSAM-x.pt") 

import torchvision.transforms as T
from torchvision.transforms.functional import InterpolationMode

def build_transform(input_size):
    MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)
    transform = T.Compose([
        T.Lambda(lambda img: img.convert('RGB') if img.mode != 'RGB' else img),
        T.Resize((input_size, input_size), interpolation=InterpolationMode.BICUBIC),
        T.ToTensor(),
        T.Normalize(mean=MEAN, std=STD)
    ])
    return transform


def get_device():
    """自动选择最佳计算设备，支持环境变量配置"""
    device_type = os.getenv("DEVICE_TYPE", "auto").lower()
    
    if device_type == "cuda":
        if torch.cuda.is_available():
            return "cuda"
        print("⚠️ Configured for CUDA but not available. Falling back to auto detection.")
    elif device_type == "mps":
        try:
            if torch.backends.mps.is_available():
                return "mps"
        except:
            pass
        print("⚠️ Configured for MPS but not available. Falling back to auto detection.")
    elif device_type == "cpu":
        return "cpu"

    # Auto detection
    if torch.cuda.is_available():
        return "cuda"
    try:
        if torch.backends.mps.is_available():
            return "mps"
    except:
        pass
    return "cpu"

DEVICE = get_device()
# ===========================================

# 全局模型容器
models = {}
# 全局锁 (防止并发推理导致状态污染)
model_lock = asyncio.Lock()

def patch_sam2_model(model):
    """
    Monkey Patch SAM 2 model to be compatible with Ultralytics Predictor (SAM 1 logic).
    统一修复 SAM 2 在 Ultralytics Predictor 中的兼容性问题。
    """
    print("🔧 正在应用 SAM 2 兼容性补丁...")
    
    # 1. Attribute Alias: sam_prompt_encoder -> prompt_encoder
    if hasattr(model, 'sam_prompt_encoder') and not hasattr(model, 'prompt_encoder'):
        model.prompt_encoder = model.sam_prompt_encoder
        print("  - Aliased sam_prompt_encoder to prompt_encoder")

    # 2. Attribute Alias: sam_mask_decoder -> mask_decoder
    if hasattr(model, 'sam_mask_decoder') and not hasattr(model, 'mask_decoder'):
        model.mask_decoder = model.sam_mask_decoder
        print("  - Aliased sam_mask_decoder to mask_decoder")

    # 3. Method Wrap: SAM2MaskDecoder.forward
    # 检查 mask_decoder 是否是 SAM2MaskDecoder (通过类名判断)
    if hasattr(model, 'mask_decoder') and 'SAM2MaskDecoder' in str(type(model.mask_decoder)):
        original_forward = model.mask_decoder.forward
        
        # 避免重复 Patch
        if getattr(original_forward, '__name__', '') == 'forward_wrapper':
            print("  - SAM2MaskDecoder.forward already patched")
            return

        def forward_wrapper(*args, **kwargs):
            # Handle SAM 2 dictionary output from ImageEncoder (Ultralytics passes the whole dict as image_embeddings)
            if 'image_embeddings' in kwargs and isinstance(kwargs['image_embeddings'], dict):
                feat_dict = kwargs['image_embeddings']
                kwargs['image_embeddings'] = feat_dict['vision_features']
                if 'high_res_features' not in kwargs:
                    # SAM 2 MaskDecoder expects exactly 2 high-res features (typically stride 4 and 8)
                    backbone_fpn = feat_dict.get('backbone_fpn')
                    if backbone_fpn and len(backbone_fpn) >= 2:
                        feats = [backbone_fpn[0], backbone_fpn[1]]
                        
                        # Apply projections (channel alignment)
                        # SAM 2 ImageEncoder returns 256 channels for all FPN features.
                        # SAM 2 MaskDecoder expects 32 channels for feat_s0 and 64 channels for feat_s1.
                        # We use the internal projection layers (conv_s0, conv_s1) to align them.
                        if hasattr(model.mask_decoder, 'conv_s0') and hasattr(model.mask_decoder, 'conv_s1'):
                            # feat_s0 (P2, 1/4 scale) -> conv_s0 (256->32)
                            if feats[0].shape[1] == 256:
                                feats[0] = model.mask_decoder.conv_s0(feats[0])
                            # feat_s1 (P3, 1/8 scale) -> conv_s1 (256->64)
                            if feats[1].shape[1] == 256:
                                feats[1] = model.mask_decoder.conv_s1(feats[1])
                        
                        kwargs['high_res_features'] = feats
                    else:
                        kwargs['high_res_features'] = None
            
            # Handle positional args (less likely but good for safety)
            elif len(args) > 0 and isinstance(args[0], dict):
                feat_dict = args[0]
                new_args = list(args)
                new_args[0] = feat_dict['vision_features']
                args = tuple(new_args)
                if 'high_res_features' not in kwargs:
                    backbone_fpn = feat_dict.get('backbone_fpn')
                    if backbone_fpn and len(backbone_fpn) >= 2:
                        feats = [backbone_fpn[0], backbone_fpn[1]]
                        
                        # Apply projections (channel alignment)
                        if hasattr(model.mask_decoder, 'conv_s0') and hasattr(model.mask_decoder, 'conv_s1'):
                            if feats[0].shape[1] == 256:
                                feats[0] = model.mask_decoder.conv_s0(feats[0])
                            if feats[1].shape[1] == 256:
                                feats[1] = model.mask_decoder.conv_s1(feats[1])
                        
                        kwargs['high_res_features'] = feats
                    else:
                        kwargs['high_res_features'] = None

            if 'repeat_image' not in kwargs:
                kwargs['repeat_image'] = False # SAM 2 需要显式指定
            if 'high_res_features' not in kwargs:
                    kwargs['high_res_features'] = None
            
            ret = original_forward(*args, **kwargs)
            
            # Fix: Adapt return values based on the Caller (Predictor vs SAM2Predictor)
            # Ultralytics Predictor (SAM 1) expects 2 values.
            # Ultralytics SAM2Predictor expects 4 values.
            # SAM 2 MaskDecoder returns 4 values.
            
            try:
                import inspect
                # Iterate up the stack to find the Predictor instance
                frame = inspect.currentframe()
                found_sam2_predictor = False
                found_predictor = False
                
                # We check a few frames up. 
                # 0: patched_forward
                # 1: nn.Module._call_impl (or similar wrapper)
                # ...
                # N: Predictor._inference_features or SAM2VideoPredictor.inference
                
                curr = frame
                # Iterate up the stack to find the Predictor instance
                for _ in range(10): # Check up to 10 frames
                    if curr is None:
                        break
                    
                    local_self = curr.f_locals.get('self')
                    if local_self:
                        cls_name = local_self.__class__.__name__
                        
                        # Only care if it is a Predictor
                        if 'Predictor' in cls_name:
                            if 'SAM2' in cls_name:
                                found_sam2_predictor = True
                            else:
                                found_predictor = True
                            break
                            
                    curr = curr.f_back
                
                if found_sam2_predictor:
                     # SAM2Predictor expects 4 values
                     return ret
                     
                if found_predictor and not found_sam2_predictor:
                     # It is the base Predictor class (SAM 1 logic)
                     # We must return 2 values.
                     if isinstance(ret, tuple) and len(ret) >= 2:
                         return ret[0], ret[1]
                
                # Otherwise (unknown), return original
                return ret

            except Exception as e:
                print(f"⚠️ Smart patch failed: {e}")
            
            # Fallback: Default to 2 values if unsure (fixes the reported crash)
            if isinstance(ret, tuple) and len(ret) >= 2:
                 pass
            
            return ret
        
        model.mask_decoder.forward = forward_wrapper
        print("  - Wrapped SAM2MaskDecoder.forward (injected repeat_image/high_res_features)")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """服务启动时的生命周期管理"""
    print(f"🚀 正在启动服务 (Device: {DEVICE})...")

    # 1. 加载 SAM / MobileSAM / FastSAM
    print(f"📦 正在加载 Segmentation Model ({SAM_MODEL_PATH})...")
    try:
        if "FastSAM" in SAM_MODEL_PATH:
            # FastSAM 加载
            sam = FastSAM(SAM_MODEL_PATH)
            # FastSAM 不需要 patch_sam2_model
            # 预热
            # sam(np.zeros((1024, 1024, 3), dtype=np.uint8), device=DEVICE, verbose=False)
        else:
            # Ultralytics SAM 加载
            sam = SAM(SAM_MODEL_PATH)
            sam.to(DEVICE)
            # 仅对 SAM 2 应用补丁
            patch_sam2_model(sam.model)
        
        models['sam'] = sam
        
        # 打印参数量 (FastSAM model is wrapped differently, but usually has .model)
        if hasattr(sam, 'model'):
            params = sum(p.numel() for p in sam.model.parameters())
            print(f"✅ Segmentation 模型加载成功: {params} parameters")
        else:
            print(f"✅ Segmentation 模型加载成功")

    except Exception as e:
        print(f"❌ Segmentation Model 加载失败: {e}")
        # 尝试回退
        if "sam2.1" in SAM_MODEL_PATH:
            print("🔄 尝试回退到 sam2_l.pt ...")
            try:
                sam = SAM("sam2_l.pt")
                patch_sam2_model(sam.model)
                models['sam'] = sam
                print("✅ SAM 2 (Fallback) 加载成功")
            except Exception as ex:
                print(f"❌ SAM 2 (Fallback) 也失败: {ex}")

    # 2. 加载 VLM (Qwen2-VL-2B)
    print(f"📦 正在加载 VLM ({VLM_MODEL_ID})...")
    try:
        # Qwen2-VL Loading Logic
        # We use AutoProcessor for Qwen2-VL but the model class is Qwen2VLForConditionalGeneration
        # Note: Qwen2-VL usually requires min_pixels / max_pixels in processor, but defaults are fine.
        vlm_processor = AutoProcessor.from_pretrained(VLM_MODEL_ID)
        vlm_model = Qwen2VLForConditionalGeneration.from_pretrained(
            VLM_MODEL_ID,
            torch_dtype=torch.float16 if DEVICE != "cpu" else torch.float32,
            low_cpu_mem_usage=True,
            trust_remote_code=True,
        ).eval()

        if DEVICE == "cuda":
            vlm_model = vlm_model.cuda()
        elif DEVICE == "mps":
            vlm_model = vlm_model.to("mps")
        
        models['vlm_model'] = vlm_model
        models['vlm_processor'] = vlm_processor
        print(f"✅ VLM ({VLM_MODEL_ID}) 加载成功")
    except Exception as e:
        print(f"❌ VLM 加载失败: {e}")

    yield
    models.clear()
    if DEVICE == "cuda":
        torch.cuda.empty_cache()
    elif DEVICE == "mps":
        torch.mps.empty_cache()
    print("🛑 服务已停止")


app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- 数据结构 ---
class ClickRequest(BaseModel):
    id: str = "unknown"
    image_base64: str
    point: List[float]
    lang: str = "zh"

class Suggestion(BaseModel):
    label: str
    kind: str
    bbox: dict

class ClickResponse(BaseModel):
    suggestions: List[Suggestion]


import hashlib

# --- 辅助函数 ---
def base64_to_cv2(b64str):
    if "," in b64str:
        b64str = b64str.split(",")[1]
    
    # Debug: Log hash of base64 string
    # b64_hash = hashlib.md5(b64str.encode()).hexdigest()
    # print(f"🔍 [Debug] Base64 Hash: {b64_hash}, Length: {len(b64str)}")
    
    try:
        data = base64.b64decode(b64str)
        data = np.frombuffer(data, np.uint8)
        img = cv2.imdecode(data, cv2.IMREAD_COLOR)
        
        if img is not None:
            # print(f"🔍 [Debug] Decoded Image Shape: {img.shape}")
            # Debug: Save image to check content
            # debug_path = f"debug_latest_image.jpg"
            # cv2.imwrite(debug_path, img)
            # print(f"🔍 [Debug] Saved decoded image to {debug_path}")
            pass
            
        return img
    except Exception as e:
        print(f"❌ [Debug] Image decode error: {e}")
        return None


def normalize_bbox(x, y, w, h, img_w, img_h):
    return {
        "x": round(x / img_w, 4),
        "y": round(y / img_h, 4),
        "width": round(w / img_w, 4),
        "height": round(h / img_h, 4)
    }


# --- 核心接口 ---
@app.post("/v1/vision/click_suggest", response_model=ClickResponse)
async def click_suggest(req: ClickRequest):
    start_time = time.time()

    # 1. 解码
    image = await run_in_threadpool(base64_to_cv2, req.image_base64)
    if image is None:
        raise HTTPException(status_code=400, detail="无效的图片 Base64")

    h_orig, w_orig = image.shape[:2]

    # 2. 智能缩放
    MAX_SIZE = 1536
    if max(h_orig, w_orig) > MAX_SIZE:
        scale = MAX_SIZE / max(h_orig, w_orig)
        image = await run_in_threadpool(cv2.resize, image, None, fx=scale, fy=scale)
        print(f"ℹ️ 图片已缩放: {w_orig}x{h_orig} -> {image.shape[1]}x{image.shape[0]}")

    h_curr, w_curr = image.shape[:2]

    # 坐标转换
    px = int(req.point[0] * w_curr)
    py = int(req.point[1] * h_curr)
    # print(f"📍 Click Point: Normalized={req.point}, Abs=({px}, {py}), ImgSize=({w_curr}, {h_curr})")

    # --- Prepare Save Directory (Global Scope for this request) ---
    try:
        request_uuid = str(uuid.uuid4())
        # Clean id to be safe for filenames
        safe_id = "".join([c for c in req.id if c.isalnum() or c in ('-', '_')]) or "unknown"
        save_dir = os.path.join("mask_result", f"{safe_id}_{request_uuid}")
        os.makedirs(save_dir, exist_ok=True)
    except Exception as e:
        print(f"❌ Failed to create save directory: {e}")
        save_dir = None

    suggestions = []

    # 3. SAM 2 预测 (获取 Object Level)
    async with model_lock:
        if 'sam' in models:
            sam = models['sam']
            
            def run_sam_inference(image_np, px, py, original_size):
                """
                使用 Ultralytics 底层 Predictor 进行推理 (支持 SAM 和 FastSAM)
                """
                # FastSAM Logic
                if isinstance(sam, FastSAM):
                     # 1. Run inference on the whole image
                     # retina_masks=True ensures masks are high quality
                     results = sam(image_np, device=DEVICE, retina_masks=True, imgsz=1024, conf=0.4, iou=0.9, verbose=False)
                 
                     if not results or results[0].masks is None:
                         return np.array([]), np.array([])
                 
                     result = results[0]
                     # Masks are (N, H, W) - usually smaller than original
                     if result.masks is None or result.masks.data is None:
                         return np.array([]), np.array([])
                     
                     masks = result.masks.data
                 
                     if len(masks.shape) == 3:
                         masks = masks[None] # (1, N, H, W)
                 
                     masks = ops.scale_masks(masks, original_size, padding=True)[0] # Back to (N, H, W)
                 
                     # Filter by point
                     # px, py are integers in original_size
                     h, w = original_size
                     px_clamped = min(max(int(px), 0), w-1)
                     py_clamped = min(max(int(py), 0), h-1)
                 
                     # Select masks that contain the point
                     point_indices = masks[:, py_clamped, px_clamped] > 0
                 
                     target_masks = masks[point_indices]
                 
                     if result.boxes is not None and result.boxes.conf is not None:
                         target_scores = result.boxes.conf[point_indices]
                     else:
                         target_scores = torch.ones(len(target_masks)).to(masks.device)
                     
                     return target_masks, target_scores

                # SAM / SAM 2 Logic - Manual Predictor Implementation (Required for Multimask)
                # 由于 Ultralytics 高层 API (sam.predict) 不支持传递 multimask_output=True 参数，
                # 而我们需要多层级 Mask 来解决“Mask太小/只选中点”的问题，
                # 因此必须回退到使用底层 Predictor，但我们会严格复用官方的坐标变换逻辑。

                # 1. 实例化 Predictor
                overrides = dict(task="segment", mode="predict", imgsz=1024, model=SAM_MODEL_PATH)
                predictor = Predictor(overrides=overrides)
                predictor.setup_model(model=sam.model)
            
                # 2. 设置图像
                predictor.setup_source(image_np)
                for batch in predictor.dataset:
                    predictor.batch = batch
                    break
                im = predictor.preprocess(predictor.batch[1])
                predictor.im = im
                predictor.features = predictor.get_im_features(im)

                # 3. 坐标转换 (Corrected for Ultralytics SAM Preprocessing)
                # Ultralytics SAM Predictor uses LetterBox(center=False), meaning top-left alignment.
                # So we should NOT add padding offsets (dw, dh) to the coordinates.
                target_size = 1024
                r = min(target_size / h_curr, target_size / w_curr)
                new_unpad = (int(round(w_curr * r)), int(round(h_curr * r)))
                
                # Direct scaling without padding offset
                px_trans = px * r
                py_trans = py * r
                
                print(f"📍 Point Transform: Orig({px}, {py}) -> Trans({px_trans:.1f}, {py_trans:.1f}) | Scale: {r:.4f}")

                # 4. 推理 (启用 multimask_output)
                pred_masks, pred_scores = predictor.inference(
                    predictor.im,
                    points=[[px_trans, py_trans]],
                    labels=[1],
                    multimask_output=True
                )
                
                # 5. 后处理 (Upscale masks to original size)
                # pred_masks: (N, 256, 256) which corresponds to 1024x1024 input.
                # The valid image area in 1024x1024 is (0,0) -> (new_unpad[0], new_unpad[1]).
                # So in 256x256, the valid area is scaled by 256/1024 = 0.25.
                
                # Ensure 4D for interpolate: (N, C, H, W)
                if len(pred_masks.shape) == 3:
                    pred_masks = pred_masks.unsqueeze(1)
                
                # Calculate valid area in 256x256 mask space
                # SAM outputs 256x256 masks regardless of input size (if not using retina_masks post-processing)
                mask_h, mask_w = pred_masks.shape[-2:] # Should be 256, 256
                scale_factor = mask_h / target_size # 256 / 1024 = 0.25
                
                valid_h_mask = int(new_unpad[1] * scale_factor)
                valid_w_mask = int(new_unpad[0] * scale_factor)
                
                # Crop the valid region (top-left aligned)
                pred_masks_cropped = pred_masks[..., :valid_h_mask, :valid_w_mask]
                
                # Resize to original image size
                # ops.scale_masks is not used because it assumes center padding
                pred_masks = torch.nn.functional.interpolate(
                    pred_masks_cropped, 
                    size=(h_curr, w_curr), 
                    mode="bilinear", 
                    align_corners=False
                )
                
                # Remove channel dim -> (N, H, W)
                pred_masks = pred_masks.squeeze(1)
                
                return pred_masks, pred_scores

            try:
                # 在线程池中运行
                pred_masks, pred_scores = await run_in_threadpool(run_sam_inference, image, px, py, (h_curr, w_curr))
            
                # 将 Tensor 转 numpy
                if isinstance(pred_masks, torch.Tensor):
                    masks_np = (pred_masks > 0.0).detach().cpu().numpy().astype(bool)
                    scores_np = pred_scores.detach().cpu().numpy()
                else:
                    masks_np = pred_masks.astype(bool)
                    scores_np = pred_scores
            
                # 策略：按面积排序
                # Smallest Area -> Part (部件/纹理)
                # Largest Area -> Object (主体)
            
                # 1. 计算面积并排序 (index, area)
                mask_areas = []
                for i, mask in enumerate(masks_np):
                    area = np.sum(mask)
                    mask_areas.append((i, area))
            
                # 按面积从小到大排序
                mask_areas.sort(key=lambda x: x[1])

                # print(f"🎭 SAM returned {len(masks_np)} masks. Sorted areas: {mask_areas}")

                # --- Save Masks Logic (User Request) ---
                if save_dir:
                    try:
                        # Save Original Image with Point for Debugging
                        debug_img = image.copy()
                        # Draw a red circle at the click point
                        cv2.circle(debug_img, (px, py), 5, (0, 0, 255), -1) # Red filled circle
                        cv2.circle(debug_img, (px, py), 10, (0, 0, 255), 2) # Red outline
                        cv2.imwrite(os.path.join(save_dir, "original_with_point.jpg"), debug_img)
                        # Also save raw original
                        cv2.imwrite(os.path.join(save_dir, "original.jpg"), image)

                        # Save debug info
                        with open(os.path.join(save_dir, "debug_info.txt"), "w") as f:
                            f.write(f"Request ID: {req.id}\n")
                            f.write(f"Point: {req.point} -> ({px}, {py})\n")
                            f.write(f"Image Size: {w_curr}x{h_curr}\n")
                            f.write(f"Masks Found: {len(masks_np)}\n")
                            f.write(f"Mask Shapes: {masks_np.shape}\n")
                            for i, (idx, area) in enumerate(mask_areas):
                                f.write(f"Mask {idx}: Area={area}, Score={scores_np[idx]:.4f}\n")

                        for i, mask in enumerate(masks_np):
                            area = np.sum(mask)
                            score = scores_np[i]
                            mask_uint8 = (mask * 255).astype(np.uint8)
                            # Save with detailed filename: mask_{idx}_score_{score}_area_{area}.png
                            filename = f"mask_{i}_score_{score:.2f}_area_{int(area)}.png"
                            cv2.imwrite(os.path.join(save_dir, filename), mask_uint8)
                            
                    except Exception as e:
                        print(f"❌ Failed to save masks: {e}")

                # ---------------------------------------

                # 辅助函数：计算 IoU
                def compute_iou(mask1, mask2):
                    intersection = np.logical_and(mask1, mask2).sum()
                    union = np.logical_or(mask1, mask2).sum()
                    return intersection / union if union > 0 else 0

                # 辅助函数：计算包含率 (mask1 inside mask2)
                def compute_containment(mask_inner, mask_outer):
                    intersection = np.logical_and(mask_inner, mask_outer).sum()
                    area_inner = mask_inner.sum()
                    return intersection / area_inner if area_inner > 0 else 0

                # --- 优化后的 Mask 选择逻辑 (Parent Rescue + Smart Context) ---
                
                # 1. 确定高置信度候选 (Strong Candidates)
                SCORE_THRESHOLD_HIGH = 0.45
                high_conf_indices = [i for i, s in enumerate(scores_np) if s > SCORE_THRESHOLD_HIGH]
                
                object_idx = None
                forced_parts = [] # 明确被降级为 Part 的高分 Mask

                # 全图面积
                total_area = h_curr * w_curr

                if high_conf_indices:
                    # 策略 A: 优先从高分 Mask 中选最大的作为锚点
                    # mask_areas is list of (idx, area), sorted by area
                    high_conf_areas = [x for x in mask_areas if x[0] in high_conf_indices]
                    # 锚点 (Primary Candidate)
                    anchor_idx = high_conf_areas[-1][0]
                    anchor_mask = masks_np[anchor_idx]
                    anchor_area = np.sum(anchor_mask)
                    
                    # 策略 B: 父级召回 (Parent Rescue)
                    # 检查是否有低分 Mask 是锚点的“父亲” (包含锚点且显著更大)
                    # 目的：解决 "画板(0.03)包含颜料(0.58)" 场景下画板被丢弃的问题
                    
                    best_parent_idx = None
                    min_parent_area = float('inf')

                    for i, mask in enumerate(masks_np):
                        if i == anchor_idx: continue
                        
                        area = np.sum(mask)
                        
                        # 条件 1: 必须显著大于锚点 (例如 > 3倍)
                        if area < 3 * anchor_area:
                            continue
                            
                        # 条件 2: 不能是全图背景 (例如 < 95%)
                        if area > 0.95 * total_area:
                            continue

                        # 条件 3: 包含锚点
                        # 注意：compute_containment(inner, outer)
                        if compute_containment(anchor_mask, mask) > 0.85:
                            # 找到一个父亲。我们希望找“最小的有效父亲” (最贴合的整体)，而不是无限大的背景
                            if area < min_parent_area:
                                min_parent_area = area
                                best_parent_idx = i
                    
                    if best_parent_idx is not None:
                        # 触发召回！
                        # 低分父亲晋升为 Object
                        object_idx = best_parent_idx
                        # 高分锚点降级为 Part
                        forced_parts.append(anchor_idx)
                        print(f"🚀 Parent Rescue Triggered! Object: {object_idx} (Low Score), Part: {anchor_idx} (High Score)")
                    else:
                        # 正常情况：锚点就是 Object
                        object_idx = anchor_idx

                else:
                    # 兜底：没有高分 Mask，直接取所有 Mask 中最大的 (避免空返回)
                    if mask_areas:
                        object_idx = mask_areas[-1][0]
                
                valid_indices = []
                indices_to_use = [] # (idx, kind)

                if object_idx is not None:
                    # Object 必定入选
                    valid_indices.append(object_idx)
                    indices_to_use.append((object_idx, "object"))
                    object_mask = masks_np[object_idx]
                    object_area = np.sum(object_mask)

                    # 3. 寻找 Part (Smart Threshold)
                    # 遍历所有其他 Mask
                    
                    candidate_parts = []
                    
                    # 先加入被强制降级的 Part
                    for fp_idx in forced_parts:
                         candidate_parts.append(fp_idx)

                    for i, mask in enumerate(masks_np):
                        if i == object_idx: continue
                        if i in forced_parts: continue # 已经加过了
                            
                        score = scores_np[i]
                        area = np.sum(mask)
                        
                        # Smart Threshold: 如果在 Object 内部，允许更低的分数 (0.1)
                        if score < 0.1: continue

                        # 规则 A: 包含性检查
                        if compute_containment(mask, object_mask) < 0.8: continue
                            
                        # 规则 B: 面积比例 (Part 不能太大)
                        if area / object_area > 0.8: continue
                            
                        # 规则 C: IoU 去重
                        if compute_iou(mask, object_mask) > 0.85: continue
                            
                        candidate_parts.append(i)

                    # 如果有多个 Part 候选，按面积从小到大排序 (优先细节)
                    # 使用 set 去重 (虽然逻辑上应该没有重复)
                    candidate_parts = list(set(candidate_parts))
                    candidate_parts_sorted = sorted(candidate_parts, key=lambda idx: np.sum(masks_np[idx]))
                    
                    # 保留前 2 个 (最细粒度)
                    for p_idx in candidate_parts_sorted[:2]:
                        valid_indices.append(p_idx)
                        indices_to_use.append((p_idx, "part"))
                
                # 确保 Object 优先处理 (为了生成 Context)
                # 处理顺序: Object -> Part
                indices_to_use.sort(key=lambda x: 0 if x[1] == "object" else 1)
                
                object_context_label = None

                # 定义内部函数 (移出循环以复用)
                def generate_caption_specific(crop_img, hint, obj_ctx=None):
                    if 'vlm_model' not in models: return "未知"
                    try:
                        model = models['vlm_model']
                        processor = models['vlm_processor']
                        
                        # Qwen2-VL Inference Logic
                        # Convert CV2 (BGR) to PIL (RGB)
                        img_pil = Image.fromarray(cv2.cvtColor(crop_img, cv2.COLOR_BGR2RGB))
                        
                        # Qwen2-VL works best with standard chat messages
                        # Prompt 升级 (Chain-of-Thought / Context-Aware)
                        if hint == "part":
                            if obj_ctx:
                                # 有上下文：基于 Object 推断 Part
                                question = f"已知包含该区域的整体物体是**{obj_ctx}**。图中被**红色轮廓线圈出的区域**是这个物体的一个细节。请识别这个**红色轮廓线内的细节**具体是什么。请直接回答一个具体的名词。"
                            else:
                                # 无上下文：通用提问
                                question = "图中被**红色轮廓线圈出的区域**是一个细节。请识别这个**红色轮廓线内的细节**具体是什么。请直接回答一个具体的名词，绝对不要回答“男人”、“女人”或“人”。"
                        else:
                            # Object 提问
                            question = "图中被**红色轮廓线圈出的区域**是主体。请仔细观察这个**红色轮廓线区域**的形状、纹理和颜色。它具体是什么**物品**或**身体部位**。请直接回答该物品或部位的名称。**绝对不要**回答“男人”、“女人”或“人”，除非红色轮廓线区域确实是完整的人体轮廓。请只回答一个名词。"

                        messages = [
                            {
                                "role": "user",
                                "content": [
                                    {"type": "image", "image": img_pil},
                                    {"type": "text", "text": question},
                                ]
                            }
                        ]
                        
                        # Preparation for inference
                        text = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
                        image_inputs, video_inputs = process_vision_info(messages)
                        inputs = processor(
                            text=[text],
                            images=image_inputs,
                            videos=video_inputs,
                            padding=True,
                            return_tensors="pt",
                        )
                        inputs = inputs.to(model.device)

                        # Inference: Generation of the output
                        generated_ids = model.generate(**inputs, max_new_tokens=128)
                        generated_ids_trimmed = [
                            out_ids[len(in_ids) :] for in_ids, out_ids in zip(inputs.input_ids, generated_ids)
                        ]
                        response = processor.batch_decode(
                            generated_ids_trimmed, skip_special_tokens=True, clean_up_tokenization_spaces=False
                        )[0]
                        
                        # Post-process response
                        response = response.strip()

                        # --- Debug Log VLM ---
                        if save_dir:
                            try:
                                with open(os.path.join(save_dir, "vlm_debug.txt"), "a") as f:
                                    f.write(f"--- [{hint}] (Qwen2-VL) ---\n")
                                    f.write(f"Prompt: {question}\n")
                                    f.write(f"Raw Response: {response}\n\n")
                            except Exception as e:
                                print(f"❌ Failed to log VLM debug info: {e}")
                        # ---------------------
                        
                        return response
                        
                    except Exception as e:
                        print(f"Caption Error: {e}")
                        import traceback
                        traceback.print_exc()
                        return "识别失败"

                for idx, kind in indices_to_use:
                    mask = masks_np[idx]
                    score = scores_np[idx]
                
                    # 计算 BBox
                    y_indices, x_indices = np.where(mask)
                    if len(y_indices) > 0:
                        x_min, x_max = x_indices.min(), x_indices.max()
                        y_min, y_max = y_indices.min(), y_indices.max()
                        w_obj = x_max - x_min
                        h_obj = y_max - y_min

                        # --- 方案二：Smart Context (自适应扩图) ---
                        # 不再紧贴 Mask 裁剪，而是外扩 4 倍，甚至全图，以获取上下文
                        
                        EXPANSION_RATIO = 4.0 # 扩大视野倍数
                        
                        # 计算扩图后的中心和尺寸
                        cx, cy = (x_min + x_max) / 2, (y_min + y_max) / 2
                        w_ctx = w_obj * EXPANSION_RATIO
                        h_ctx = h_obj * EXPANSION_RATIO
                        
                        # 确保最小视野 (避免物体太小导致扩图后依然太小)
                        MIN_CTX_SIZE = 512
                        w_ctx = max(w_ctx, MIN_CTX_SIZE)
                        h_ctx = max(h_ctx, MIN_CTX_SIZE)
                        
                        # 计算 Crop 坐标 (Clamp to Image)
                        crop_x_min = max(0, int(cx - w_ctx / 2))
                        crop_y_min = max(0, int(cy - h_ctx / 2))
                        crop_x_max = min(w_curr, int(cx + w_ctx / 2))
                        crop_y_max = min(h_curr, int(cy + h_ctx / 2))
                        
                        # 执行裁剪
                        crop_img = image[crop_y_min:crop_y_max, crop_x_min:crop_x_max]
                        
                        # 对应的 Mask 也需要裁剪 (用于变暗处理)
                        crop_mask = mask[crop_y_min:crop_y_max, crop_x_min:crop_x_max]
                        
                        # --- 视觉聚焦 (Visual Focus) ---
                        # 改为：仅轮廓描边 (Contour Only)，不填充遮罩，避免颜色干扰
                        
                        if crop_img.size > 0:
                            # 复制一份用于绘制
                            focused_crop_img = crop_img.copy()
                            
                            # crop_mask 是 bool 或 0/1, 需要转为 uint8 才能用于 OpenCV
                            # crop_mask shape: (h, w)
                            mask_uint8 = (crop_mask * 255).astype(np.uint8)
                            
                            # 2. 轮廓描边 (Contour Drawing)
                            # 查找轮廓
                            contours, _ = cv2.findContours(mask_uint8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                            
                            # 绘制轮廓 (亮红色/偏白，线宽 2)
                            # BGR: (100, 100, 255) -> 亮红
                            cv2.drawContours(focused_crop_img, contours, -1, (100, 100, 255), 2)

                            # --- Save Visual Focus Image ---
                            if save_dir:
                                try:
                                    focus_save_path = os.path.join(save_dir, f"visual_focus_{idx}_{kind}.jpg")
                                    cv2.imwrite(focus_save_path, focused_crop_img)
                                except Exception as e:
                                    print(f"❌ Failed to save visual focus image: {e}")
                            # -------------------------------
                        
                            # 4. VLM 识别 (使用 focused_crop_img)
                            label_text = await run_in_threadpool(generate_caption_specific, focused_crop_img, kind, object_context_label)
                            
                            # 如果是 Object，保存结果供 Part 使用
                            if kind == "object":
                                object_context_label = label_text
                        
                            suggestions.append(Suggestion(
                                label=label_text,
                                kind=kind,
                                bbox=normalize_bbox(x_min, y_min, x_max - x_min, y_max - y_min, w_curr, h_curr)
                            ))
            except Exception as e:
                print(f"SAM Inference Error: {e}")
                import traceback
                traceback.print_exc()

    # 5. 兜底
    if not suggestions:
        suggestions.append(Suggestion(
            label="未知区域",
            kind="point",
            bbox=normalize_bbox(px - 20, py - 20, 40, 40, w_curr, h_curr)
        ))

    # 6. 最终排序：Part 优先 (更具体的建议排在前面)
    # 用户体验优化：如果同时返回了 Object 和 Part，用户通常更关注点击处的细节
    suggestions.sort(key=lambda x: 0 if x.kind == "part" else 1)

    print(f"⏱️ 耗时: {time.time() - start_time:.3f}s")
    return ClickResponse(suggestions=suggestions)


if __name__ == "__main__":
    port = int(os.getenv("PORT", 9527))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
