'use client'

import { useState, useRef, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { 
  Image as ImageIcon, Box, Bot, Paperclip, AtSign, 
  Square, X, CheckCircle2, ArrowUp, Loader2,
  Grid2X2, Circle, MousePointer2, Globe, Sparkles
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { API_BASE_URL } from '@/lib/api'

// Model icon from lobehub CDN
const ModelIcon = ({ provider, size = 16 }: { provider?: string, size?: number }) => {
  const iconMap: Record<string, string> = {
    'openai': 'openai',
    'anthropic': 'anthropic', 
    'google': 'google',
    'midjourney': 'midjourney',
    'stability': 'stability',
    'replicate': 'replicate',
    'huggingface': 'huggingface',
    'default': 'openai'
  }
  const iconSlug = iconMap[provider?.toLowerCase() || 'default'] || 'openai'
  return (
    <img 
      src={`https://registry.npmmirror.com/@lobehub/icons-static-png/latest/files/dark/${iconSlug}.png`}
      alt={provider || 'model'}
      width={size}
      height={size}
      className="rounded-sm"
    />
  )
}

interface Model {
  id: string
  name: string
  description: string
  type: 'image' | 'video' | '3d' | 'text'
  provider: string
  configured: boolean
}

interface ChatInputProps {
  prompt: string
  setPrompt: (value: string) => void
  isGenerating: boolean
  onStop: () => void
  onSend: () => void
  uploadedAssets: any[]
  setUploadedAssets: React.Dispatch<React.SetStateAction<any[]>>
  availableModels: Model[]
  selectedModel: string
  setSelectedModel: (id: string) => void
  autoModel: boolean
  setAutoModel: (value: boolean) => void
  genMode: 'agent' | 'image' | 'video'
  setGenMode: (mode: 'agent' | 'image' | 'video') => void
  tempModel: Model | null
  setTempModel: (model: Model | null) => void
  onUploadImage: (file: File) => void
  identificationResults?: {
    id: number
    status: 'loading' | 'success' | 'error'
    label?: string
    thumbnail?: string
    suggestions?: any[]
  }[]
  setIdentificationResults?: React.Dispatch<React.SetStateAction<any[]>>
  selectedMarkerId?: number | null
  onMarkerClick?: (id: number) => void
  onMarkerDelete?: (id: number) => void
  highlightMarkerId?: number | null
  flyAnimation?: { id: number, startX: number, startY: number, thumbnail?: string } | null
  t: (key: string) => string
}

function FlyingMarker({ startX, startY, endX, endY, thumbnail, onComplete }: { startX: number, startY: number, endX: number, endY: number, thumbnail?: string, onComplete: () => void }) {
    const [style, setStyle] = useState<React.CSSProperties>({
        position: 'fixed',
        top: startY,
        left: startX,
        width: '40px',
        height: '40px',
        opacity: 1,
        transform: 'scale(1)',
        transition: 'all 0.8s cubic-bezier(0.2, 0.8, 0.2, 1)',
        zIndex: 9999,
        pointerEvents: 'none',
        borderRadius: '50%',
        border: '2px solid white',
        boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
        objectFit: 'cover',
        backgroundColor: 'white'
    })

    const onCompleteRef = useRef(onComplete)
    useEffect(() => { onCompleteRef.current = onComplete }, [onComplete])

    useEffect(() => {
        // Trigger animation next frame
        requestAnimationFrame(() => {
            setStyle(prev => ({
                ...prev,
                top: endY,
                left: endX,
                width: '10px',
                height: '10px',
                opacity: 0,
                transform: 'scale(0.2)'
            }))
        })
        
        const timer = setTimeout(() => onCompleteRef.current(), 800)
        return () => clearTimeout(timer)
    }, [endX, endY])

    return thumbnail ? <img src={thumbnail} style={style} alt="" /> : <div style={{...style, backgroundColor: '#3b82f6'}} />
}

export function ChatInput({
  prompt,
  setPrompt,
  isGenerating,
  onStop,
  onSend,
  uploadedAssets,
  setUploadedAssets,
  availableModels,
  selectedModel,
  setSelectedModel,
  autoModel,
  setAutoModel,
  genMode,
  setGenMode,
  tempModel,
  setTempModel,
  onUploadImage,
  identificationResults,
  setIdentificationResults,
  selectedMarkerId,
  onMarkerClick,
  onMarkerDelete,
  highlightMarkerId,
  flyAnimation,
  t
}: ChatInputProps) {
  const [isGenModeOpen, setIsGenModeOpen] = useState(false)
  const [isModelOpen, setIsModelOpen] = useState(false)
  const [activeTab, setActiveTab] = useState("image")
  const [isAtMenuOpen, setIsAtMenuOpen] = useState(false)
  const [atFilter, setAtFilter] = useState("")
  const [viewImage, setViewImage] = useState<string | null>(null)
  const [webSearchEnabled, setWebSearchEnabled] = useState(false)
  
  // Marker Popover State
  const [markerPopover, setMarkerPopover] = useState<{id: number, rect: DOMRect, label: string, thumbnail?: string, suggestions?: any[]} | null>(null)
  
  // Animation State
  const [flyingMarkers, setFlyingMarkers] = useState<Array<{id: number, startX: number, startY: number, endX: number, endY: number, thumbnail?: string, key: string}>>([])
  
  const editorRef = useRef<HTMLDivElement>(null)
  const prevResultsRef = useRef<Set<number>>(new Set())

  const modelsByType = {
    image: availableModels.filter(m => m.type === 'image'),
    video: availableModels.filter(m => m.type === 'video'),
    '3d': availableModels.filter(m => m.type === '3d')
  }

  // Create marker node
  const createMarkerNode = (id: number, label: string, thumbnail?: string, status: 'loading' | 'success' | 'error' = 'success') => {
    const span = document.createElement('span')
    span.contentEditable = "false"
    span.className = cn(
        "inline-flex items-center gap-1 px-1.5 py-0.5 mx-1 rounded-md text-xs font-medium select-none align-middle border transition-colors",
        status === 'loading' ? "bg-gray-100 text-gray-500 border-gray-200" : "bg-blue-100 text-blue-800 border-blue-200"
    )
    span.setAttribute('data-type', 'marker')
    span.setAttribute('data-id', id.toString())
    span.setAttribute('data-label', label)
    span.setAttribute('data-status', status)
    
    let innerHTML = ''
    if (status === 'loading') {
         innerHTML += `<span class="w-3.5 h-3.5 mr-1 flex items-center justify-center"><svg class="animate-spin h-3 w-3 text-gray-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg></span>`
    } else if (thumbnail) {
        innerHTML += `<img src="${thumbnail}" class="w-3.5 h-3.5 rounded-sm object-cover inline-block mr-1" />`
    }
    innerHTML += `<span class="font-bold mr-1 ${status === 'loading' ? 'bg-gray-400' : 'bg-blue-600'} text-white rounded-full w-3.5 h-3.5 inline-flex items-center justify-center text-[9px]">${id}</span>`
    innerHTML += `<span class="truncate max-w-[80px]">${status === 'loading' ? 'Analyzing...' : label}</span>`
    
    span.innerHTML = innerHTML
    return span
  }

  // Serialize DOM to string
  const serializeContent = () => {
      if (!editorRef.current) return ""
      let text = ""
      const traverse = (node: Node) => {
          if (node.nodeType === Node.TEXT_NODE) {
              text += node.textContent
          } else if (node.nodeType === Node.ELEMENT_NODE) {
              const el = node as HTMLElement
              if (el.getAttribute('data-type') === 'marker') {
                  const id = el.getAttribute('data-id')
                  text += `<marker id="${id}"/>`
              } else if (el.tagName === 'BR') {
                  text += '\n'
              } else if (el.tagName === 'DIV') {
                  if (text.length > 0 && !text.endsWith('\n')) text += '\n'
                  el.childNodes.forEach(traverse)
              } else {
                  el.childNodes.forEach(traverse)
              }
          }
      }
      editorRef.current.childNodes.forEach(traverse)
      return text
  }

  // Handle Input
  const handleInput = () => {
      const text = serializeContent()
      setPrompt(text)
      
      // Detect deleted markers
      if (editorRef.current && onMarkerDelete) {
          const currentMarkerIds = new Set<string>()
          const traverse = (node: Node) => {
              if (node.nodeType === Node.ELEMENT_NODE) {
                  const el = node as HTMLElement
                  if (el.getAttribute('data-type') === 'marker') {
                      const id = el.getAttribute('data-id')
                      if (id) currentMarkerIds.add(id)
                  }
                  el.childNodes.forEach(traverse)
              }
          }
          editorRef.current.childNodes.forEach(traverse)

          // Check if any known marker is missing
          if (identificationResults) {
              identificationResults.forEach(r => {
                  if (!currentMarkerIds.has(r.id.toString()) && r.status === 'success') {
                      onMarkerDelete(r.id)
                      // Remove from local tracking so we don't auto-reinsert immediately if logic flawed
                      prevResultsRef.current.delete(r.id) 
                  }
              })
          }
      }
      
      const selection = window.getSelection()
      if (selection && selection.rangeCount > 0) {
          const range = selection.getRangeAt(0)
          if (range.startContainer.nodeType === Node.TEXT_NODE) {
              const textContent = range.startContainer.textContent || ""
              const beforeCursor = textContent.slice(0, range.startOffset)
              const lastAt = beforeCursor.lastIndexOf('@')
              
              if (lastAt !== -1) {
                  const afterAt = beforeCursor.slice(lastAt + 1)
                  if (!/[\s\n]/.test(afterAt)) {
                       setIsAtMenuOpen(true)
                       setAtFilter(afterAt)
                       return
                  }
              }
          }
      }
      
      setIsAtMenuOpen(false)
  }

  // Insert Marker
  const insertMarker = (id: number, label: string, thumbnail?: string) => {
      const selection = window.getSelection()
      if (!selection) return
      
      // Ensure focus is in editor
      if (editorRef.current && !editorRef.current.contains(selection.anchorNode)) {
          editorRef.current.focus()
          // This might append to end if focus was lost, better than nothing
      }

      // Delete the "@filter" text if we are in the menu
      if (isAtMenuOpen && selection.rangeCount > 0) {
           const range = selection.getRangeAt(0)
           if (range.startContainer.nodeType === Node.TEXT_NODE) {
               const textNode = range.startContainer
               const text = textNode.textContent || ""
               const beforeCursor = text.slice(0, range.startOffset)
               const lastAt = beforeCursor.lastIndexOf('@')
               if (lastAt !== -1) {
                   range.setStart(textNode, lastAt)
                   range.setEnd(textNode, range.startOffset)
                   range.deleteContents()
               }
           }
      }

      const markerNode = createMarkerNode(id, label, thumbnail)
      let range: Range
      if (selection.rangeCount > 0) {
          range = selection.getRangeAt(0)
      } else {
          range = document.createRange()
          if (editorRef.current) {
              range.selectNodeContents(editorRef.current)
              range.collapse(false)
          }
      }

      range.insertNode(markerNode)
      range.collapse(false)
      
      const space = document.createTextNode('\u00A0')
      range.insertNode(space)
      range.collapse(false)
      
      selection.removeAllRanges()
      selection.addRange(range)
      
      handleInput()
      setIsAtMenuOpen(false)
  }

  // Handle Enter key
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isAtMenuOpen) {
        if (e.key === 'Escape') {
            e.preventDefault()
            setIsAtMenuOpen(false)
            return
        }
        if (e.key === 'Enter') {
            e.preventDefault()
            // Select first item logic could be added here
            return
        }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        if (isAtMenuOpen) {
            setIsAtMenuOpen(false)
            return 
        }
        if (!isGenerating) onSend()
    }
  }

  // Helper to append marker to editor
  const appendMarker = (id: number, label: string, thumbnail?: string, status: 'loading' | 'success' | 'error' = 'success') => {
      if (!editorRef.current) return
      
      // Check if marker already exists to avoid duplicates
      const exists = editorRef.current.querySelector(`[data-type="marker"][data-id="${id}"]`)
      if (exists) return

      const markerNode = createMarkerNode(id, label, thumbnail, status)
      
      // Add space before if needed
      const text = editorRef.current.innerText
      if (text.length > 0 && !text.endsWith('\n') && !text.endsWith('\u00A0')) {
           editorRef.current.appendChild(document.createTextNode('\u00A0'))
      }
      
      editorRef.current.appendChild(markerNode)
      editorRef.current.appendChild(document.createTextNode('\u00A0'))
      
      // Scroll to bottom
      editorRef.current.scrollTop = editorRef.current.scrollHeight
      
      // Update state
      prevResultsRef.current.add(id)
      handleInput()
  }

  // Auto-insert new markers & Sync Deletions & Update Status
  useEffect(() => {
      // If identificationResults is null, it means it hasn't loaded yet.
      // Do nothing to avoid deleting existing markers in prompt.
      if (!identificationResults || !editorRef.current) return

      // 1. Auto-insert new markers (loading or success)
      const newMarkers = identificationResults.filter(r => 
          (r.status === 'success' || r.status === 'loading') && !prevResultsRef.current.has(r.id)
      )

      if (newMarkers.length > 0) {
          console.log("Auto-inserting markers:", newMarkers)
          newMarkers.forEach(marker => {
              appendMarker(marker.id, marker.label || `Marker ${marker.id}`, marker.thumbnail, marker.status)
          })
      }

      // 2. Update existing markers (e.g. loading -> success)
      identificationResults.forEach(r => {
          if (prevResultsRef.current.has(r.id)) {
              const el = editorRef.current?.querySelector(`[data-type="marker"][data-id="${r.id}"]`) as HTMLElement
              if (el) {
                  const currentStatus = el.getAttribute('data-status')
                  // If status changed or thumbnail changed (and is success)
                  if ((currentStatus !== r.status) || (r.status === 'success' && !el.querySelector('img') && r.thumbnail)) {
                      const newNode = createMarkerNode(r.id, r.label || "Marker", r.thumbnail, r.status)
                      el.replaceWith(newNode)
                  }
              }
          }
      })

      // 3. Remove deleted markers (Canvas -> Text sync)
      const validIds = new Set(identificationResults.map(r => r.id.toString()))
      let contentChanged = false
      const traverse = (node: Node) => {
          if (node.nodeType === Node.ELEMENT_NODE) {
              const el = node as HTMLElement
              if (el.getAttribute('data-type') === 'marker') {
                  const id = el.getAttribute('data-id')
                  if (id && !validIds.has(id)) {
                      el.remove() 
                      contentChanged = true
                      prevResultsRef.current.delete(parseInt(id))
                  }
              } else {
                  el.childNodes.forEach(traverse)
              }
          }
      }
      // Use Array.from to avoid modification during iteration issues, though remove() is usually safe-ish
      Array.from(editorRef.current.childNodes).forEach(traverse)
      
      if (contentChanged) handleInput()

  }, [identificationResults])

  // Highlight Marker Effect
  useEffect(() => {
      if (!editorRef.current) return
      const traverse = (node: Node) => {
          if (node.nodeType === Node.ELEMENT_NODE) {
              const el = node as HTMLElement
              if (el.getAttribute('data-type') === 'marker') {
                  const id = parseInt(el.getAttribute('data-id') || "0")
                  if (id === highlightMarkerId) {
                      el.classList.add('ring-2', 'ring-blue-500', 'bg-blue-200')
                  } else {
                      el.classList.remove('ring-2', 'ring-blue-500', 'bg-blue-200')
                  }
              }
              el.childNodes.forEach(traverse)
          }
      }
      editorRef.current.childNodes.forEach(traverse)
  }, [highlightMarkerId, identificationResults])

  // Animation Effect
  useEffect(() => {
      if (flyAnimation && editorRef.current) {
          const rect = editorRef.current.getBoundingClientRect()
          // Target the end of content? Or just center of input.
          // Let's target roughly where the new marker would appear (bottom right)
          setFlyingMarkers(prev => [...prev, {
              ...flyAnimation,
              key: Math.random().toString(),
              endX: rect.left + 50,
              endY: rect.top + 20
          }])
      }
  }, [flyAnimation])

  // Ensure cursor positionability (Insert ZWSP if first child is marker)
  useEffect(() => {
      if (!editorRef.current) return;
      
      const checkFirstChild = () => {
          const first = editorRef.current?.firstChild;
          if (first && first.nodeType === Node.ELEMENT_NODE && (first as HTMLElement).getAttribute('data-type') === 'marker') {
              // Insert ZWSP before
              const zwsp = document.createTextNode('\u200B');
              editorRef.current?.insertBefore(zwsp, first);
          }
      }

      const observer = new MutationObserver(checkFirstChild);
      observer.observe(editorRef.current, { childList: true });
      
      // Initial check
      checkFirstChild();
      
      return () => observer.disconnect();
  }, []);

  // Handle Editor Click (for Popover & Selection)
  const handleEditorClick = (e: React.MouseEvent) => {
      const target = e.target as HTMLElement
      const marker = target.closest('[data-type="marker"]') as HTMLElement
      if (marker) {
          const id = parseInt(marker.getAttribute('data-id') || "0")
          const label = marker.getAttribute('data-label') || ""
          const rect = marker.getBoundingClientRect()
          
          const res = identificationResults?.find(r => r.id === id)
          
          setMarkerPopover({
              id,
              rect,
              label,
              thumbnail: res?.thumbnail,
              suggestions: res?.suggestions
          })
          
          if (onMarkerClick) onMarkerClick(id)
      } else {
          setMarkerPopover(null)
      }
  }

  // Initialize content if empty and prompt has value (initial load)
  // Note: Bi-directional sync is hard with contentEditable. 
  // We assume editor is the source of truth when user is typing.
  // But if prompt is cleared from outside (e.g. after send), we need to clear editor.
  useEffect(() => {
      if (prompt === "" && editorRef.current) {
          editorRef.current.innerHTML = ""
      }
  }, [prompt])

  // Close popover on outside click
  useEffect(() => {
      const handleClickOutside = (e: MouseEvent) => {
          if (markerPopover && editorRef.current && !editorRef.current.contains(e.target as Node)) {
              setMarkerPopover(null)
          }
      }
      window.addEventListener('mousedown', handleClickOutside)
      return () => window.removeEventListener('mousedown', handleClickOutside)
  }, [markerPopover])

  // Initialize prevResultsRef from prompt content on mount/update
  useEffect(() => {
      if (editorRef.current) {
          const traverse = (node: Node) => {
              if (node.nodeType === Node.ELEMENT_NODE) {
                  const el = node as HTMLElement
                  if (el.getAttribute('data-type') === 'marker') {
                      const id = parseInt(el.getAttribute('data-id') || "0")
                      if (id) prevResultsRef.current.add(id)
                  }
                  el.childNodes.forEach(traverse)
              }
          }
          editorRef.current.childNodes.forEach(traverse)
      }
  }, [prompt]) // Re-scan when prompt is externally set (e.g. restored)

  // Combine models and markers for @ menu
  const filteredModels = availableModels.filter(m => m.configured && m.name.toLowerCase().includes(atFilter.toLowerCase()))
  const filteredMarkers = identificationResults?.filter(r => 
      r.status === 'success' && 
      ((r.label || "").toLowerCase().includes(atFilter.toLowerCase()) || r.id.toString().includes(atFilter))
  ) || []

  return (
    <>
      {/* Flying Markers */}
      {flyingMarkers.map(m => (
          <FlyingMarker 
              key={m.key}
              startX={m.startX}
              startY={m.startY}
              endX={m.endX}
              endY={m.endY}
              thumbnail={m.thumbnail}
              onComplete={() => {
                  setFlyingMarkers(prev => prev.filter(p => p.key !== m.key))
                  // Insert into editor if not exists
                  // We need to find the label from identificationResults
                  const res = identificationResults?.find(r => r.id === m.id)
                  if (res) {
                      appendMarker(m.id, res.label || `Marker ${m.id}`, res.thumbnail, res.status)
                  }
              }}
          />
      ))}
      
      {/* Marker Popover (Custom Position) */}
      {markerPopover && (
          <div 
            className="fixed z-[100] bg-white rounded-xl shadow-xl border border-gray-200 p-3 animate-in fade-in zoom-in-95 duration-200 flex flex-col gap-2 min-w-[220px]"
            style={{ 
                top: markerPopover.rect.bottom + 8, 
                left: markerPopover.rect.left 
            }}
          >
              <div className="text-sm font-medium text-gray-500">Object Marked</div>
              
              {/* Selected Display */}
              <div className="flex items-center gap-3 p-2 bg-gray-50 rounded-lg border border-gray-100">
                  {markerPopover.thumbnail ? (
                      <img src={markerPopover.thumbnail} className="w-10 h-10 rounded-md object-cover bg-white border" alt="" />
                  ) : (
                      <div className="w-10 h-10 rounded-md bg-blue-100 flex items-center justify-center text-blue-600 font-bold">
                          {markerPopover.id}
                      </div>
                  )}
                  <div className="flex flex-col min-w-0">
                      <span className="text-sm font-bold text-gray-900 truncate">{markerPopover.label}</span>
                      <span className="text-[10px] text-gray-400">ID: {markerPopover.id}</span>
                  </div>
              </div>

              {/* Suggestions Dropdown */}
              {markerPopover.suggestions && markerPopover.suggestions.length > 0 && (
                  <div className="mt-1 pt-2 border-t border-gray-100 flex flex-col gap-1 max-h-[200px] overflow-y-auto">
                      <div className="text-[10px] font-bold text-gray-400 uppercase px-2 mb-1">Available Labels</div>
                      {markerPopover.suggestions.map((s: any, i: number) => {
                           const isSelected = s.label === markerPopover.label
                           return (
                               <button
                                   key={i}
                                   className={cn(
                                       "flex items-center justify-between w-full p-2 text-sm text-left rounded-md transition-colors border border-transparent group",
                                       isSelected ? "bg-blue-50 text-blue-700 border-blue-100" : "hover:bg-gray-50 text-gray-700"
                                   )}
                                   onClick={() => {
                                       if (isSelected) return;
                                       if (!editorRef.current) return
                                       const el = editorRef.current.querySelector(`[data-type="marker"][data-id="${markerPopover.id}"]`) as HTMLElement
                                       if (el) {
                                            const newNode = createMarkerNode(markerPopover.id, s.label, markerPopover.thumbnail, 'success')
                                            el.replaceWith(newNode)
                                            setMarkerPopover(prev => prev ? {...prev, label: s.label} : null)
                                            
                                            if (setIdentificationResults) {
                                                setIdentificationResults(prev => prev.map(item => 
                                                    item.id === markerPopover.id 
                                                        ? { ...item, label: s.label } 
                                                        : item
                                                ))
                                            }

                                            handleInput()
                                       }
                                   }}
                               >
                                   <div className="flex flex-col min-w-0">
                                       <span className="font-medium truncate">{s.label}</span>
                                       <span className={cn("text-[10px] uppercase", isSelected ? "text-blue-400" : "text-gray-400")}>{s.kind}</span>
                                   </div>
                                   {isSelected && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                               </button>
                           )
                      })}
                  </div>
              )}
          </div>
      )}

    <div className="relative border border-gray-200 rounded-2xl shadow-sm bg-white focus-within:border-gray-300 transition-all overflow-hidden">
      
      {/* Top Hint Bar - 临时模型提示 */}
      {tempModel && (
        <div className="flex items-center gap-2 px-4 py-2 bg-gray-50 border-b border-gray-100">
          <ModelIcon provider={tempModel.provider} size={14} />
          <span className="text-sm text-gray-600">使用 <span className="font-medium">{tempModel.name}</span></span>
          <button 
            className="ml-auto text-gray-400 hover:text-gray-600"
            onClick={() => setTempModel(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}

      
      {/* @ Menu */}
      {isAtMenuOpen && (
          <div className="absolute bottom-full left-4 mb-2 w-64 bg-white border rounded-xl shadow-lg overflow-hidden z-50 animate-in slide-in-from-bottom-2 fade-in duration-200">
              <div className="p-2 text-xs font-medium text-muted-foreground bg-muted/30 border-b flex justify-between items-center">
                <span>Select Item</span>
                <span className="text-[10px] bg-muted px-1 rounded">ESC to close</span>
              </div>
              <div className="max-h-48 overflow-y-auto">
                  {filteredModels.length === 0 && filteredMarkers.length === 0 ? (
                      <div className="p-2 text-xs text-muted-foreground text-center">No items found</div>
                  ) : (
                      <>
                        {/* Markers Section */}
                        {filteredMarkers.length > 0 && (
                            <div className="px-2 py-1 text-[10px] font-bold text-muted-foreground uppercase tracking-wider bg-gray-50">Markers</div>
                        )}
                        {filteredMarkers.map(marker => (
                            <div 
                                key={`marker-${marker.id}`}
                                className="flex items-center gap-2 p-2 hover:bg-muted cursor-pointer text-sm"
                                onClick={() => insertMarker(marker.id, marker.label || "Marker", marker.thumbnail)}
                            >
                                <span className="flex items-center justify-center w-4 h-4 rounded-full bg-blue-600 text-[10px] text-white font-bold leading-none shrink-0">
                                    {marker.id}
                                </span>
                                <span>{marker.label || `Marker ${marker.id}`}</span>
                            </div>
                        ))}

                        {/* Models Section */}
                        {filteredModels.length > 0 && (
                            <div className="px-2 py-1 text-[10px] font-bold text-muted-foreground uppercase tracking-wider bg-gray-50">Models</div>
                        )}
                        {filteredModels.map(model => (
                              <div 
                                  key={model.id}
                                  className="flex items-center gap-2 p-2 hover:bg-muted cursor-pointer text-sm"
                                  onClick={() => {
                                      setTempModel(model)
                                      setIsAtMenuOpen(false)
                                      // Remove @ filter text
                                      const selection = window.getSelection()
                                      if (selection && selection.rangeCount > 0) {
                                          const range = selection.getRangeAt(0)
                                          if (range.startContainer.nodeType === Node.TEXT_NODE) {
                                              const textNode = range.startContainer
                                              const text = textNode.textContent || ""
                                              const beforeCursor = text.slice(0, range.startOffset)
                                              const lastAt = beforeCursor.lastIndexOf('@')
                                              if (lastAt !== -1) {
                                                  range.setStart(textNode, lastAt)
                                                  range.setEnd(textNode, range.startOffset)
                                                  range.deleteContents()
                                              }
                                          }
                                      }
                                  }}
                              >
                                  <Box size={14} className="text-muted-foreground" />
                                  <span>{model.name}</span>
                              </div>
                          ))}
                      </>
                  )}
              </div>
          </div>
      )}

      {uploadedAssets.length > 0 && (
        <div className="px-4 pt-3 pb-1 flex gap-2 overflow-x-auto scrollbar-thin scrollbar-thumb-gray-200">
          {uploadedAssets.filter(a => !a.hidden).map((a, i) => (
            <div key={i} className="relative group shrink-0">
                <div 
                    className="w-16 h-16 rounded-lg overflow-hidden border bg-muted cursor-pointer hover:ring-2 ring-black/5 transition-all"
                    onClick={() => setViewImage(`${API_BASE_URL}/assets/${a.id}`)}
                >
                  <img src={`${API_BASE_URL}/assets/${a.id}`} className="object-cover w-full h-full" alt="" />
                </div>
                <button 
                    className="absolute -top-1.5 -right-1.5 bg-white rounded-full shadow-md border p-0.5 opacity-0 group-hover:opacity-100 transition-opacity z-10 hover:bg-red-50"
                    onClick={(e) => {
                        e.stopPropagation();
                        setUploadedAssets(prev => prev.filter((_, idx) => idx !== i));
                    }}
                >
                    <X size={10} className="text-red-500" />
                </button>
            </div>
          ))}
        </div>
      )}

      {/* ContentEditable Div */}
      <div 
        ref={editorRef}
        contentEditable
        className="min-h-[50px] max-h-[200px] w-full resize-none border-0 focus:outline-none focus:ring-0 bg-transparent px-4 py-3 text-sm shadow-none transition-[height] duration-200 ease-out overflow-y-auto"
        style={{ lineHeight: '20px' }}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onClick={handleEditorClick}
        data-placeholder={t('describe')}
      />

      
      {/* Bottom Toolbar */}
      <div className="flex items-center justify-between px-2 py-1.5">
        {/* Left Side - Tool Buttons */}
        <div className="flex items-center">
            {/* 附件上传按钮 */}
            <label className="cursor-pointer">
              <Button 
                variant="ghost" 
                size="icon" 
                asChild
                className="h-8 w-8 text-gray-400 hover:text-gray-600 hover:bg-gray-50 rounded-lg" 
                disabled={isGenerating}
              >
                <span>
                  <Paperclip size={18} strokeWidth={1.5} />
                  <input type="file" className="hidden" onChange={e=>{ const f=e.target.files?.[0]; if (f) { onUploadImage(f); e.target.value='' } }} />
                </span>
              </Button>
            </label>

            {/* 生成模式选择 */}
            <Popover open={isGenModeOpen} onOpenChange={setIsGenModeOpen}>
                <PopoverTrigger asChild>
                    <Button 
                        variant="ghost" 
                        size="icon" 
                        className="h-8 w-8 text-gray-400 hover:text-gray-600 hover:bg-gray-50 rounded-lg" 
                        disabled={isGenerating}
                    >
                        <Grid2X2 size={18} strokeWidth={1.5} />
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-40 p-1" align="start" side="top" sideOffset={8}>
                    <div className="flex flex-col">
                        <Button 
                            variant={genMode === 'agent' ? 'secondary' : 'ghost'} 
                            size="sm" 
                            className="justify-start gap-2 h-8 text-sm"
                            onClick={() => { setGenMode('agent'); setIsGenModeOpen(false) }}
                        >
                            <Bot size={14} />
                            <span>{t('agentMode')}</span>
                            {genMode === 'agent' && <CheckCircle2 size={12} className="ml-auto text-blue-500" />}
                        </Button>
                        <Button 
                            variant={genMode === 'image' ? 'secondary' : 'ghost'} 
                            size="sm" 
                            className="justify-start gap-2 h-8 text-sm"
                            onClick={() => { setGenMode('image'); setIsGenModeOpen(false) }}
                        >
                            <ImageIcon size={14} />
                            <span>{t('imageGen')}</span>
                            {genMode === 'image' && <CheckCircle2 size={12} className="ml-auto text-blue-500" />}
                        </Button>
                        <Button 
                            variant={genMode === 'video' ? 'secondary' : 'ghost'} 
                            size="sm" 
                            className="justify-start gap-2 h-8 text-sm"
                            onClick={() => { setGenMode('video'); setIsGenModeOpen(false) }}
                        >
                            <Box size={14} />
                            <span>{t('videoGen')}</span>
                            {genMode === 'video' && <CheckCircle2 size={14} className="ml-auto text-blue-500" />}
                        </Button>
                    </div>
                </PopoverContent>
            </Popover>

            {/* Circle 图标 */}
            <Button 
                variant="ghost" 
                size="icon" 
                className="h-8 w-8 text-gray-400 hover:text-gray-600 hover:bg-gray-50 rounded-lg" 
                disabled={isGenerating}
            >
                <Circle size={18} strokeWidth={1.5} />
            </Button>

            {/* 指针/选择图标 - @菜单 */}
            <Button 
                variant="ghost" 
                size="icon" 
                className="h-8 w-8 text-gray-400 hover:text-gray-600 hover:bg-gray-50 rounded-lg" 
                onClick={() => {
                    if (editorRef.current) {
                        editorRef.current.focus()
                        document.execCommand('insertText', false, '@')
                    }
                }}
                disabled={isGenerating}
            >
                <MousePointer2 size={18} strokeWidth={1.5} />
            </Button>
        </div>

        {/* Right Side - Web & Model */}
        <div className="flex items-center gap-1.5">
            {/* Web 搜索开关 */}
            <Button 
                variant="ghost" 
                size="sm" 
                className={cn(
                    "h-7 px-2.5 rounded-full text-xs font-medium gap-1 transition-all",
                    webSearchEnabled 
                        ? "text-blue-600 bg-blue-50 hover:bg-blue-100" 
                        : "text-gray-500 hover:text-gray-700 hover:bg-gray-50"
                )}
                onClick={() => setWebSearchEnabled(!webSearchEnabled)}
            >
                <Globe size={14} strokeWidth={1.5} />
                <span>Web</span>
            </Button>

            {/* 模型选择器 */}
            <Popover open={isModelOpen} onOpenChange={setIsModelOpen}>
                <PopoverTrigger asChild>
                    <Button 
                        variant="ghost" 
                        size="sm" 
                        className="h-7 px-2.5 rounded-full text-xs font-medium gap-1.5 bg-gray-50 hover:bg-gray-100 text-gray-700"
                    >
                        <Sparkles size={14} className="text-orange-500" />
                        <span className="max-w-[80px] truncate">
                          {autoModel ? t('auto') : (availableModels.find(m => m.id === selectedModel)?.name || t('model'))}
                        </span>
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[300px] p-0 rounded-xl" align="end" side="top" sideOffset={8}>
                    <div className="p-3 border-b flex items-center justify-between">
                        <span className="font-medium text-sm">{t('modelPreference')}</span>
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-gray-500">{t('auto')}</span>
                            <Switch checked={autoModel} onCheckedChange={setAutoModel} className="scale-75" />
                        </div>
                    </div>
                    
                    <Tabs defaultValue="image" value={activeTab} onValueChange={setActiveTab} className="w-full">
                        <div className="p-2 border-b">
                            <TabsList className="w-full grid grid-cols-3 h-7 bg-gray-100 rounded-lg">
                                <TabsTrigger value="image" className="text-xs rounded-md data-[state=active]:bg-white">{t('image')}</TabsTrigger>
                                <TabsTrigger value="video" className="text-xs rounded-md data-[state=active]:bg-white">{t('video')}</TabsTrigger>
                                <TabsTrigger value="3d" className="text-xs rounded-md data-[state=active]:bg-white">{t('3d')}</TabsTrigger>
                            </TabsList>
                        </div>
                        
                        <div className="max-h-[250px] overflow-y-auto">
                            {['image', 'video', '3d'].map((type) => (
                                <TabsContent key={type} value={type} className="mt-0 p-0">
                                    <div className="flex flex-col">
                                        {modelsByType[type as keyof typeof modelsByType]?.map((model) => (
                                            <div 
                                                key={model.id} 
                                                className={cn(
                                                    "flex items-center gap-3 p-2.5 hover:bg-gray-50 transition-colors border-b border-gray-50 last:border-0",
                                                    selectedModel === model.id ? "bg-blue-50" : "",
                                                    !model.configured ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                                                )}
                                                onClick={() => {
                                                    if (!autoModel && model.configured) {
                                                        setSelectedModel(model.id)
                                                    }
                                                }}
                                            >
                                                <ModelIcon provider={model.provider} size={20} />
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center justify-between">
                                                        <span className="font-medium text-sm truncate">{model.name}</span>
                                                        {selectedModel === model.id && <CheckCircle2 size={14} className="text-blue-500 shrink-0" />}
                                                    </div>
                                                    <p className="text-xs text-gray-400 truncate">{model.description}</p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </TabsContent>
                            ))}
                        </div>
                    </Tabs>
                </PopoverContent>
            </Popover>
            
            {/* 发送按钮 */}
            <Button 
                size="icon" 
                className="h-8 w-8 rounded-full bg-black text-white hover:bg-gray-800" 
                onClick={isGenerating ? onStop : () => onSend()} 
                disabled={isGenerating ? false : (!prompt && !uploadedAssets.some(a => a.hidden) && uploadedAssets.length === 0) || (!prompt && uploadedAssets.length > 0 && !uploadedAssets.some(a => a.hidden))}
            >
                {isGenerating ? <Square size={10} fill="currentColor" /> : <ArrowUp size={14} />}
            </Button>
        </div>
      </div>
      
      <Dialog open={!!viewImage} onOpenChange={(o) => !o && setViewImage(null)}>
        <DialogContent className="max-w-3xl p-0 overflow-hidden bg-transparent border-none shadow-none">
            <DialogTitle className="sr-only">Image Preview</DialogTitle>
            {viewImage && (
                <img src={viewImage} className="w-full h-auto max-h-[80vh] object-contain rounded-lg" alt="preview" />
            )}
        </DialogContent>
      </Dialog>
    </div>
    </>
  )
}
