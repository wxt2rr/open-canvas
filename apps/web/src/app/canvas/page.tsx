'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { applyOperation } from '@/lib/canvas-adapter'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Card, CardContent } from '@/components/ui/card'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { ChatInput } from '@/components/ChatInput'
import { useAuthStore } from '@/stores/useAuthStore'
import { api, API_BASE_URL, AGENT_URL } from '@/lib/api'
import { 
  Image as ImageIcon, Type, Circle, Square, Upload, 
  Paperclip, AtSign, Lightbulb, Zap, Languages, Box, 
  Bot, User, PanelRightClose, PanelRightOpen,
  Plus, Minus, MousePointer2, Hand,
  Trash2, Eraser, Maximize, Download, Sliders, Wand2, Edit, Layers,
  MoreHorizontal, MessageSquarePlus, Loader2, CheckCircle2,
  History, FileText, Share2, Search, X, PlusCircle, Clock, Brush, ChevronDown, ChevronRight
} from 'lucide-react'
import { cn } from '@/lib/utils'

// --- I18n ---
const locales = {
  en: {
    select: "Select",
    pan: "Pan",
    brush: "Brush",
    rectangle: "Rectangle",
    ellipse: "Ellipse",
    text: "Text",
    upload: "Upload",
    upscale: "Upscale",
    removeBg: "Remove BG",
    mockup: "Mockup",
    erase: "Erase",
    editElements: "Edit Elements",
    expand: "Expand",
    opacity: "Opacity",
    download: "Download",
    agentTitle: "Lovart Agent",
    agentSubtitle: "Creative Copilot",
    welcome: "How can I help you design today?",
    thinking: "Thinking...",
    generatedResults: "Generated Results",
    addToCanvas: "Add to Canvas",
    describe: "Describe your design...",
    model: "Model",
    modelPreference: "Model Preference",
    agentMode: "Agent Mode",
    imageGen: "Image Gen",
    videoGen: "Video Gen",
    auto: "Auto",
    notConfigured: "Not Configured",
    image: "Image",
    video: "Video",
    "3d": "3D",
    new: "New",
    addToChat: "Add to Chat",
    generating: "Generating",
    using: "Using",
    completed: "Completed",
    history: "History",
    newChat: "New Chat",
    files: "Files",
    search: "Search",
    generatedFiles: "Generated Files",
    noFiles: "No files yet",
    untitled: "Untitled",
    chatHistory: "Chat History",
    showSteps: "Show Details",
    hideSteps: "Hide Details",
    magicGenerate: "Magic Generate",
    generatedSuccessDescription: "I've generated the design based on your request. You can drag it to the canvas to continue editing.",
    queued: "Queued",
    failed: "Failed"
  },
  zh: {
    select: "选择",
    pan: "拖拽",
    brush: "画笔",
    rectangle: "矩形",
    ellipse: "圆形",
    text: "文本",
    upload: "上传",
    upscale: "放大",
    removeBg: "移除背景",
    mockup: "Mockup",
    erase: "擦除",
    editElements: "编辑元素",
    expand: "扩展",
    opacity: "透明度",
    download: "下载",
    agentTitle: "Lovart 助手",
    agentSubtitle: "创意副驾驶",
    welcome: "今天想设计点什么？",
    thinking: "思考中...",
    generatedResults: "生成结果",
    addToCanvas: "添加到画布",
    describe: "描述你的设计...",
    model: "模型",
    modelPreference: "模型偏好",
    auto: "自动",
    notConfigured: "未配置",
    image: "图像",
    video: "视频",
    "3d": "3D",
    new: "New",
    addToChat: "添加到聊天",
    generating: "生成中",
    using: "使用",
    completed: "完成",
    history: "历史对话",
    newChat: "新建聊天",
    files: "文件列表",
    search: "请输入搜索关键词",
    generatedFiles: "已生成文件列表",
    noFiles: "暂无文件",
    untitled: "未命名对话",
    chatHistory: "历史对话",
    showSteps: "查看详情",
    hideSteps: "收起详情",
    magicGenerate: "魔法生图",
    agentMode: "Agent模式",
    imageGen: "图片生成",
    videoGen: "视频生成",
    generatedSuccessDescription: "已根据您的要求生成设计，您可以将其拖拽到画布中继续编辑。",
    queued: "排队中",
    failed: "失败"
  }
}

// Types
type Message = {
  id?: string
  role: 'user' | 'ai'
  content: string
  timestamp: Date
  assets?: any[]
  isStreaming?: boolean
  model?: string
  status?: string
  steps?: string[]
  logs?: any[]
  duration?: string
  agentType?: string
  isExpanded?: boolean
  taskId?: string
  taskStatus?: 'pending' | 'processing' | 'completed' | 'failed'
  quantity?: number
}

type ChatSession = {
    id: string
    title: string
    timestamp: number
    messages: Message[]
}

type Model = {
  id: string
  name: string
  description: string
  type: 'image' | 'video' | '3d' | 'text'
  provider: string
  configured: boolean
}

type IdentificationResult = {
  id: number
  status: 'loading' | 'success' | 'error'
  label?: string
  thumbnail?: string
  suggestions?: any[]
  fullImage?: string
  originalWidth?: number
  originalHeight?: number
}

function debounce(func: Function, wait: number) {
    let timeout: NodeJS.Timeout;
    return function(...args: any[]) {
        clearTimeout(timeout);
        timeout = setTimeout(() => func(...args), wait);
    };
}

export default function CanvasPage() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const projectId = searchParams.get('projectId')
  const { user, isAuthenticated, checkAuth, _hasHydrated } = useAuthStore()

  const ref = useRef<HTMLCanvasElement>(null)
  const targetImageRef = useRef<any>(null)
  const expandFrameRef = useRef<any>(null)
  const [canvas, setCanvas] = useState<any>(null)
  const [activeObject, setActiveObject] = useState<any>(null)
  const [toolbarPos, setToolbarPos] = useState({ top: 0, left: 0 })
  const [editorPos, setEditorPos] = useState({ top: 0, left: 0 })
  const [zoom, setZoom] = useState(1)
  const [isLoaded, setIsLoaded] = useState(false)
  const [isMounted, setIsMounted] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [identificationResults, setIdentificationResults] = useState<IdentificationResult[] | null>(null)

  const [selectedMarkerId, setSelectedMarkerId] = useState<number | null>(null)
  const [flyAnimation, setFlyAnimation] = useState<{ id: number, startX: number, startY: number, thumbnail?: string } | null>(null)
  const [balance, setBalance] = useState<number | null>(null)

  // Fetch balance
  useEffect(() => {
    if (isAuthenticated) {
        api.billing.getBalance()
            .then(res => setBalance(res.balance))
            .catch(console.error);
    }
  }, [isAuthenticated]);

  // Handle marker interactions from ChatInput
  const handleMarkerClick = useCallback((id: number) => {
    if (!canvas) return
    const marker = canvas.getObjects().find((obj: any) => obj.isIdentificationMarker && obj.customId === id)
    if (marker) {
        // Find parent image
        let target = marker;
        if (marker.parentId) {
            const parent = canvas.getObjects().find((obj: any) => (obj.customId === marker.parentId || obj.id === marker.parentId) && obj.type === 'image');
            if (parent) target = parent;
        }
        
        // Center viewport on target
        const center = target.getCenterPoint()
        const zoom = canvas.getZoom()
        const vpt = canvas.viewportTransform
        const width = canvas.getWidth()
        const height = canvas.getHeight()
        
        vpt[4] = -center.x * zoom + width / 2
        vpt[5] = -center.y * zoom + height / 2
        
        // Pulse animation for marker
        const origScaleX = marker.scaleX || 1;
        const origScaleY = marker.scaleY || 1;
        
        marker.animate({ scaleX: origScaleX * 1.5, scaleY: origScaleY * 1.5 }, {
            duration: 200,
            onChange: canvas.renderAll.bind(canvas),
            onComplete: () => {
                marker.animate({ scaleX: origScaleX, scaleY: origScaleY }, {
                    duration: 200,
                    onChange: canvas.renderAll.bind(canvas)
                })
            }
        })

        canvas.setActiveObject(marker)
        canvas.requestRenderAll()
    }
  }, [canvas])

  const handleMarkerDelete = useCallback((id: number) => {
    setIdentificationResults(prev => prev ? prev.filter(r => r.id !== id) : null)
  }, [])

  // Synchronize canvas markers with identificationResults state
  useEffect(() => {
    if (!canvas) return;
    if (!identificationResults) return;

    // Get all current identification markers from canvas
    const currentMarkers = canvas.getObjects().filter((obj: any) => obj.isIdentificationMarker);
    const resultIds = new Set(identificationResults.map(r => r.id));

    // Remove markers that are no longer in state
    let needsRender = false;
    currentMarkers.forEach((marker: any) => {
        if (!resultIds.has(marker.customId)) {
            canvas.remove(marker);
            needsRender = true;
        }
    });

    if (needsRender) {
        canvas.requestRenderAll();
    }
  }, [identificationResults, canvas, isLoaded]);

  // Handle Marker Selection and Movement Sync
  useEffect(() => {
      if (!canvas) return;

      const handleSelection = (e: any) => {
          const selected = e.selected ? e.selected[0] : null;
          if (selected && selected.isIdentificationMarker) {
              setSelectedMarkerId(selected.customId);
          } else {
              setSelectedMarkerId(null);
          }
      };

      const handleObjectMoving = (e: any) => {
          const target = e.target;
          if (!target) return;
          
          // Find markers linked to this object
          const markers = canvas.getObjects().filter((obj: any) => 
              obj.isIdentificationMarker && obj.parentId === (target.customId || target.id)
          );

          if (markers.length === 0) return;

          const fabric = (window as any).fabric;
          if (!fabric) return;

          markers.forEach((marker: any) => {
              const relP = marker.relativePosition;
              if (relP) {
                  // Recalculate absolute position based on image transform
                  const matrix = target.calcTransformMatrix();
                  
                  // Convert normalized (0-1) back to local (centered origin)
                  const width = target.width;
                  const height = target.height;
                  
                  const localX = (relP.x * width) - (width / 2);
                  const localY = (relP.y * height) - (height / 2);
                  
                  const newPoint = fabric.util.transformPoint(
                      new fabric.Point(localX, localY), 
                      matrix
                  );

                  marker.set({
                      left: newPoint.x,
                      top: newPoint.y,
                      angle: target.angle // Optional: rotate marker with image? Or keep upright? User said "grow on image", usually implies rotation too.
                  });
                  marker.setCoords(); // Update interaction coords
              }
          });
      };

      canvas.on('selection:created', handleSelection);
      canvas.on('selection:updated', handleSelection);
      canvas.on('selection:cleared', handleSelection);
      canvas.on('object:moving', handleObjectMoving);
      canvas.on('object:scaling', handleObjectMoving);
      canvas.on('object:rotating', handleObjectMoving);

      return () => {
          canvas.off('selection:created', handleSelection);
          canvas.off('selection:updated', handleSelection);
          canvas.off('selection:cleared', handleSelection);
          canvas.off('object:moving', handleObjectMoving);
          canvas.off('object:scaling', handleObjectMoving);
          canvas.off('object:rotating', handleObjectMoving);
      }
  }, [canvas]);

  useEffect(() => { setIsMounted(true) }, [])
  const [loadError, setLoadError] = useState<string | null>(null)
  
  // Language State
  const [lang, setLang] = useState<'en' | 'zh'>('zh')
  const t = (key: string) => {
    const currentLocale = locales[lang] as Record<string, string>;
    return currentLocale[key] || key;
  }

  // Layout State
  const [isSidebarOpen, setIsSidebarOpen] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState(400)
  const [isResizing, setIsResizing] = useState(false)
  const [viewImage, setViewImage] = useState<string | null>(null)

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
        if (isResizing) {
            const newWidth = window.innerWidth - e.clientX - 32 // 16px padding * 2
            if (newWidth > 300 && newWidth < 800) {
                setSidebarWidth(newWidth)
            }
        }
    }
    const handleMouseUp = () => {
        setIsResizing(false)
        document.body.style.cursor = 'default'
    }

    if (isResizing) {
        window.addEventListener('mousemove', handleMouseMove)
        window.addEventListener('mouseup', handleMouseUp)
        document.body.style.cursor = 'ew-resize'
    }

    return () => {
        window.removeEventListener('mousemove', handleMouseMove)
        window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isResizing])

  // Chat State
  const [messages, setMessages] = useState<Message[]>([])
  const [prompt, setPrompt] = useState("")
  const [isGenerating, setIsGenerating] = useState(false)
  const [chatTitle, setChatTitle] = useState("")
  const [timer, setTimer] = useState(0)
  const [chatHistory, setChatHistory] = useState<ChatSession[]>([])
  const [sessionId, setSessionId] = useState<string>(() => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    return Date.now().toString() + Math.random().toString(36).substring(2);
  })
  
  // Model Selection State
  const [availableModels, setAvailableModels] = useState<Model[]>([])
  const [selectedModel, setSelectedModel] = useState("")
  const [autoModel, setAutoModel] = useState(false)
  const [genMode, setGenMode] = useState<'agent' | 'image' | 'video'>('agent')
  const [uploadedAssets, setUploadedAssets] = useState<any[]>([])
  
  // Temp Model State
  const [tempModel, setTempModel] = useState<Model | null>(null)
  
  // Tools
  const [tool, setTool] = useState<'select' | 'hand' | 'brush'>('select')
  const previousToolRef = useRef<'select' | 'hand' | 'brush' | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  // Auth & Load Project
  useEffect(() => {
    if (_hasHydrated) {
        checkAuth();
    }
  }, [_hasHydrated]);

  useEffect(() => {
    if (_hasHydrated && isAuthenticated === false) {
        router.push('/login');
    }
  }, [isAuthenticated, _hasHydrated, router]);

  useEffect(() => {
      if (!projectId) {
          router.push('/home');
          return;
      }
      
      if (!isAuthenticated) return;

      // Load project
      setLoadError(null);
      api.projects.get(projectId).then(data => {
          if (data.project.chatHistory) {
              setChatHistory(data.project.chatHistory);
          }

          if (data.project.prompt) {
              setPrompt(data.project.prompt);
          }
          
          // No persistence for markers
          setIdentificationResults([]);
          
          if (data.canvas && canvas) {
             canvas.loadFromJSON(data.canvas, () => {
                 // Restore marker links
                 const fabric = (window as any).fabric;
                 const objects = canvas.getObjects();
                 
                 // Remove all identification markers on load (no persistence)
                 objects.forEach((obj: any) => {
                     if (obj.isIdentificationMarker) {
                         canvas.remove(obj);
                     }
                 });
                 
                 // Ensure results are empty
                 setIdentificationResults([]);

                 objects.forEach((obj: any) => {
                     if (obj.isIdentificationMarker && obj.parentId) {
                         // Find parent
                         const parent = objects.find((p: any) => (p.customId || p.id) === obj.parentId);
                         if (parent) {
                             if (obj.relativePosition) {
                                 const matrix = parent.calcTransformMatrix();
                                 const width = parent.width;
                                 const height = parent.height;
                                 const localX = (obj.relativePosition.x * width) - (width / 2);
                                 const localY = (obj.relativePosition.y * height) - (height / 2);
                                 const newPoint = fabric.util.transformPoint(
                                     new fabric.Point(localX, localY), 
                                     matrix
                                 );
                                 obj.set({
                                     left: newPoint.x,
                                     top: newPoint.y,
                                     angle: parent.angle
                                 });
                                 obj.setCoords();
                             }
                         }
                     }
                 });

                 canvas.requestRenderAll();
                 setIsLoaded(true);
             });
          } else {
              setIsLoaded(true);
              setIdentificationResults([]); // Ensure initialized
          }
      }).catch(e => {
          console.error("Failed to load project", e);
          setLoadError("Failed to load project. It might not exist or you don't have permission.");
          setIsLoaded(true);
          setIdentificationResults([]);
      });
  }, [projectId, isAuthenticated, canvas, router]);

  // Save Project (Chat & Canvas)
  const pendingSaveData = useRef<any>({});
  
  const executeSave = useCallback(debounce(async (pid: string) => {
      setIsSaving(true);
      const data = { ...pendingSaveData.current };
      if (Object.keys(data).length === 0) return;
      
      pendingSaveData.current = {}; 
      
      try {
          await api.projects.update(pid, data);
          console.log("Project saved");
      } catch (e) {
          console.error("Failed to save project", e);
      } finally {
          setIsSaving(false);
      }
  }, 2000), []);

  const saveProject = (pid: string, data: any) => {
      pendingSaveData.current = { ...pendingSaveData.current, ...data };
      executeSave(pid);
  }

  // Auto-save prompt
  useEffect(() => {
      if (!projectId || !isAuthenticated) return;
      saveProject(projectId, { prompt });
  }, [prompt, projectId, isAuthenticated]);

  // Auto-save chat history
  useEffect(() => {
      if (!projectId || !isAuthenticated) return;
      if (messages.length === 0) return;

      // Update current session in history
      const updatedHistory = [...chatHistory];
      const sessionIdx = updatedHistory.findIndex(s => s.id === sessionId);
      const session: ChatSession = {
          id: sessionId,
          title: chatTitle || (messages[0].content ? messages[0].content.slice(0, 20) : "Untitled"),
          timestamp: Date.now(),
          messages: messages
      };

      if (sessionIdx >= 0) {
          updatedHistory[sessionIdx] = session;
      } else {
          updatedHistory.unshift(session);
      }
      
      setChatHistory(updatedHistory);
      saveProject(projectId, { chatHistory: updatedHistory });

  }, [messages, chatTitle, sessionId, projectId, isAuthenticated]);

  // Polling for async tasks
  useEffect(() => {
      const checkTasks = async () => {
          const pendingMessages = messages.filter(m => m.taskId && (m.taskStatus === 'pending' || m.taskStatus === 'processing'));
          if (pendingMessages.length === 0) return;

          const taskIds = pendingMessages.map(m => m.taskId!);
          try {
              const res = await api.agent.getTasks(taskIds);
              if (res && res.tasks) {
                  setMessages(prev => prev.map(m => {
                      if (!m.taskId) return m;
                      const task = res.tasks.find((t: any) => t.task_id === m.taskId);
                      if (!task) return m;
                      
                      // Skip update if nothing changed
                      if (task.status === m.taskStatus && !task.result) return m;

                      if (task.status === 'completed') {
                          // Parse result
                          let assets = m.assets || [];
                          let content = m.content;
                          let result = task.result;
                          
                          if (result) {
                              // If result contains assets
                              if (result.assets) {
                                  assets = result.assets;
                              }
                              // If result contains explanation/content
                              if (result.explanation) {
                                  content = result.explanation;
                              }
                          }

                          return {
                              ...m,
                              taskStatus: 'completed',
                              status: t('completed'), 
                              assets: assets,
                              content: content,
                              isStreaming: false
                          };
                      } else if (task.status === 'failed') {
                          return {
                              ...m,
                              taskStatus: 'failed',
                              status: t('failed'),
                              isStreaming: false,
                              content: m.content + "\n\nError: " + (task.error || "Unknown error")
                          };
                      } else {
                          // Still pending/processing
                          return {
                              ...m,
                              taskStatus: task.status,
                              status: task.status === 'processing' ? t('generating') + '...' : t('queued') + '...'
                          };
                      }
                  }));
              }
          } catch (e) {
              console.error("Polling error", e);
          }
      };

      // Only poll if there are pending tasks
      const hasPending = messages.some(m => m.taskId && (m.taskStatus === 'pending' || m.taskStatus === 'processing'));
      if (!hasPending) return;

      const interval = setInterval(checkTasks, 2000);
      return () => clearInterval(interval);
  }, [messages, t]);

  // Auto-save identification results - DISABLED for now as user requested no persistence
  /*
  useEffect(() => {
      if (!projectId || !isAuthenticated) return;
      saveProject(projectId, { identificationResults });
  }, [identificationResults, projectId, isAuthenticated]);
  */

  // --- Image Edit State (Erase / Expand) ---
  const [editMode, setEditMode] = useState<'default' | 'erase' | 'expand'>('default');
  const [brushSize, setBrushSize] = useState(30);

  const handleErase = () => {
      if (!canvas) return;
      if (!activeObject) return; // Must select an object to define the region
      
      targetImageRef.current = activeObject;
      setEditMode('erase');
      canvas.discardActiveObject();
      canvas.renderAll();
      
      canvas.isDrawingMode = true;
      canvas.freeDrawingBrush = new (window as any).fabric.PencilBrush(canvas);
      canvas.freeDrawingBrush.color = "rgba(255, 255, 255, 1)"; // White for mask logic usually, but let's use Red for visibility
      canvas.freeDrawingBrush.color = "rgba(255, 0, 0, 0.5)";
      canvas.freeDrawingBrush.width = brushSize;
  }

  const handleExpand = () => {
      if (!canvas) return;
      if (!activeObject) return;
      
      targetImageRef.current = activeObject;
      setEditMode('expand');
      
      // Lock the target image
      activeObject.set({
          selectable: false,
          evented: false,
          opacity: 0.5 
      });
      
      // Create the Expand Frame
      const fabric = (window as any).fabric;
      const frame = new fabric.Rect({
          left: activeObject.left,
          top: activeObject.top,
          width: activeObject.getScaledWidth(),
          height: activeObject.getScaledHeight(),
          fill: 'rgba(0,0,0,0)',
          stroke: '#3b82f6', // Blue-500
          strokeWidth: 2,
          cornerColor: '#3b82f6',
          cornerStrokeColor: '#ffffff',
          transparentCorners: false,
          originX: activeObject.originX,
          originY: activeObject.originY,
          angle: activeObject.angle
      });
      
      frame.setControlsVisibility({ mtr: false }); 
      
      expandFrameRef.current = frame;
      canvas.add(frame);
      canvas.setActiveObject(frame);
      canvas.requestRenderAll();
  }

  const applyExpand = async () => {
      if (!canvas || !targetImageRef.current || !expandFrameRef.current) return;
      
      const target = targetImageRef.current;
      const frame = expandFrameRef.current;
      const fabric = (window as any).fabric;
      
      const frameWidth = frame.getScaledWidth();
      const frameHeight = frame.getScaledHeight();

      // Check size limits
      if (frameWidth < 64 || frameHeight < 64) {
          alert("Selection too small. Min size is 64x64.");
          return;
      }
      
      // 1. Create offscreen canvas for Image (Init Image)
      const tempCanvas = new fabric.StaticCanvas(null, {
          width: frameWidth,
          height: frameHeight,
          backgroundColor: 'transparent'
      });
      
      // Transform target to frame's local coordinates
      const frameMatrix = frame.calcTransformMatrix();
      const invertedFrameMatrix = fabric.util.invertTransform(frameMatrix);
      
      target.clone((cloned: any) => {
          const center = target.getCenterPoint();
          const localPoint = fabric.util.transformPoint(center, invertedFrameMatrix);
          
          // Align coordinates based on frame origin
          // If frame origin is 'center', localPoint is relative to center. We need to shift to top-left for canvas.
          // If frame origin is 'left', localPoint is already relative to top-left.
          
          let x = localPoint.x;
          let y = localPoint.y;
          
          if (frame.originX === 'center') x += frameWidth / 2;
          if (frame.originY === 'center') y += frameHeight / 2;
          
          cloned.set({
              left: x,
              top: y,
              originX: 'center', // Force center origin for consistent positioning
              originY: 'center',
              scaleX: target.scaleX, 
              scaleY: target.scaleY,
              angle: target.angle - frame.angle
          });
          
          tempCanvas.add(cloned);
          tempCanvas.renderAll();
          const imageBase64 = tempCanvas.toDataURL({ format: 'png' });
          
          if (imageBase64.length > 5500000) {
              alert("Generated image file size too large (>4MB). Try a smaller area.");
              return;
          }
          
          // 2. Generate Mask (Black = Keep, White = Generate)
          const maskCanvas = new fabric.StaticCanvas(null, {
              width: frameWidth,
              height: frameHeight,
              backgroundColor: 'white'
          });
          
          const maskRect = new fabric.Rect({
              left: cloned.left,
              top: cloned.top,
              width: cloned.getScaledWidth(),
              height: cloned.getScaledHeight(),
              angle: cloned.angle,
              originX: cloned.originX,
              originY: cloned.originY,
              fill: 'black'
          });
          
          maskCanvas.add(maskRect);
          maskCanvas.renderAll();
          const maskBase64 = maskCanvas.toDataURL({ format: 'png' });
          
          // console.log('Debug: Expand mask check');
          // setDebugInfo({ image: imageBase64, mask: maskBase64 });
          
          // 3. Call API
          setIsGenerating(true);
          api.agent.editImage({
              image_base64: imageBase64,
              mask_base64: maskBase64,
              prompt: prompt.trim() || "expand image naturally", 
              model_id: selectedModel,
              size: `${Math.round(frameWidth)}x${Math.round(frameHeight)}`
          }).then(res => {
               if (res && res.url) {
                    fabric.Image.fromURL(res.url, (img: any) => {
                         // Handle Aspect Ratio Mismatch (Black Bar Removal)
                         // If API returned a padded image (different ratio), we crop it to match original frame
                         const frameRatio = frameWidth / frameHeight;
                         const imgRatio = img.width / img.height;
                         
                         // Allow small floating point error
                         if (Math.abs(frameRatio - imgRatio) > 0.05) {
                             console.log(`Aspect Ratio Mismatch: Frame ${frameRatio.toFixed(2)} vs Image ${imgRatio.toFixed(2)}. Cropping...`);
                             
                             if (imgRatio < frameRatio) {
                                 // Image is Taller than frame (Vertical Bars)
                                 // We trust Width matches. Crop Height.
                                 const newHeight = img.width / frameRatio;
                                 const diff = img.height - newHeight;
                                 img.cropY = diff / 2;
                                 img.height = newHeight;
                             } else {
                                 // Image is Wider than frame (Horizontal Bars)
                                 // We trust Height matches. Crop Width.
                                 const newWidth = img.height * frameRatio;
                                 const diff = img.width - newWidth;
                                 img.cropX = diff / 2;
                                 img.width = newWidth;
                             }
                         }

                         // Replace frame with new image
                         img.set({
                             // Match the frame's transform
                             left: frame.left,
                             top: frame.top,
                             angle: frame.angle,
                             originX: frame.originX,
                             originY: frame.originY,
                             
                             // The image is already generated at the size of the frame (visual size).
                             // So we display it at 1:1 scale to match the frame exactly.
                             scaleX: 1, 
                             scaleY: 1
                         });
                         
                         // Wait, if frame was scaled, frameWidth includes that scale.
                         // So generated image is large.
                         // If we put it back, we just want it 1:1?
                         
                         img.set('customId', target.customId || 'asset-' + Math.random().toString(36).slice(2, 8));
                         
                         canvas.add(img);
                         canvas.remove(target); // Remove original
                         cancelEdit();
                         
                         canvas.setActiveObject(img);
                         canvas.requestRenderAll();
                    }, { crossOrigin: 'anonymous' });
               }
          }).catch(e => {
              console.error("Expand failed", e);
              alert("Expand failed");
          }).finally(() => {
              setIsGenerating(false);
          });
      });
  }

  const cancelEdit = () => {
      if (!canvas) return;
      
      if (editMode === 'erase') {
          canvas.isDrawingMode = false;
          const objects = canvas.getObjects();
          objects.forEach((obj: any) => {
              if (obj.isMaskPath) canvas.remove(obj);
          });
      }
      
      if (editMode === 'expand') {
          if (expandFrameRef.current) {
              canvas.remove(expandFrameRef.current);
              expandFrameRef.current = null;
          }
          if (targetImageRef.current) {
              targetImageRef.current.set({
                  opacity: 1,
                  selectable: true,
                  evented: true
              });
          }
      }
      
      setEditMode('default');
      targetImageRef.current = null;
      canvas.requestRenderAll();
  }
  
  // Tag paths created in erase mode
  useEffect(() => {
      if (!canvas) return;
      
      const handlePathCreated = (e: any) => {
          if (editMode === 'erase') {
              e.path.set('isMaskPath', true);
              e.path.set('selectable', false);
              e.path.set('evented', false);
              // Ensure it's on top
              canvas.bringToFront(e.path);
          }
      };
      
      canvas.on('path:created', handlePathCreated);
      return () => canvas.off('path:created', handlePathCreated);
  }, [canvas, editMode]);

  const applyErase = async () => {
      if (!canvas || !targetImageRef.current) return;
      
      const target = targetImageRef.current;
      const fabric = (window as any).fabric;
      
      // 1. Get Image Base64 (Clean, unrotated, unscaled)
      // We clone the target and reset its transform to get the raw original image content
      // This avoids issues with rotation, scaling, and double-transforms
      const imageBase64 = await new Promise<string>((resolve) => {
          target.clone((cloned: any) => {
              cloned.set({
                  left: 0,
                  top: 0,
                  angle: 0,
                  scaleX: 1,
                  scaleY: 1,
                  originX: 'left',
                  originY: 'top'
              });
              resolve(cloned.toDataURL({ format: 'png' }));
          });
      });
      
      // 2. Generate Mask Base64
      // Create a temporary static canvas matching the original image dimensions
      const originalWidth = target.width;
      const originalHeight = target.height;

      // Check size limits
      
      // Check file size (approx 4MB limit)
      if (imageBase64.length > 5500000) {
           alert("Image file size too large (>4MB). Please resize the image.");
           return;
      }

      const maskCanvas = new fabric.StaticCanvas(null, {
          width: originalWidth,
          height: originalHeight,
          backgroundColor: 'black'
      });
      
      const maskPaths = canvas.getObjects().filter((o: any) => o.isMaskPath);
      
      if (maskPaths.length === 0) {
          alert("Please draw over the area to erase");
          return;
      }

      // Transform paths to local image coordinates
      const matrix = target.calcTransformMatrix();
      const invertedMatrix = fabric.util.invertTransform(matrix);
      
      console.log('Erase Debug: Target Matrix', {
          matrix,
          invertedMatrix,
          targetLeft: target.left,
          targetTop: target.top,
          targetOriginX: target.originX,
          targetOriginY: target.originY,
          targetScaleX: target.scaleX,
          targetScaleY: target.scaleY,
          targetAngle: target.angle,
          targetWidth: target.width,
          targetHeight: target.height
      });
      
      // Use Promise.all to wait for all path clones
      await Promise.all(maskPaths.map((path: any) => {
          return new Promise<void>((resolve) => {
              path.clone((cloned: any) => {
                  // Transform the path to local coordinates
                  // We need to transform the path's position
                  const center = path.getCenterPoint();
                  const localPoint = fabric.util.transformPoint(center, invertedMatrix);
                  
                  // Map local point (centered at 0,0 usually if origin is center) to canvas coordinates (0..width, 0..height)
                  let x = localPoint.x;
                  let y = localPoint.y;
                  
                  console.log('Path Transform Debug:', {
                      originalCenter: center,
                      localPoint: localPoint,
                      targetOrigin: { x: target.originX, y: target.originY },
                      targetSize: { w: originalWidth, h: originalHeight },
                      pathAngle: path.angle,
                      pathScaleX: path.scaleX,
                      pathScaleY: path.scaleY
                  });

                  // If origin is center, shift to top-left reference for the new canvas
                  if (target.originX === 'center') x += originalWidth / 2;
                  if (target.originY === 'center') y += originalHeight / 2;
                  
                  console.log('Final Mask Path Position:', { x, y });
                  
                  cloned.set({
                      left: x,
                      top: y,
                      angle: path.angle - target.angle,
                      scaleX: path.scaleX / target.scaleX,
                      scaleY: path.scaleY / target.scaleY,
                      stroke: 'white',
                      strokeWidth: (path.strokeWidth || brushSize) / target.scaleX, 
                      originX: 'center',
                      originY: 'center',
                      fill: null
                  });
                  
                  maskCanvas.add(cloned);
                  resolve();
              });
          });
      }));
      
      maskCanvas.renderAll();
      const maskBase64 = maskCanvas.toDataURL({ format: 'png' });
      
      console.log('Debug: Showing mask alignment check');
      setDebugInfo({ image: imageBase64, mask: maskBase64 });
      
      // 3. Call API
      setIsGenerating(true);
      try {
          // Use editImage from API
          const res = await api.agent.editImage({
              image_base64: imageBase64,
              mask_base64: maskBase64,
              prompt: prompt.trim() || "remove object and fill with background", 
              model_id: selectedModel,
              size: `${Math.round(originalWidth)}x${Math.round(originalHeight)}`
          });
          
          // 4. Update Canvas
          if (res && res.url) {
                fabric.Image.fromURL(res.url, (img: any) => {
                     // Handle Aspect Ratio Mismatch (Black Bar Removal)
                     const targetRatio = originalWidth / originalHeight;
                     const imgRatio = img.width / img.height;
                     
                     if (Math.abs(targetRatio - imgRatio) > 0.05) {
                         console.log(`Aspect Ratio Mismatch (Erase): Target ${targetRatio.toFixed(2)} vs Image ${imgRatio.toFixed(2)}. Cropping...`);
                         
                         if (imgRatio < targetRatio) {
                             const newHeight = img.width / targetRatio;
                             const diff = img.height - newHeight;
                             img.cropY = diff / 2;
                             img.height = newHeight;
                         } else {
                             const newWidth = img.height * targetRatio;
                             const diff = img.width - newWidth;
                             img.cropX = diff / 2;
                             img.width = newWidth;
                         }
                     }

                     // Replace target with new image
                     img.set({
                         left: target.left,
                         top: target.top,
                         scaleX: target.scaleX,
                         scaleY: target.scaleY,
                         angle: target.angle,
                         originX: target.originX,
                         originY: target.originY
                     });
                     
                     // Copy other properties if needed (customId, etc.)
                     img.set('customId', target.customId || 'asset-' + Math.random().toString(36).slice(2, 8));
                     
                     canvas.add(img);
                    canvas.remove(target);
                    cancelEdit(); // Exit mode and cleanup
                    
                    canvas.setActiveObject(img);
                     canvas.requestRenderAll();
                }, { crossOrigin: 'anonymous' });
          }
      } catch (e) {
          console.error("Erase failed", e);
          alert("Erase failed");
      } finally {
          setIsGenerating(false);
      }
  }

  const handleRemoveBg = async () => {
      if (!canvas || !activeObject || activeObject.type !== 'image') return;
      
      const target = activeObject;
      const imageBase64 = target.toDataURL({ format: 'png' });
      
      setIsGenerating(true);
      try {
          const res = await api.agent.removeBackground({
              image_base64: imageBase64,
              model_id: selectedModel
          });
          
          if (res && res.url) {
               const fabric = (window as any).fabric;
               fabric.Image.fromURL(res.url, (img: any) => {
                    img.set({
                        left: target.left,
                        top: target.top,
                        scaleX: target.scaleX,
                        scaleY: target.scaleY,
                        angle: target.angle,
                        originX: target.originX,
                        originY: target.originY,
                        customId: target.customId || 'asset-' + Math.random().toString(36).slice(2, 8)
                    });
                    
                    canvas.add(img);
                    canvas.remove(target);
                    canvas.setActiveObject(img);
                    canvas.requestRenderAll();
               }, { crossOrigin: 'anonymous' });
          }
      } catch (e) {
          console.error("Remove BG failed", e);
          alert("Remove BG failed");
      } finally {
          setIsGenerating(false);
      }
  }
  const [isTextEditing, setIsTextEditing] = useState(false);
  const [textEditResults, setTextEditResults] = useState<any[]>([]);
  const [originalImageForEdit, setOriginalImageForEdit] = useState<string | null>(null);

  const handleEditText = async () => {
      if (!activeObject || activeObject.type !== 'image') return;
      
      const imageBase64 = activeObject.toDataURL({ format: 'png' });
      setOriginalImageForEdit(imageBase64);
      setIsTextEditing(true);
      
      try {
          const res = await api.agent.ocrDetect({ image_base64: imageBase64 });
          if (res && res.texts) {
              setTextEditResults(res.texts.map(t => ({
                  ...t,
                  originalText: t.text,
                  isModified: false
              })));
          }
      } catch (e) {
          console.error("OCR Failed", e);
          alert("OCR Failed");
          setIsTextEditing(false);
      }
  };

  const applyTextEdits = async () => {
      if (!originalImageForEdit) return;
      
      const modifiedItems = textEditResults.filter(t => t.isModified);
      if (modifiedItems.length === 0) {
          setIsTextEditing(false);
          return;
      }
      
      const changes = modifiedItems.map(t => `change "${t.originalText}" to "${t.text}"`).join(', ');
      const prompt = `${changes}`;
      
      setIsGenerating(true); // Show loading state somewhere if needed, or handle locally
      
      try {
           // Call Modify Text API
           const res = await api.agent.modifyText({
               image_base64: originalImageForEdit,
               prompt: prompt
           });
           
           if (res && res.url) {
                // Add new image to canvas
               const fabric = (window as any).fabric;
               if (canvas && fabric) {
                   fabric.Image.fromURL(res.url, (img: any) => {
                       if (!img) return;
                       // Position exactly where the original was
                       if (activeObject) {
                           img.set({ 
                               left: activeObject.left, 
                               top: activeObject.top,
                               scaleX: activeObject.scaleX,
                               scaleY: activeObject.scaleY,
                               angle: activeObject.angle
                           });
                           
                           // Hide the original object instead of removing it (to preserve history if needed)
                           activeObject.set('visible', false);
                           activeObject.set('selectable', false);
                           activeObject.set('evented', false);
                       } else {
                           const center = canvas.getVpCenter();
                           img.set({ left: center.x, top: center.y });
                       }
                       
                       // Save original text data as hidden metadata
                       img.set('originalTextData', textEditResults);
                       
                       img.set('customId', 'asset-' + Math.random().toString(36).slice(2, 8));
                       canvas.add(img);
                       canvas.setActiveObject(img);
                       canvas.requestRenderAll();
                   }, { crossOrigin: 'anonymous' });
               }
           }
      } catch (e) {
          console.error("Text Edit Failed", e);
          alert("Text Edit Failed");
      } finally {
          setIsGenerating(false);
          setIsTextEditing(false);
          setTextEditResults([]);
          setOriginalImageForEdit(null);
      }
  }

  // Breathing Animation during Text Edit
  useEffect(() => {
    if (!canvas || !activeObject || !isTextEditing) return;
    
    const obj = activeObject;
    let animating = true;
    
    const pulse = () => {
        if (!animating) return;
        obj.animate('opacity', 0.5, {
            duration: 1000,
            onChange: canvas.renderAll.bind(canvas),
            onComplete: () => {
                if (!animating) return;
                obj.animate('opacity', 1, {
                    duration: 1000,
                    onChange: canvas.renderAll.bind(canvas),
                    onComplete: pulse
                });
            }
        });
    };
    
    pulse();
    
    return () => {
        animating = false;
        obj.set('opacity', 1);
        canvas.requestRenderAll();
    };
  }, [isTextEditing, activeObject, canvas]);


  // Auto-resize Canvas on Window Resize/Sidebar Toggle
  useEffect(() => {
    if (!canvas || !ref.current) return;
    
    const handleResize = () => {
        // Recalculate canvas size
        const container = ref.current?.parentElement;
        if (container) {
             const { clientWidth, clientHeight } = container;
             canvas.setDimensions({ width: clientWidth, height: clientHeight });
             canvas.calcOffset(); // Critical for pointer mapping
        }
    };
    
    // Listen for window resize
    window.addEventListener('resize', handleResize);
    
    // Initial call
    handleResize();
    
    // Also trigger when sidebar changes
    const timeout = setTimeout(handleResize, 300); // Wait for transition
    
    return () => {
        window.removeEventListener('resize', handleResize);
        clearTimeout(timeout);
    }
  }, [canvas, isSidebarOpen, sidebarWidth]);

  // Auto-save Canvas
  useEffect(() => {
      if (!canvas || !projectId || !isAuthenticated || !isLoaded) return;

      const handleModify = () => {
          const json = canvas.toJSON(['customId', 'id', 'selectable', 'evented', 'parentId', 'relativePosition', 'isIdentificationMarker', 'markerIndex', 'label', 'thumbnail']);
          // Generate thumbnail
          const thumbnail = canvas.toDataURL({
              format: 'png',
              quality: 0.8,
              multiplier: 0.2
          });
          saveProject(projectId, { canvasData: json, thumbnail });
      }

      canvas.on('object:modified', handleModify);
      canvas.on('object:added', handleModify);
      canvas.on('object:removed', handleModify);

      return () => {
          canvas.off('object:modified', handleModify);
          canvas.off('object:added', handleModify);
          canvas.off('object:removed', handleModify);
      }
  }, [canvas, projectId, isAuthenticated, isLoaded]);


  // Fetch Models
  useEffect(() => {
    fetch(`${API_BASE_URL}/agents/models`)
      .then(res => res.json())
      .then(data => {
        const imageModels = data.filter((m:any) => m.type === 'image')
        setAvailableModels(imageModels)
        setSelectedModel(prev => {
            if (prev) return prev
            const defaultModel = imageModels.find((m:any) => m.configured)
            return defaultModel ? defaultModel.id : (imageModels.length > 0 ? imageModels[0].id : "")
        })
      })
      .catch(e => console.error("Failed to fetch models", e))
  }, [])

  const [debugInfo, setDebugInfo] = useState<{image: string, mask: string} | null>(null);

  // Initialize Canvas
  useEffect(() => {
    if (!isLoaded) return
    if (!ref.current) return
    const c = new (window as any).fabric.Canvas(ref.current, { 
        preserveObjectStacking: true, 
        selection: true,
        backgroundColor: '#f3f4f6'
    })
    
    const updateToolbarDOM = (top: number, left: number) => {
        const el = document.getElementById('active-object-toolbar');
        if (el) {
            el.style.top = (top - 10) + 'px';
            el.style.left = left + 'px';
        }
    }

    const handleObjectMoving = () => {
        const active = c.getActiveObject();
        if (!active) return;
        
        const vpt = c.viewportTransform;
        const fabric = (window as any).fabric;
        if (!fabric || !vpt) return;
        
        let top, left;
        
        if (active.aCoords) {
            const { tl, tr, bl, br } = active.aCoords;
            const minX = Math.min(tl.x, tr.x, bl.x, br.x);
            const maxX = Math.max(tl.x, tr.x, bl.x, br.x);
            const minY = Math.min(tl.y, tr.y, bl.y, br.y);
            
            const point = new fabric.Point((minX + maxX) / 2, minY);
            const screenPoint = fabric.util.transformPoint(point, vpt);
            top = screenPoint.y;
            left = screenPoint.x;
        } else {
            const boundingRect = active.getBoundingRect(true, true)
            top = boundingRect.top;
            left = boundingRect.left + boundingRect.width / 2
        }
        
        updateToolbarDOM(top, left);
    }

    const updateSelection = () => {
        const active = c.getActiveObject()
        setActiveObject(active)
        
        if (active) {
            const vpt = c.viewportTransform;
            const fabric = (window as any).fabric;

            if (fabric && vpt && active.aCoords) {
                const { tl, tr, bl, br } = active.aCoords;
                const minX = Math.min(tl.x, tr.x, bl.x, br.x);
                const maxX = Math.max(tl.x, tr.x, bl.x, br.x);
                const minY = Math.min(tl.y, tr.y, bl.y, br.y);
                
                const point = new fabric.Point((minX + maxX) / 2, minY);
                const screenPoint = fabric.util.transformPoint(point, vpt);
                
                setToolbarPos({
                    top: screenPoint.y,
                    left: screenPoint.x
                })
                updateToolbarDOM(screenPoint.y, screenPoint.x)

                // Calculate Editor Position (Top Right)
                const editorPoint = new fabric.Point(maxX, minY);
                const screenEditorPoint = fabric.util.transformPoint(editorPoint, vpt);
                setEditorPos({
                    top: screenEditorPoint.y,
                    left: screenEditorPoint.x
                })
            } else {
                const boundingRect = active.getBoundingRect(true, true)
                setToolbarPos({
                    top: boundingRect.top,
                    left: boundingRect.left + boundingRect.width / 2
                })
                updateToolbarDOM(boundingRect.top, boundingRect.left + boundingRect.width / 2)
                
                setEditorPos({
                    top: boundingRect.top,
                    left: boundingRect.left + boundingRect.width
                })
            }
        }
    }
    
    c.on('selection:created', updateSelection)
    c.on('selection:updated', updateSelection)
    c.on('selection:cleared', () => setActiveObject(null))
    c.on('object:moving', handleObjectMoving)
    c.on('object:scaling', handleObjectMoving)
    c.on('object:rotating', handleObjectMoving)
    c.on('object:modified', updateSelection)
    // c.on('mouse:wheel', updateSelection) - Removed to avoid conflict with custom handler

    setCanvas(c)
    
    const resizeCanvas = () => {
       c.setWidth(window.innerWidth)
       c.setHeight(window.innerHeight)
       updateSelection()
    }
    resizeCanvas()
    window.addEventListener('resize', resizeCanvas)
    
    c.on('mouse:wheel', function(opt: any) {
      const e = opt.e;
      e.preventDefault();
      e.stopPropagation();

      // Check for Ctrl key (Pinch gesture on Mac trackpads often maps to Wheel + Ctrl)
      if (e.ctrlKey) {
          var delta = e.deltaY;
          var zoom = c.getZoom();
          zoom *= 0.99 ** delta;
          if (zoom > 20) zoom = 20;
          if (zoom < 0.01) zoom = 0.01;
          c.zoomToPoint({ x: e.offsetX, y: e.offsetY }, zoom);
          setZoom(zoom)
      } else {
          // Pan (Two-finger slide)
          const fabric = (window as any).fabric;
          if (fabric) {
              const delta = new fabric.Point(-e.deltaX, -e.deltaY);
              c.relativePan(delta);
          }
          c.requestRenderAll();
      }
      handleObjectMoving();
    });

    return () => {
      window.removeEventListener('resize', resizeCanvas)
      c.dispose()
    }
  }, [isLoaded])

  // Tool Switching Effect
  useEffect(() => {
    if (!canvas) return

    if (tool === 'brush') {
        canvas.discardActiveObject()
        canvas.isDrawingMode = true
        canvas.freeDrawingBrush = new (window as any).fabric.PencilBrush(canvas)
        canvas.freeDrawingBrush.width = 5
        canvas.freeDrawingBrush.color = '#000000'
        canvas.defaultCursor = 'crosshair'
        canvas.selection = false
        canvas.forEachObject((o: any) => {
            o.selectable = false
            o.evented = false
        })
    } else {
        canvas.isDrawingMode = false
        canvas.selection = tool === 'select'
        canvas.defaultCursor = tool === 'hand' ? 'grab' : 'default'
        canvas.hoverCursor = tool === 'hand' ? 'grab' : 'move'
        canvas.forEachObject((o: any) => {
            o.selectable = tool === 'select'
            o.evented = tool === 'select' 
        })
    }
    canvas.requestRenderAll()
  }, [tool, canvas])

  // Panning Logic
  useEffect(() => {
    if (!canvas) return
    
    let isDragging = false
    let lastX = 0
    let lastY = 0
    
    const onMouseDown = (opt: any) => {
        if (tool === 'hand') {
            isDragging = true
            canvas.setCursor('grabbing')
            lastX = opt.e.clientX
            lastY = opt.e.clientY
            canvas.selection = false
        }
    }
    
    const onMouseMove = (opt: any) => {
         if (isDragging && tool === 'hand') {
            const e = opt.e
            const fabric = (window as any).fabric;
            if (fabric) {
                const delta = new fabric.Point(e.clientX - lastX, e.clientY - lastY);
                canvas.relativePan(delta);
            }
            canvas.requestRenderAll()
            lastX = e.clientX
            lastY = e.clientY
         }
    }
    
    const onMouseUp = () => {
        if (tool === 'hand') {
            isDragging = false
            canvas.setCursor('grab')
        }
    }
    
    canvas.on('mouse:down', onMouseDown)
    canvas.on('mouse:move', onMouseMove)
    canvas.on('mouse:up', onMouseUp)
    
    return () => {
        canvas.off('mouse:down', onMouseDown)
        canvas.off('mouse:move', onMouseMove)
        canvas.off('mouse:up', onMouseUp)
    }
  }, [canvas, tool])

  // Click to Identify (Control + Click on Image)
  useEffect(() => {
    if (!canvas) return

    const handleMouseDown = async (opt: any) => {
        const e = opt.e;
        // Check for Command key (Meta)
        if (!e.metaKey) return;
        
        const target = opt.target;
        if (!target || target.type !== 'image') return;

        console.log("Identifing object...", target);

        // Access fabric from window
        const fabric = (window as any).fabric;
        if (!fabric) return;

        // 1. Calculate normalized coordinates
        const normalizePoint = (obj: any, pointer: { x: number, y: number }) => {
            const matrix = obj.calcTransformMatrix();
            const invertedMatrix = fabric.util.invertTransform(matrix);
            const localPoint = fabric.util.transformPoint(new fabric.Point(pointer.x, pointer.y), invertedMatrix);
            
            const width = obj.width;
            const height = obj.height;
            
            // Origin is center
            const x = localPoint.x + width / 2;
            const y = localPoint.y + height / 2;
            
            return {
                x: Math.max(0, Math.min(x / width, 1)),
                y: Math.max(0, Math.min(y / height, 1))
            }
        }

        const pointer = canvas.getPointer(e);
        const relP = normalizePoint(target, pointer);
        
        // 2. Get Image Base64 (Robust High-Res Extraction)
        // Use toDataURL with multiplier to ensure we get the full resolution image (counter-acting scale)
        // This works for both DataURLs, Remote URLs, and Cropped images.
        const multiplier = 1 / (target.scaleX || 1);
        const imageBase64 = target.toDataURL({ 
            format: 'png', 
            multiplier: multiplier 
        });

        // The exported image dimensions will match target.width/height (uncropped relative dims)
        const sentWidth = target.width;
        const sentHeight = target.height;

        console.log(`[ClickSuggest] Extracted Image: ${sentWidth}x${sentHeight} (Multiplier: ${multiplier.toFixed(2)})`);
        
        // 3. Call API
        // Determine next ID
        // Note: identificationResults is a state, so inside useEffect/event handler it might be stale if we don't use functional update or ref.
        // But here we can just use the current length + 1 logic, assuming sequential clicks.
        // A safer way is to check existing markers on canvas or use a ref counter.
        // Let's use canvas objects to find max ID or just state length? 
        // State inside event listener is closure-captured at the time of effect run. 
        // So we need to depend on identificationResults in useEffect dependency array OR use functional state update.
        // If we add identificationResults to dependency array, we re-bind event listeners on every click, which is fine.
        
        const currentCount = (identificationResults || []).length;
        const nextId = currentCount + 1;

        // Create Marker Group
        const pinRadius = 12;
        const pinPath = new fabric.Circle({
            radius: pinRadius,
            fill: '#2563eb', // Blue-600 matching chat badge
            stroke: 'white',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
            shadow: new fabric.Shadow({
                color: 'rgba(0,0,0,0.2)',
                blur: 4,
                offsetX: 0,
                offsetY: 2
            })
        });
        
        const pinText = new fabric.Text(nextId.toString(), {
            fill: 'white',
            fontSize: 14,
            fontWeight: 'bold',
            fontFamily: 'Arial',
            originX: 'center',
            originY: 'center',
            top: 1 // Slight visual adjustment
        });

        const markerGroup = new fabric.Group([pinPath, pinText], {
            left: pointer.x,
            top: pointer.y,
            originX: 'center',
            originY: 'center', // Center on the click point
            selectable: true, // Allow selection
            hasControls: false, // Disable resize/rotate controls
            hasBorders: false, // Disable border box
            lockMovementX: true, // Prevent dragging
            lockMovementY: true,
            isIdentificationMarker: true,
            customId: nextId,
            parentId: target.customId || target.id, // Link to image
            relativePosition: relP // Store normalized position
        } as any);

        canvas.add(markerGroup);
        canvas.requestRenderAll();

        // Trigger animation immediately (Loading state)
        const center = markerGroup.getCenterPoint();
        const vpt = canvas.viewportTransform;
        const canvasEl = canvas.getElement(); 
        const rect = canvasEl.getBoundingClientRect();
        const screenX = center.x * vpt[0] + vpt[4] + rect.left;
        const screenY = center.y * vpt[3] + vpt[5] + rect.top;

        setFlyAnimation({
            id: nextId,
            startX: screenX,
            startY: screenY,
            thumbnail: undefined // No thumbnail yet, show placeholder
        });

        // Add "Loading" state immediately
        setIdentificationResults(prev => [...(prev || []), {
            id: nextId,
            status: 'loading',
            // Store full image data for context (but not for display to save memory if possible, though React state keeps it)
            // We need this for "Full Image" generation context.
            fullImage: imageBase64,
            originalWidth: sentWidth,
            originalHeight: sentHeight
        }]);

        try {
             const res = await api.agent.clickSuggest({
                 id: target.customId || 'temp-' + Date.now(),
                 image_base64: imageBase64,
                 point: [relP.x, relP.y],
                 lang: lang
             }) as any;
             
             if (res && res.suggestions && res.suggestions.length > 0) {
                 // 4. Visualize Result (Dual-Layer: Object + Part)
                 const suggestions = res.suggestions;
                 const objectSug = suggestions.find((s: any) => s.kind === 'object');
                 const partSug = suggestions.find((s: any) => s.kind === 'part');
                 
                 // Default to Part if available, else Object (User Request: "Default show part")
                 const mainSug = partSug || objectSug || suggestions[0];
                 
                 // Construct Label
                 const displayLabel = mainSug.label;
                 
                 // BBox is normalized {x, y, width, height} (0-1)
                 const bbox = mainSug.bbox;
                 
                 // Original image dimensions (unscaled)
                 const originalWidth = sentWidth;
                 const originalHeight = sentHeight;
                 
                 const cropX = bbox.x * originalWidth;
                 const cropY = bbox.y * originalHeight;
                 const cropW = bbox.width * originalWidth;
                 const cropH = bbox.height * originalHeight;
                 
                 // Create a temporary canvas to crop the image
                 const tempCanvas = document.createElement('canvas');
                 tempCanvas.width = cropW;
                 tempCanvas.height = cropH;
                 const ctx = tempCanvas.getContext('2d');
                 
                 // We need the original image element or data
                 if (ctx) {
                     ctx.drawImage(
                         target.getElement(),
                         cropX, cropY, cropW, cropH,
                         0, 0, cropW, cropH
                     );
                 }
                 const croppedDataUrl = tempCanvas.toDataURL('image/png');
                 
                 // Update the specific result item
                 setIdentificationResults(prev => prev ? prev.map(item => {
                     if (item.id === nextId) {
                         if (markerGroup) {
                             markerGroup.set({
                                 label: displayLabel,
                                 thumbnail: croppedDataUrl,
                                 // Store raw data for advanced usage
                                 suggestions: suggestions
                             } as any);
                         }
                         return {
                             ...item,
                             status: 'success',
                             thumbnail: croppedDataUrl,
                             label: displayLabel,
                             suggestions: suggestions
                         };
                     }
                     return item;
                 }) : null);
             } else if (res && res.object_name && res.box_2d) {
                 // Fallback to old format just in case
                 const [ymin, xmin, ymax, xmax] = res.box_2d;
                 const originalWidth = sentWidth;
                 const originalHeight = sentHeight;
                 const cropX = (xmin / 1000) * originalWidth;
                 const cropY = (ymin / 1000) * originalHeight;
                 const cropW = ((xmax - xmin) / 1000) * originalWidth;
                 const cropH = ((ymax - ymin) / 1000) * originalHeight;
                 
                 const tempCanvas = document.createElement('canvas');
                 tempCanvas.width = cropW;
                 tempCanvas.height = cropH;
                 const ctx = tempCanvas.getContext('2d');
                 if (ctx) {
                     ctx.drawImage(target.getElement(), cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
                 }
                 const croppedDataUrl = tempCanvas.toDataURL('image/png');
                 setIdentificationResults(prev => prev ? prev.map(item => {
                     if (item.id === nextId) {
                         if (markerGroup) {
                             markerGroup.set({ label: res.object_name, thumbnail: croppedDataUrl } as any);
                         }
                         return { ...item, status: 'success', thumbnail: croppedDataUrl, label: res.object_name };
                     }
                     return item;
                 }) : null);
             }
        } catch (e) {
            console.error("Identification failed", e);
            canvas.remove(markerGroup);
            // Remove from state or mark as error
            setIdentificationResults(prev => prev ? prev.filter(item => item.id !== nextId) : null);
        }
    }

    canvas.on('mouse:down', handleMouseDown);
    
    // --- UX Enhancement: Cursor feedback ---
    const handleMouseMove = (opt: any) => {
        const e = opt.e;
        // If Command (Meta) is pressed and hovering over an image, show help cursor
        if (e.metaKey) {
            const target = opt.target;
            if (target && target.type === 'image') {
                // Force cursor to crosshair for precision
                canvas.setCursor('crosshair');
                // Optional: Highlight effect
                target.set('hoverCursor', 'crosshair');
            } else {
                canvas.setCursor('default');
            }
        }
    };
    canvas.on('mouse:move', handleMouseMove);
    
    return () => {
        canvas.off('mouse:down', handleMouseDown);
        canvas.off('mouse:move', handleMouseMove);
    };
  }, [canvas, lang, identificationResults])

  // Canvas -> Chat Animation Trigger
  useEffect(() => {
      if (!canvas) return;
      
      const handleMouseDown = (opt: any) => {
          const target = opt.target;
          if (target && target.isIdentificationMarker && !opt.e.metaKey) {
               const center = target.getCenterPoint();
               const vpt = canvas.viewportTransform;
               
               // Get canvas container position
               const canvasEl = canvas.getElement(); 
               const rect = canvasEl.getBoundingClientRect();
               
               const screenX = center.x * vpt[0] + vpt[4] + rect.left;
               const screenY = center.y * vpt[3] + vpt[5] + rect.top;
               
               const result = (identificationResults || []).find(r => r.id === target.customId);
               
               setFlyAnimation({
                   id: target.customId,
                   startX: screenX,
                   startY: screenY,
                   thumbnail: result?.thumbnail
               });
          }
      }
      
      canvas.on('mouse:down', handleMouseDown);
      return () => canvas.off('mouse:down', handleMouseDown);
  }, [canvas, identificationResults]);

  // Keyboard Shortcuts (Delete)
  useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
          if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA' || (document.activeElement as HTMLElement).isContentEditable) return
          
          if ((e.key === 'Delete' || e.key === 'Backspace') && canvas) {
              const active = canvas.getActiveObjects()
              if (active.length) {
                  canvas.discardActiveObject()
                  active.forEach((obj: any) => {
                      canvas.remove(obj)
                      if (obj.isIdentificationMarker && obj.customId) {
                          setIdentificationResults(prev => prev ? prev.filter(r => r.id !== obj.customId) : null)
                      }
                  })
                  canvas.requestRenderAll()
              }
          }
      }
      
      window.addEventListener('keydown', handleKeyDown)
      return () => window.removeEventListener('keydown', handleKeyDown)
  }, [canvas])

  // Keyboard Shortcuts (Pan Mode)
  useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
          if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA' || (document.activeElement as HTMLElement).isContentEditable) return
          
          if (e.code === 'Space' && !previousToolRef.current && tool !== 'hand') {
              previousToolRef.current = tool
              setTool('hand')
          }
      }

      const handleKeyUp = (e: KeyboardEvent) => {
          if (e.code === 'Space' && previousToolRef.current) {
              setTool(previousToolRef.current)
              previousToolRef.current = null
          }
      }

      window.addEventListener('keydown', handleKeyDown)
      window.addEventListener('keyup', handleKeyUp)
      
      return () => {
          window.removeEventListener('keydown', handleKeyDown)
          window.removeEventListener('keyup', handleKeyUp)
      }
  }, [tool])

  // Upload to Canvas
  const uploadToCanvas = (file: File) => {
      setTool('select')
      if (!canvas) return
      const reader = new FileReader()
      reader.onload = (f) => {
          const data = f.target?.result as string
          const fab = (window as any).fabric;
          fab.Image.fromURL(data, (img: any) => {
              const center = canvas.getVpCenter()
              img.set({ 
                  left: center.x, 
                  top: center.y, 
                  originX: 'center', 
                  originY: 'center',
                  customId: 'asset-' + Math.random().toString(36).slice(2, 8)
              })
              if (img.width > 500) img.scaleToWidth(500)
              canvas.add(img)
              canvas.setActiveObject(img)
              canvas.requestRenderAll()
          })
      }
      reader.readAsDataURL(file)
  }

  // --- Canvas Operations ---
  const addRect = () => {
    setTool('select')
    if (!canvas) return
    const center = canvas.getVpCenter()
    const rect = new (window as any).fabric.Rect({ 
        left: center.x, 
        top: center.y, 
        width: 100, 
        height: 100, 
        fill: '#cce5ff',
        originX: 'center',
        originY: 'center'
    })
    rect.set('customId', 'node-' + Math.random().toString(36).slice(2, 8))
    canvas.add(rect)
    canvas.setActiveObject(rect)
    canvas.requestRenderAll()
  }

  const addEllipse = () => {
    setTool('select')
    if (!canvas) return
    const center = canvas.getVpCenter()
    const el = new (window as any).fabric.Ellipse({ 
        left: center.x, 
        top: center.y, 
        rx: 50, 
        ry: 50, 
        fill: '#ffe5cc',
        originX: 'center',
        originY: 'center'
    })
    el.set('customId', 'node-' + Math.random().toString(36).slice(2, 8))
    canvas.add(el)
    canvas.setActiveObject(el)
    canvas.requestRenderAll()
  }

  const addText = () => {
    setTool('select')
    if (!canvas) return
    const center = canvas.getVpCenter()
    const t = new (window as any).fabric.Textbox('Hello', { 
        left: center.x, 
        top: center.y, 
        fontSize: 28,
        originX: 'center',
        originY: 'center'
    })
    t.set('customId', 'node-' + Math.random().toString(36).slice(2, 8))
    canvas.add(t)
    canvas.setActiveObject(t)
    canvas.requestRenderAll()
  }

  const uploadImage = async (file: File, type: 'user_upload' | 'canvas_screenshot' = 'user_upload', hidden = false) => {
    try {
      console.log(`[Frontend] Uploading ${file.name} (${type})...`)
      
      // Get dimensions
      const { width, height, dataUrl } = await new Promise<{width: number, height: number, dataUrl: string}>((resolve, reject) => { 
          const r = new FileReader(); 
          r.onload = () => {
              const url = r.result as string;
              const img = new Image();
              img.onload = () => {
                  resolve({ width: img.width, height: img.height, dataUrl: url });
              };
              img.onerror = reject;
              img.src = url;
          };
          r.onerror = reject; 
          r.readAsDataURL(file);
      })
      
      const resp = await fetch(`${API_BASE_URL}/assets/upload`, { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ dataUrl, mime: file.type }) })
      if (!resp.ok) throw new Error('Upload failed')
      const { assetId } = await resp.json()
      
      const assetObj = { id: assetId, mime: file.type, name: file.name, type, hidden, width, height }
      setUploadedAssets(prev => [...prev, assetObj])
      if (!hidden) setIsSidebarOpen(true) 
      return assetObj
    } catch (e) {
      console.error(e)
      return null
    }
  }

  const handleMagicGenerate = async () => {
      if (!canvas || !activeObject) return
      
      const assetsToGen: any[] = []

      // 1. Capture Screenshot of Selection (Hidden)
      const dataUrl = activeObject.toDataURL({ format: 'png' })
      const res = await fetch(dataUrl)
      const blob = await res.blob()
      const file = new File([blob], "magic_selection.png", { type: "image/png" })
      
      // Upload hidden screenshot
      const sshot = await uploadImage(file, 'canvas_screenshot', true)
      if (sshot) assetsToGen.push(sshot)

      // 2. Extract and Upload Individual Images (Visible)
      const objects = activeObject.getObjects ? activeObject.getObjects() : [activeObject]
      for (const obj of objects) {
          if (obj.type === 'image') {
             const objUrl = obj.toDataURL({ format: 'png' })
             const objRes = await fetch(objUrl)
             const objBlob = await objRes.blob()
             const objFile = new File([objBlob], "element.png", { type: "image/png" })
             const objAsset = await uploadImage(objFile, 'user_upload', false)
             if (objAsset) assetsToGen.push(objAsset)
          }
      }

      // Trigger Generation
      if (assetsToGen.length > 0) {
          await handleSend(assetsToGen)
      }
  }

  // Add Active Object to Chat
  const addActiveToChat = async () => {
      if (!activeObject) return
      
      const dataUrl = activeObject.toDataURL({ format: 'png' })
      const res = await fetch(dataUrl)
      const blob = await res.blob()
      const file = new File([blob], "selection.png", { type: "image/png" })
      
      uploadImage(file, 'user_upload')
  }

  // --- AI Logic ---
  const handleStop = () => {
    if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
    }
    setIsGenerating(false)
    setMessages(prev => {
        const last = prev[prev.length - 1]
        if (last && last.role === 'ai' && last.isStreaming) {
            return [...prev.slice(0, -1), { ...last, isStreaming: false, status: t('completed') }]
        }
        return prev
    })
  }

  const handleSend = async (manualAssets?: any[], manualPrompt?: string) => {
    const assetsToUse = manualAssets || uploadedAssets
    const rawPrompt = manualPrompt !== undefined ? manualPrompt : prompt
    
    // Prepare Display Prompt (keep tags) and API Prompt (replace tags with labels)
    const activeMarkers = (identificationResults || []).filter(r => r.status === 'success' && r.thumbnail);
    let displayPrompt = rawPrompt;
    let apiPrompt = rawPrompt;

    // Helper to replace markers in text
    const replaceMarkers = (text: string) => {
        let newText = text;
        activeMarkers.forEach(marker => {
            const tag = `<marker id="${marker.id}"/>`;
            if (newText.includes(tag)) {
                // Replace with label for LLM
                newText = newText.replace(new RegExp(tag, 'g'), marker.label || 'Object');
            }
        });
        return newText;
    };

    apiPrompt = replaceMarkers(apiPrompt);

    // If prompt is empty but we have markers, construct a default prompt
    if (!apiPrompt.trim() && activeMarkers.length > 0) {
        const labels = activeMarkers.map(r => r.label || 'Object').join(', ');
        apiPrompt = `Generate with: ${labels}`;
        
        // For display, use tags if original was empty
        if (!displayPrompt.trim()) {
            displayPrompt = activeMarkers.map(m => `<marker id="${m.id}"/>`).join(' ');
        }
    } else if (activeMarkers.length > 0) {
        // If there are markers but not mentioned in text (e.g. user deleted tag but marker still active?)
        // Actually, if user deletes tag from input, onMarkerDelete removes it from state.
        // So activeMarkers should match tags in text.
        // BUT if user manually deleted tag text, `identificationResults` might update.
        // Let's ensure context is provided if replacement didn't happen (meaning no tags found)
        // Check if any active marker was NOT replaced (meaning tag missing in text)
        // If so, append context?
        // For now, assume replacement is sufficient if tags exist.
        // If tags don't exist in text, ChatInput logic removes them from activeMarkers usually.
        // Except for the case where user just clicked markers and didn't type anything (handled by empty prompt case above).
    }

    if (!apiPrompt.trim() && assetsToUse.length === 0 && activeMarkers.length === 0) return
    
    // Include identification markers as assets
    const markerAssets = activeMarkers.map(r => ({
        id: `marker-${r.id}`,
        mime: 'image/png',
        type: 'reference_image', 
        hidden: true,
        dataUrl: r.thumbnail,
        markerId: r.id, // Pass original marker ID
        label: r.label // Store label for history persistence
    }))

    // Extract full context images from markers (unique by content/dimensions to avoid dupes)
    const contextImages: any[] = [];
    const seenImages = new Set<string>();

    activeMarkers.forEach(r => {
        // Check if we have full image and it hasn't been added yet
        // Use a longer prefix to ensure uniqueness for different images
        const imgSignature = r.fullImage ? r.fullImage.slice(0, 2000) : null;
        
        if (r.fullImage && imgSignature && !seenImages.has(imgSignature)) { 
             seenImages.add(imgSignature);
             contextImages.push({
                 id: `context-${Date.now()}-${contextImages.length}`,
                 mime: 'image/png',
                 type: 'user_upload', // Treat as user upload so Image Specialist picks it up as init_image
                 hidden: true, 
                 dataUrl: r.fullImage,
                 width: r.originalWidth || 2048, // Ensure it's treated as large (priority over crops)
                 height: r.originalHeight || 2048
             });
        }
    });

    const finalAssets = [
        ...contextImages,
        ...assetsToUse.map(a => ({ 
          id: a.id, 
          mime: a.mime, 
          type: a.type || 'user_upload', 
          hidden: a.hidden,
          width: a.width,
          height: a.height
        })),
        ...markerAssets
    ]

    const userMsg: Message = { 
      role: 'user', 
      content: displayPrompt, 
      timestamp: new Date(),
      assets: finalAssets
    }
    setMessages(prev => [...prev, userMsg])
    
    const aiMsgId = Date.now().toString()
    const modelName = availableModels.find(m => m.id === selectedModel)?.name || "Agent"
    
    setMessages(prev => [...prev, {
        role: 'ai',
        content: "",
        timestamp: new Date(),
        id: aiMsgId,
        isStreaming: true,
        model: modelName,
        status: t('thinking'),
        steps: []
    }])

    const currentPrompt = apiPrompt // Use API prompt for backend
    setPrompt("")
    setUploadedAssets([])
    setTempModel(null)
    setIsGenerating(true)
    setTimer(0)
    
    if (messages.length === 0 && currentPrompt.trim()) {
        setChatTitle(currentPrompt.slice(0, 20))
    }

    // Init AbortController
    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      const active = canvas?.getActiveObjects() || []
      const selection = active.map((o: any)=>({ id: o.customId || null, bbox: o.getBoundingRect(true,true), type: o.type }))

      // Prepare history with replaced markers
      const apiMessages = [...messages, userMsg].map(m => {
          let content = m.content;
          // Apply replacement if it's a user message containing markers
          if (m.role === 'user' && content.includes('<marker')) {
               // We need to look up markers. 
               // For historical messages, we might not have the original identificationResults state perfectly synced if markers were deleted.
               // However, `identificationResults` holds CURRENT markers. 
               // Historical markers might just be displayed as text if ID not found?
               // Ideally we should replace with what we know.
               // For the CURRENT message (userMsg), we know activeMarkers.
               if (m === userMsg) {
                   content = replaceMarkers(content);
               } else {
                   // For old messages, try to replace with current active markers if IDs match
                   // This is imperfect but better than raw tags.
                   // A robust solution would store the label in the message metadata.
                   // For now, let's just do best effort with current active markers.
                   activeMarkers.forEach(marker => {
                        const tag = `<marker id="${marker.id}"/>`;
                        content = content.replace(new RegExp(tag, 'g'), marker.label || 'Object');
                   });
               }
          }
          return {
              role: m.role === 'ai' ? 'assistant' : 'user',
              content: content
          };
      })

      // Get token from storage
      const token = localStorage.getItem('auth-storage')
        ? JSON.parse(localStorage.getItem('auth-storage')!).state.token
        : null;

      const headers: any = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const resp = await fetch(`${API_BASE_URL}/agents/run`, { 
        method:'POST', 
        headers: headers,  
        body: JSON.stringify({ 
          prompt: currentPrompt,
          session_id: sessionId,
          messages: apiMessages,
          mode: genMode,
          model: tempModel ? tempModel.id : (autoModel ? "auto" : selectedModel), 
          assets: userMsg.assets, 
          language: lang,
          context: { 
            selection, 
            page: { width: canvas?.getWidth(), height: canvas?.getHeight() },
            // Add identification markers to context
            markers: (identificationResults || []).map(r => ({
                id: r.id,
                label: r.label,
                status: r.status
            }))
          } 
        }),
        signal: controller.signal
      })

      if (!resp.ok) throw new Error('Generation failed')
      
      const reader = resp.body?.getReader()
      const decoder = new TextDecoder()
      
      if (!reader) return

      let aiContent = ""
      let generatedAssets: any[] = []
      let buffer = ""

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        
        const chunk = decoder.decode(value, { stream: true })
        buffer += chunk
        
        const events = buffer.split('\n\n')
        buffer = events.pop() || ""
        
        for (const event of events) {
            const lines = event.split('\n')
            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const dataStr = line.slice(6)
                    if (dataStr.trim() === '[DONE]') break
                    
                    try {
                        const data = JSON.parse(dataStr)
                        
                        if (data.content) {
                            aiContent += data.content
                        }
                        
                        if (data.explanation) {
                            const isImageSuccess = data.node === 'image_specialist' && data.assets && data.assets.length > 0
                            
                            if (!isImageSuccess) {
                                if (aiContent && aiContent !== data.explanation) {
                                    if (!aiContent.endsWith(data.explanation)) {
                                        aiContent += "\n\n" + data.explanation
                                    }
                                } else if (!aiContent) {
                                    aiContent = data.explanation
                                }
                            }
                        }
                        
                        if (data.assets && Array.isArray(data.assets)) {
                            generatedAssets = data.assets
                        }
    
                        setMessages(prev => prev.map(m => {
                            if (m.id === aiMsgId) {
                                if (data.task_id) {
                                    return {
                                        ...m,
                                        taskId: data.task_id,
                                        taskStatus: 'pending',
                                        status: t('generating') + '...',
                                        content: data.summary || aiContent,
                                        assets: generatedAssets,
                                        steps: m.steps || [],
                                        logs: m.logs || [],
                                        agentType: m.agentType,
                                        quantity: data.generation_params?.quantity || 1
                                    }
                                }
    
                                const newSteps = [...(m.steps || [])]
                                if (data.node || data.explanation) {
                                    const stepContent = data.explanation || `${t('using')} ${data.node}`
                                    if (!newSteps.includes(stepContent)) {
                                        newSteps.push(stepContent)
                                    }
                                }
                                
                                let newLogs = m.logs || []
                                if (data.logs && Array.isArray(data.logs)) {
                                    newLogs = [...newLogs, ...data.logs]
                                }
                                
                                const isImageAgent = data.node === 'image_specialist' || (m.agentType === 'image_specialist' && data.node === 'tools')
                                let statusMsg = m.status
                                let nextAgentType = data.node ? data.node : m.agentType
                                
                                if (data.node) {
                                    if (isImageAgent) {
                                        statusMsg = `${t('using')} ${modelName} ${t('generating')}...`
                                    } else if (data.node === 'supervisor' || data.node === 'planner') {
                                        statusMsg = t('thinking')
                                        
                                        if (data.logs && Array.isArray(data.logs)) {
                                            const lastLog = data.logs[data.logs.length - 1]
                                            if (lastLog && lastLog.next_agent === 'image_specialist') {
                                                statusMsg = `${t('using')} ${modelName} ${t('generating')}...`
                                                nextAgentType = 'image_specialist'
                                            }
                                        }
                                    } else {
                                        statusMsg = `${t('using')} ${data.node}`
                                    }
                                }
                                
                                if (data.progress_info) {
                                    statusMsg = data.progress_info
                                }
    
                                return {
                                    ...m,
                                    content: aiContent,
                                    assets: generatedAssets,
                                    status: statusMsg,
                                    steps: newSteps,
                                    logs: newLogs,
                                    agentType: nextAgentType
                                }
                            }
                            return m
                        }))
    
                        if (data.operations) {
                            data.operations.forEach((op: any) => {
                                applyOperation(canvas, op)
                            })
                        }
    
                    } catch (e) {
                        console.error("Parse error", e)
                    }
                }
            }
        }
      }

    } catch (e: any) {
      if (e.name === 'AbortError') {
          console.log('Generation aborted')
          return
      }
      console.error(e)
      setMessages(prev => prev.map(m => m.id === aiMsgId ? { ...m, content: "Sorry, I encountered an error." } : m))
    } finally {
      setIsGenerating(false)
      abortControllerRef.current = null
      setMessages(prev => prev.map(m => m.id === aiMsgId ? { 
          ...m, 
          isStreaming: false, 
          status: m.taskStatus === 'pending' ? m.status : t('completed') 
      } : m))
      // Refresh balance
      api.billing.getBalance().then(res => setBalance(res.balance)).catch(console.error)
    }
  }

  // Handle incoming params from Home page
  useEffect(() => {
      const pPrompt = searchParams.get('prompt')
      const pAssets = searchParams.get('assets')
      const pModel = searchParams.get('model')
      const pMode = searchParams.get('mode')
      
      if (pPrompt || pAssets) {
          let assets: any[] = []
          if (pAssets) {
              try {
                  assets = JSON.parse(pAssets)
              } catch (e) {
                  console.error("Failed to parse assets", e)
              }
          }
          
          if (pMode && (pMode === 'agent' || pMode === 'image' || pMode === 'video')) {
              setGenMode(pMode)
          }
          
          if (pModel) {
              setSelectedModel(pModel)
          }

          // If we have content, trigger generation
          if ((pPrompt || assets.length > 0) && !isGenerating) {
              // Wait for initial load? Or just go?
              // If canvas is not loaded yet, it might be an issue if generation adds objects.
              // But `handleSend` checks `canvas` inside. 
              // We should probably wait until `isLoaded` is true.
          }
          
          // This effect might run multiple times.
          // We should consume the params.
      }
  }, [searchParams])
  
  // Handle incoming params Trigger (Separated to wait for isLoaded)
  useEffect(() => {
      if (!isLoaded) return;

      const pPrompt = searchParams.get('prompt')
      const pAssets = searchParams.get('assets')
      
      // Only trigger if we haven't yet (check message length?)
      // But we might want to add to existing project.
      // Let's check if we already have messages matching this prompt to avoid dupes?
      // Or just rely on cleaning the URL.

      if ((pPrompt || pAssets) && messages.length === 0) { // Only on fresh load/first time
          let assets: any[] = []
          if (pAssets) {
              try {
                  assets = JSON.parse(pAssets)
              } catch (e) {}
          }
          
          handleSend(assets, pPrompt || "")
          
          // Clean URL
          const params = new URLSearchParams(searchParams.toString())
          params.delete('prompt')
          params.delete('assets')
          params.delete('model')
          params.delete('mode')
          router.replace(`/canvas?${params.toString()}`)
      }
  }, [isLoaded, searchParams, messages.length])

  // Poll for pending tasks
  const isPollingRef = useRef(false);
  useEffect(() => {
    const pendingTasks = messages
        .filter(m => m.taskId && m.taskStatus === 'pending')
        .map(m => m.taskId as string);

    if (pendingTasks.length === 0) return;

    const interval = setInterval(async () => {
        if (isPollingRef.current) return;
        isPollingRef.current = true;

        try {
            const res = await api.agent.getTasks(pendingTasks);
            if (res.tasks && Array.isArray(res.tasks)) {
                setMessages(prev => {
                    const hasChanges = prev.some(m => {
                         const taskUpdate = res.tasks.find((t: any) => t.task_id === m.taskId);
                         return taskUpdate && taskUpdate.status !== 'pending' && taskUpdate.status !== 'processing' && m.taskStatus === 'pending';
                    });
                    
                    if (!hasChanges) return prev;

                    return prev.map(m => {
                        const taskUpdate = res.tasks.find((t: any) => t.task_id === m.taskId);
                        if (taskUpdate && m.taskId && m.taskStatus === 'pending') {
                            // Task completed or failed
                            if (taskUpdate.status === 'completed') {
                                // Parse result to update content/assets
                                let newContent = m.content;
                                let newAssets = m.assets;
                                
                                if (taskUpdate.result) {
                                    try {
                                        const resultData = typeof taskUpdate.result === 'string' 
                                            ? JSON.parse(taskUpdate.result) 
                                            : taskUpdate.result;
                                        
                                        if (resultData.messages && resultData.messages.length > 0) {
                                             newContent = resultData.messages[0].content;
                                        }
                                        if (resultData.assets) {
                                            newAssets = resultData.assets;
                                        }
                                    } catch (e) {
                                        if (typeof taskUpdate.result === 'string') {
                                            newContent = taskUpdate.result;
                                        }
                                    }
                                }

                                return {
                                    ...m,
                                    taskStatus: 'completed',
                                    status: t('completed'),
                                    content: newContent,
                                    assets: newAssets,
                                    isStreaming: false
                                };
                            } else if (taskUpdate.status === 'failed') {
                                return {
                                    ...m,
                                    taskStatus: 'failed',
                                    status: 'Failed: ' + (taskUpdate.error || 'Unknown error'),
                                    isStreaming: false
                                };
                            }
                        }
                        return m;
                    })
                });
            }
        } catch (e) {
            console.error("Polling error", e);
        } finally {
            isPollingRef.current = false;
        }
    }, 2000); 

    return () => clearInterval(interval);
  }, [messages, t]);

  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (scrollRef.current) {
      const scrollArea = scrollRef.current.querySelector('[data-radix-scroll-area-viewport]')
      if (scrollArea) scrollArea.scrollTop = scrollArea.scrollHeight
    }
  }, [messages])

  if (!isMounted) {
      return <div className="flex items-center justify-center h-screen w-screen bg-white"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>
  }

  if (!isAuthenticated && !localStorage.getItem('auth-storage')) {
      return null; // Or loading spinner while redirecting
  }
  
  if (!isLoaded) {
      return <div className="flex items-center justify-center h-screen w-screen bg-white"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>
  }

  return (
    <div className="w-screen h-screen overflow-hidden bg-background relative text-foreground font-sans">
      
      {/* Infinite Canvas Container */}
      <div className="absolute inset-0 z-0">
        <canvas ref={ref} />
      </div>

      {/* Header / Status Bar */}
      <div className="absolute top-4 left-6 z-20 flex items-center gap-3">
          <Button variant="secondary" size="sm" className="rounded-full shadow-md bg-white/90 backdrop-blur" onClick={() => router.push('/home')}>
              <ChevronDown className="rotate-90 mr-1 h-4 w-4" /> Home
          </Button>
          
          {isSaving && (
              <div className="px-3 py-1.5 rounded-full bg-white/90 backdrop-blur shadow-md text-xs font-medium text-gray-500 flex items-center gap-2">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Saving...
              </div>
          )}

          {loadError && (
              <div className="px-3 py-1.5 rounded-full bg-red-50 text-red-500 shadow-md text-xs font-medium border border-red-200">
                  {loadError}
              </div>
          )}
      </div>

      {/* Floating Toolbar (Left Center) */}
      {!isTextEditing && (
      <div className="absolute left-6 top-1/2 -translate-y-1/2 z-10 flex flex-col gap-2 p-2 bg-white rounded-2xl shadow-xl border border-gray-200">
        <Button variant={tool === 'select' ? 'secondary' : 'ghost'} size="icon" onClick={() => setTool('select')} title={t('select')} className={cn("rounded-xl", tool === 'select' ? "bg-gray-100 text-black" : "")}>
          <MousePointer2 className="h-5 w-5" />
        </Button>
        <Button variant={tool === 'hand' ? 'secondary' : 'ghost'} size="icon" onClick={() => setTool('hand')} title={t('pan')} className={cn("rounded-xl", tool === 'hand' ? "bg-gray-100 text-black" : "")}>
          <Hand className="h-5 w-5" />
        </Button>
        <Button variant={tool === 'brush' ? 'secondary' : 'ghost'} size="icon" onClick={() => setTool('brush')} title={t('brush')} className={cn("rounded-xl", tool === 'brush' ? "bg-gray-100 text-black" : "")}>
          <Brush className="h-5 w-5" />
        </Button>
        <div className="w-full h-px bg-border/50 my-1" />
        <Button variant="ghost" size="icon" onClick={addRect} title={t('rectangle')} className="rounded-xl hover:bg-black/5">
          <Square className="h-5 w-5" />
        </Button>
        <Button variant="ghost" size="icon" onClick={addEllipse} title={t('ellipse')} className="rounded-xl hover:bg-black/5">
          <Circle className="h-5 w-5" />
        </Button>
        <Button variant="ghost" size="icon" onClick={addText} title={t('text')} className="rounded-xl hover:bg-black/5">
          <Type className="h-5 w-5" />
        </Button>
        <label className="cursor-pointer">
          <Button variant="ghost" size="icon" asChild className="rounded-xl hover:bg-black/5" title={t('upload')}>
            <span>
               <Upload className="h-5 w-5" />
               <input type="file" className="hidden" onChange={e=>{ const f=e.target.files?.[0]; if (f) { uploadToCanvas(f); e.target.value='' } }} />
            </span>
          </Button>
        </label>
        <div className="w-full h-px bg-border/50 my-1" />
        <Button variant="ghost" size="icon" onClick={() => setLang(lang === 'en' ? 'zh' : 'en')} title={lang === 'en' ? 'Switch to Chinese' : '切换到英文'} className="rounded-xl hover:bg-black/5">
          <Languages className="h-5 w-5" />
        </Button>
      </div>
      )}

      {/* User Info (Bottom Left) */}
      <div className="absolute left-6 bottom-6 z-10 flex items-center gap-2">
          <Avatar className="h-8 w-8 bg-gray-100">
              <AvatarImage src="" alt={user?.username} />
              <AvatarFallback className="text-xs bg-gray-200 text-gray-500">{user?.username?.[0]?.toUpperCase() || 'U'}</AvatarFallback>
          </Avatar>
          <div className="flex items-center gap-1 text-xs font-semibold text-black">
              <Zap className="h-3.5 w-3.5 fill-black text-black" />
              <span>{balance !== null ? balance : '-'}</span>
          </div>
      </div>

      {/* Context Toolbar for Selected Image - Centered Above Object */}
    {activeObject && (activeObject.type === 'image' || activeObject.type === 'activeSelection') && !isTextEditing && editMode === 'default' && (
      <div 
          id="active-object-toolbar"
          className="absolute z-20 flex items-center gap-1 p-1.5 bg-white/95 backdrop-blur-xl rounded-xl shadow-2xl border border-black/5"
          style={{
              top: toolbarPos.top - 10,
              left: toolbarPos.left,
              transform: 'translate(-50%, -100%)'
          }}
      >
         {activeObject.type === 'activeSelection' && (
             <>
              <Button variant="default" size="sm" className="rounded-lg bg-black text-white hover:bg-gray-800 gap-2 px-3 text-xs font-medium h-9" onClick={handleMagicGenerate}>
                  <Wand2 size={14} />
                  <span>{t('magicGenerate')}</span>
              </Button>
             </>
         )}

           {activeObject.type === 'image' && (
             <>
                <Button variant="ghost" size="sm" className="rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700" onClick={addActiveToChat}>
                    <MessageSquarePlus size={16} />
                    <span>{t('addToChat')}</span>
                </Button>
                <Button variant="ghost" size="sm" className="rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700">
                    <Zap size={16} />
                    <span>{t('upscale')}</span>
                </Button>
                <Button variant="ghost" size="sm" className="rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700" onClick={handleRemoveBg}>
                    <Wand2 size={16} />
                    <span>{t('removeBg')}</span>
                </Button>
                <Button variant="ghost" size="sm" className="rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700" onClick={handleEditText}>
                    <Type size={16} />
                    <span>Edit Text</span>
                </Button>
                <Button variant="ghost" size="sm" className="rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700">
                    <Box size={16} />
                    <span>{t('mockup')}</span>
                </Button>
                <Button variant="ghost" size="sm" className="rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700" onClick={handleErase}>
                    <Eraser size={16} />
                    <span>{t('erase')}</span>
                </Button>
                <Button variant="ghost" size="sm" className="relative rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700 overflow-visible">
                    <Edit size={16} />
                    <span>{t('editElements')}</span>
                    <span className="absolute -top-1 -right-1 bg-blue-500 text-white text-[9px] px-1 rounded-full font-bold leading-3 shadow-sm border border-white">{t('new')}</span>
                </Button>
                <Button variant="ghost" size="sm" className="rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700" onClick={handleExpand}>
                    <Maximize size={16} />
                    <span>{t('expand')}</span>
                </Button>
                
                <div className="w-px h-4 bg-gray-200 mx-1" />
                
                <Button variant="ghost" size="icon" className="rounded-lg hover:bg-black/5 h-8 w-8">
                    <MoreHorizontal size={16} />
                </Button>

                <Popover>
                    <PopoverTrigger asChild>
                    <Button variant="ghost" size="sm" className="rounded-lg hover:bg-black/5 gap-2 px-3 text-xs font-medium h-9 text-gray-700">
                        <Sliders size={16} />
                        <span>{t('opacity')}</span>
                    </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-40 p-2" side="bottom">
                    <div className="flex items-center gap-2">
                        <span className="text-xs">{t('opacity')}</span>
                        <input 
                            type="range" 
                            min="0" max="1" step="0.1" 
                            defaultValue={activeObject.opacity} 
                            className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
                            onChange={(e) => {
                                activeObject.set('opacity', parseFloat(e.target.value))
                                canvas.requestRenderAll()
                            }}
                        />
                    </div>
                    </PopoverContent>
                </Popover>

                <Button variant="ghost" size="icon" className="rounded-lg hover:bg-black/5 h-8 w-8" onClick={() => {
                    const url = activeObject.toDataURL({ format: 'png' })
                    const a = document.createElement('a')
                    a.href = url
                    a.download = 'image.png'
                    a.click()
                }}>
                    <Download size={16} />
                </Button>
             </>
           )}
        </div>
      )}

      {/* Erase Mode Overlay */}
      {editMode === 'erase' && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 z-30 bg-white p-2 rounded-xl shadow-xl flex items-center gap-2 border border-gray-200">
            <span className="text-sm font-medium ml-2">{t('erase')} Mode</span>
            <div className="w-px h-4 bg-gray-200 mx-2" />
            <span className="text-xs text-gray-500">Size:</span>
            <input 
                type="range" min="5" max="100" 
                value={brushSize} 
                onChange={(e) => {
                    setBrushSize(parseInt(e.target.value));
                    if (canvas && canvas.freeDrawingBrush) {
                        canvas.freeDrawingBrush.width = parseInt(e.target.value);
                    }
                }} 
                className="w-24 h-1.5 bg-gray-200 rounded-lg appearance-none cursor-pointer"
            />
            <Button size="sm" onClick={applyErase} disabled={isGenerating}>
                {isGenerating ? <Loader2 className="animate-spin h-4 w-4 mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
                Apply
            </Button>
            <Button size="sm" variant="ghost" onClick={cancelEdit}>Cancel</Button>
        </div>
      )}

      {/* Expand Mode Overlay */}
      {editMode === 'expand' && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 z-30 bg-white p-2 rounded-xl shadow-xl flex items-center gap-2 border border-gray-200">
             <span className="text-sm font-medium ml-2">{t('expand')} Mode</span>
             <span className="text-xs text-gray-500">Resize the blue frame</span>
             <Button size="sm" onClick={applyExpand} disabled={isGenerating}>
                {isGenerating ? <Loader2 className="animate-spin h-4 w-4 mr-2" /> : <Wand2 className="h-4 w-4 mr-2" />}
                Generate
            </Button>
            <Button size="sm" variant="ghost" onClick={cancelEdit}>Cancel</Button>
        </div>
      )}

      {/* Agent Sidebar Toggle (when closed) */}
      {!isSidebarOpen && (
        <Button 
            className="absolute right-4 top-4 z-20 shadow-xl rounded-2xl w-14 h-14 bg-black text-white hover:bg-gray-800 hover:scale-105 transition-all" 
            onClick={() => setIsSidebarOpen(true)}
        >
            <Bot size={28} />
        </Button>
      )}

      {/* Agent Sidebar (Right) */}
      <div className={cn(
          "absolute right-2 top-2 bottom-2 bg-white shadow-2xl border border-gray-200 rounded-2xl transition-all duration-500 z-20 flex flex-col overflow-hidden",
          isSidebarOpen ? "translate-x-0 opacity-100" : "translate-x-[120%] opacity-0"
      )} style={{ width: isSidebarOpen ? sidebarWidth : 0 }}>
        
        {/* Resizer Handle */}
        <div 
            className="absolute left-0 top-0 bottom-0 w-4 cursor-ew-resize z-50 transition-colors flex items-center justify-center group"
            onMouseDown={(e) => { e.preventDefault(); setIsResizing(true) }}
        >
            {/* Removed visible handle */}
        </div>

        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-gray-100 bg-white">
            <div className="flex-1 min-w-0 mr-2">
                 <div className="font-medium text-base truncate pl-2">{chatTitle || t('agentTitle')}</div>
            </div>
            
            <div className="flex items-center gap-1">
                {/* New Chat */}
                <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground" onClick={() => {
                    setMessages([])
                    setChatTitle("")
                    setTimer(0)
                    setSessionId(Date.now().toString())
                }} title={t('newChat')}>
                    <PlusCircle size={18} />
                </Button>

                {/* History Popover */}
                <Popover>
                    <PopoverTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground" title={t('history')}>
                            <History size={18} />
                        </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-64 p-3" align="end">
                        <div className="font-medium mb-2 text-sm">{t('chatHistory')}</div>
                        <div className="relative mb-2">
                            <Search className="absolute left-2 top-1.5 h-3.5 w-3.5 text-muted-foreground" />
                            <input className="w-full text-xs pl-8 pr-2 py-1.5 bg-muted rounded-md border-none focus:outline-none placeholder:text-muted-foreground/70" placeholder={t('search')} />
                        </div>
                        <div className="space-y-1 max-h-[200px] overflow-y-auto">
                            {chatHistory.length === 0 ? (
                                <div className="text-center py-4 text-muted-foreground text-xs">{t('noFiles')}</div>
                            ) : (
                                chatHistory.map((session) => (
                                    <div 
                                        key={session.id} 
                                        className="flex items-center justify-between p-2 hover:bg-muted rounded-md cursor-pointer group"
                                        onClick={() => {
                                            setSessionId(session.id)
                                            setChatTitle(session.title)
                                            setMessages(session.messages)
                                        }}
                                    >
                                        <div className="flex flex-col min-w-0">
                                            <span className="text-sm font-medium truncate">{session.title}</span>
                                            <span className="text-xs text-muted-foreground">{new Date(session.timestamp).toLocaleDateString()}</span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </PopoverContent>
                </Popover>

                <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground" onClick={() => setIsSidebarOpen(false)}>
                    <PanelRightClose size={18} />
                </Button>
            </div>
        </div>

        {/* Messages Area */}
        <ScrollArea className="flex-1 p-4" ref={scrollRef}>
           {messages.length === 0 ? (
               <div className="h-full flex flex-col items-center justify-center text-center text-muted-foreground space-y-4 mt-10">
                   <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center">
                       <Bot className="w-8 h-8 text-gray-400" />
                   </div>
                   <div>
                       <h3 className="font-medium text-foreground mb-1">{t('agentSubtitle')}</h3>
                       <p className="text-sm max-w-[200px]">{t('welcome')}</p>
                   </div>
               </div>
           ) : (
               <div className="space-y-6">
                   {messages.map((msg, i) => (
                       <div key={i} className={cn("flex flex-col w-full mb-6", msg.role === 'user' ? "items-end" : "items-start")}>
                           
                           {/* User Message */}
                           {msg.role === 'user' && (
                               <>
                                   <div className="text-[10px] text-gray-400 mb-1 px-1">
                                       {new Date(msg.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                   </div>
                                   <div className="bg-gray-50 text-black rounded-2xl rounded-tr-none px-4 py-3 text-sm max-w-[85%] leading-relaxed">
                                       {(() => {
                                            const parts = msg.content.split(/(<marker id="[^"]+"\/>)/g);
                                            return parts.map((part, i) => {
                                                 const match = part.match(/<marker id="([^"]+)"\/>/);
                                                 if (match) {
                                                     const id = parseInt(match[1]);
                                                     // Try to find in current active markers OR in message assets (for history)
                                                     const result = identificationResults?.find(r => r.id === id) 
                                                         || (msg.assets && msg.assets.find((a: any) => a.markerId === id));

                                                     if (result) {
                                                         const thumbnail = result.thumbnail || result.dataUrl;
                                                         const label = result.label;
                                                         const badgeId = result.markerId || result.id; 

                                                         return (
                                                             <span key={i} className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-1 rounded-md text-xs font-medium select-none align-middle border bg-blue-100 text-blue-800 border-blue-200">
                                                                 {thumbnail && (
                                                                     <img src={thumbnail} className="w-3.5 h-3.5 rounded-sm object-cover inline-block mr-1" alt="" />
                                                                 )}
                                                                 <span className="font-bold mr-1 bg-blue-600 text-white rounded-full w-3.5 h-3.5 inline-flex items-center justify-center text-[9px]">{badgeId}</span>
                                                                 <span className="truncate max-w-[80px]">{label || 'Object'}</span>
                                                             </span>
                                                         );
                                                     }
                                                 }
                                                 return <span key={i}>{part}</span>;
                                             });
                                       })()}
                                   </div>
                                   {msg.assets && msg.assets.length > 0 && (
                                        <div className="flex flex-wrap justify-end gap-2 mt-2 max-w-[85%]">
                                            {msg.assets.filter((a: any) => !a.hidden).map((a: any, idx: number) => (
                                                <div 
                                                    key={idx} 
                                                    className="w-16 h-16 rounded-lg overflow-hidden border border-gray-200 bg-white cursor-pointer hover:ring-2 ring-black/5 transition-all"
                                                    onClick={() => setViewImage(a.url || a.dataUrl || `${API_BASE_URL}/assets/${a.id}`)}
                                                >
                                                    <img 
                                                        src={a.url || a.dataUrl || `${API_BASE_URL}/assets/${a.id}`} 
                                                        className="object-cover w-full h-full" 
                                                        alt="user asset" 
                                                    />
                                                </div>
                                            ))}
                                        </div>
                                   )}
                               </>
                           )}

                           {/* AI Message Stream */}
                           {msg.role === 'ai' && (
                               <div className="w-full max-w-full pr-2">
                                   {/* Timestamp */}
                                   <div className="text-[10px] text-gray-400 mb-2">
                                       {new Date(msg.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                   </div>

                                   {/* Generating Animation (Placeholder) */}
                                   {msg.taskId && (!msg.assets || msg.assets.length === 0) && (
                                       <div className="flex flex-wrap gap-2 mb-4">
                                            {Array.from({ length: msg.quantity || 1 }).map((_, i) => (
                                                <div key={i} className="w-full aspect-square max-w-[300px] bg-gray-50 rounded-xl flex flex-col items-center justify-center animate-pulse border border-gray-100">
                                                    <div className="w-12 h-12 bg-gray-200 rounded-full flex items-center justify-center mb-3 animate-bounce">
                                                        <ImageIcon className="w-6 h-6 text-gray-400" />
                                                    </div>
                                                    <span className="text-xs text-gray-400 font-medium">{t('generating')}...</span>
                                                </div>
                                            ))}
                                       </div>
                                   )}

                                   {/* Text Content (Summary) - Displayed BELOW placeholder */}
                                   <div className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap mb-2">
                                       {msg.content}
                                   </div>

                                   {/* Assets (Generated Result) */}
                                   {msg.assets && msg.assets.length > 0 && (
                                       <div className="mt-2 mb-4">
                                           <div className="font-bold text-gray-900 text-sm mb-2">{t('generatedResults')}</div>
                                           <div className="flex flex-col gap-3">
                                               {msg.assets.map((a: any, idx: number) => {
                                                  const url = a.url || a.dataUrl || `${API_BASE_URL}/assets/${a.id}`;
                                                  const isVideo = a.type === 'video' || url.match(/\.(mp4|webm|mov)$/i);
                                                  
                                                  return !a.hidden && (
                                                    <div key={idx} className="relative w-full rounded-xl overflow-hidden border border-gray-100 shadow-sm group bg-gray-50">
                                                        {isVideo ? (
                                                            <video 
                                                                src={url} 
                                                                controls 
                                                                className="w-full h-auto object-contain max-h-[400px]" 
                                                            />
                                                        ) : (
                                                            <img 
                                                               src={url} 
                                                               className="w-full h-auto object-contain max-h-[400px]" 
                                                               alt="generated asset" 
                                                            />
                                                        )}
                                                        {/* Hover Actions */}
                                                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-all flex items-center justify-center opacity-0 group-hover:opacity-100 gap-2 pointer-events-none group-hover:pointer-events-auto">
                                                            <Button size="sm" variant="secondary" className="h-8 text-xs shadow-sm" onClick={() => {
                                                                const fab = (window as any).fabric;
                                                                if (canvas && fab) {
                                                                    if (isVideo) {
                                                                        const videoEl = document.createElement('video');
                                                                        videoEl.src = url;
                                                                        videoEl.crossOrigin = 'anonymous';
                                                                        videoEl.muted = true; // Auto-play usually requires muted
                                                                        videoEl.load();
                                                                        
                                                                        videoEl.addEventListener('loadeddata', () => {
                                                                            const videoImg = new fab.Image(videoEl, {
                                                                                left: 0, top: 0, originX: 'center', originY: 'center',
                                                                                objectCaching: false
                                                                            });
                                                                            
                                                                            const center = canvas.getVpCenter();
                                                                            videoImg.set({ left: center.x, top: center.y });
                                                                            
                                                                            if (videoImg.width > 500) videoImg.scaleToWidth(500);
                                                                            videoImg.set('customId', 'asset-' + Math.random().toString(36).slice(2, 8));
                                                                            
                                                                            canvas.add(videoImg);
                                                                            canvas.setActiveObject(videoImg);
                                                                            
                                                                            // Fabric render loop needs to run for video
                                                                            const renderLoop = () => {
                                                                                canvas.requestRenderAll();
                                                                                fab.util.requestAnimFrame(renderLoop);
                                                                            };
                                                                            fab.util.requestAnimFrame(renderLoop);
                                                                        });
                                                                    } else {
                                                                        fab.Image.fromURL(url, (img: any) => {
                                                                            if (!img) return;
                                                                            const center = canvas.getVpCenter();
                                                                            img.set({ left: center.x, top: center.y, originX: 'center', originY: 'center' });
                                                                            if (img.width > 500) img.scaleToWidth(500);
                                                                            img.set('customId', 'asset-' + Math.random().toString(36).slice(2, 8));
                                                                            canvas.add(img);
                                                                            canvas.setActiveObject(img);
                                                                            canvas.requestRenderAll();
                                                                        }, { crossOrigin: 'anonymous' });
                                                                    }
                                                                }
                                                            }}>
                                                                {t('addToCanvas')}
                                                            </Button>
                                                            {!isVideo && (
                                                                <Button size="sm" variant="secondary" className="h-8 text-xs shadow-sm" onClick={() => setViewImage(url)}>
                                                                    {t('expand')}
                                                                </Button>
                                                            )}
                                                        </div>
                                                    </div>
                                                  )
                                              })}
                                           </div>

                                           {/* Model Info */}
                                           {msg.model && (
                                               <div className="flex items-center gap-1.5 text-xs text-gray-500 mt-2 mb-1">
                                                   <Bot size={12} />
                                                   <span>{msg.model}</span>
                                               </div>
                                           )}
                                           
                                            {/* Post-generation Text - Removed as per user request */}
                                            {/* <div className="text-sm text-gray-800 mt-3">
                                                {t('generatedSuccessDescription')}
                                            </div> */}
                                       </div>
                                   )}

                                   {/* Status & Steps */}
                                   <div className="mt-4">
                                       {(msg.isStreaming || (msg.status && msg.status !== t('completed'))) && (
                                           <div className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
                                               {msg.isStreaming && <Loader2 className="w-3 h-3 animate-spin" />}
                                               <span>{msg.status}</span>
                                               {msg.duration && <span>({msg.duration})</span>}
                                           </div>
                                       )}
                                       
                                  </div>
                              </div>
                           )}
                       </div>
                   ))}
               </div>
           )}
        </ScrollArea>

        {/* Input Area */}
        <div className="p-4 border-t bg-white/50 backdrop-blur-sm">
            <ChatInput 
                prompt={prompt}
                setPrompt={setPrompt}
                isGenerating={isGenerating}
                onStop={handleStop}
                onSend={() => handleSend()}
                uploadedAssets={uploadedAssets}
                setUploadedAssets={setUploadedAssets}
                availableModels={availableModels}
                selectedModel={selectedModel}
                setSelectedModel={setSelectedModel}
                autoModel={autoModel}
                setAutoModel={setAutoModel}
                genMode={genMode}
                setGenMode={setGenMode}
                tempModel={tempModel}
                setTempModel={setTempModel}
                onUploadImage={uploadImage}
                identificationResults={identificationResults || []}
                setIdentificationResults={setIdentificationResults as any}
                selectedMarkerId={selectedMarkerId}
                onMarkerClick={handleMarkerClick}
                onMarkerDelete={handleMarkerDelete}
                highlightMarkerId={selectedMarkerId}
                flyAnimation={flyAnimation}
                t={t}
            />
        </div>

      </div>

      <Dialog open={!!viewImage} onOpenChange={(o) => !o && setViewImage(null)}>
        <DialogContent className="max-w-3xl p-0 overflow-hidden bg-transparent border-none shadow-none">
            <DialogTitle className="sr-only">Media Preview</DialogTitle>
            {viewImage && (
                viewImage.match(/\.(mp4|webm|mov)$/i) ? (
                    <video src={viewImage} controls className="w-full h-auto max-h-[80vh] object-contain rounded-lg" />
                ) : (
                    <img src={viewImage} className="w-full h-auto max-h-[80vh] object-contain rounded-lg" alt="preview" />
                )
            )}
        </DialogContent>
      </Dialog>

      {/* Text Editing Overlay (Inline) */}
      {isTextEditing && (
          <div 
              className="absolute z-20 flex flex-col bg-white/95 backdrop-blur-xl rounded-xl shadow-2xl border border-black/5 animate-in slide-in-from-left-2 fade-in duration-200"
              onWheelCapture={(e) => e.stopPropagation()}
              onTouchMoveCapture={(e) => e.stopPropagation()}
              style={{
                  top: editorPos.top,
                  left: editorPos.left + 20,
                  width: 300,
                  height: 400
              }}
          >
             <div className="flex items-center justify-between p-3 border-b border-gray-100">
                <span className="font-medium text-sm text-gray-700">Edit Text</span>
                <Button variant="ghost" size="icon" className="h-6 w-6 rounded-lg hover:bg-black/5" onClick={() => setIsTextEditing(false)}>
                    <X size={14} />
                </Button>
             </div>

             <ScrollArea className="flex-1 min-h-0">
                 <div className="space-y-3 p-3">
                    {textEditResults.length === 0 ? (
                        <div className="flex items-center justify-center py-8 text-gray-400 gap-2">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span className="text-xs">Detecting text...</span>
                        </div>
                    ) : (
                        textEditResults.map((item, idx) => (
                            <div key={idx} className="p-2.5 bg-white border border-gray-200 rounded-lg hover:border-blue-300 transition-colors shadow-sm">
                                <div className="text-[10px] text-gray-400 mb-1.5 flex justify-between items-center">
                                    <span className="font-medium uppercase tracking-wider">Text #{idx + 1}</span>
                                    {item.isModified && (
                                        <Button variant="ghost" size="sm" className="h-4 px-1.5 text-[10px] text-blue-500 hover:text-blue-600 hover:bg-blue-50" onClick={() => {
                                            const newResults = [...textEditResults];
                                            newResults[idx].text = newResults[idx].originalText;
                                            newResults[idx].isModified = false;
                                            setTextEditResults(newResults);
                                        }}>Reset</Button>
                                    )}
                                </div>
                                <Textarea 
                                    value={item.text}
                                    onChange={(e) => {
                                        const newResults = [...textEditResults];
                                        newResults[idx].text = e.target.value;
                                        newResults[idx].isModified = e.target.value !== newResults[idx].originalText;
                                        setTextEditResults(newResults);
                                    }}
                                    className={cn("text-xs min-h-[50px] resize-none bg-gray-50 focus:bg-white transition-colors", item.isModified ? "border-blue-500 ring-1 ring-blue-100" : "")}
                                    placeholder="Enter text..."
                                />
                            </div>
                        ))
                    )}
                 </div>
             </ScrollArea>
             
             <div className="p-3 border-t border-gray-100 bg-gray-50/50 flex justify-end gap-2">
                 <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setIsTextEditing(false)}>Cancel</Button>
                 <Button size="sm" className="h-8 text-xs bg-black hover:bg-gray-800 text-white shadow-sm" onClick={applyTextEdits} disabled={isGenerating || textEditResults.length === 0 || textEditResults.every(t => !t.isModified)}>
                     {isGenerating ? (
                         <>
                             <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                             Generating
                         </>
                     ) : (
                         "Apply"
                     )}
                 </Button>
             </div>
          </div>
      )}

      {debugInfo && (
        <Dialog open={true} onOpenChange={() => setDebugInfo(null)}>
          <DialogContent className="max-w-[90vw] w-full h-[90vh] overflow-auto">
            <DialogTitle>Debug: Erase Mask Alignment</DialogTitle>
            <div className="grid grid-cols-3 gap-4">
              <div>
                <h3 className="font-bold mb-2">Original Image Sent</h3>
                <div className="border border-red-500 bg-[url('/checkerboard.png')]">
                   <img src={debugInfo.image} className="w-full" />
                </div>
              </div>
              <div>
                <h3 className="font-bold mb-2">Mask Sent (White=Erase)</h3>
                <div className="border border-blue-500 bg-gray-200">
                   <img src={debugInfo.mask} className="w-full" />
                </div>
              </div>
              <div>
                <h3 className="font-bold mb-2">Overlay Check</h3>
                <div className="relative border border-green-500">
                   <img src={debugInfo.image} className="w-full" />
                   <img src={debugInfo.mask} className="absolute top-0 left-0 w-full opacity-50 mix-blend-screen" />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <Button onClick={() => setDebugInfo(null)}>Close & Continue</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
