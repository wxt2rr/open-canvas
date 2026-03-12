'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ChatInput } from '@/components/ChatInput'
import { BillingModal } from '@/components/BillingModal'
import { Plus, LogIn, User as UserIcon, LogOut, MoreHorizontal, Trash2, Loader2, CreditCard } from 'lucide-react'
import { useAuthStore } from '@/stores/useAuthStore'
import { api, Project, API_BASE_URL } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { 
    DropdownMenu, 
    DropdownMenuContent, 
    DropdownMenuItem, 
    DropdownMenuLabel, 
    DropdownMenuSeparator, 
    DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"

// Mock inspiration data (keep this static for now)
const inspiration = [
    { title: 'Black Friday', image: 'https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?w=500&auto=format&fit=crop&q=60&ixlib=rb-4.0.3' },
    { title: 'Summer Sale', image: 'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?w=500&auto=format&fit=crop&q=60&ixlib=rb-4.0.3' },
    { title: 'Taste of Ocean', image: 'https://images.unsplash.com/photo-1615141982880-131d51a29081?w=500&auto=format&fit=crop&q=60&ixlib=rb-4.0.3' },
    { title: 'Interior Design', image: 'https://images.unsplash.com/photo-1618221195710-dd6b41faaea6?w=500&auto=format&fit=crop&q=60&ixlib=rb-4.0.3' },
    { title: 'Product Design', image: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=500&auto=format&fit=crop&q=60&ixlib=rb-4.0.3' },
    { title: 'Architecture', image: 'https://images.unsplash.com/photo-1487958449943-2429e8be8625?w=500&auto=format&fit=crop&q=60&ixlib=rb-4.0.3' }
]

const tags = ["Nano Banana Pro", "Design", "Branding", "Illustration", "E-Commerce", "Video"]

export default function HomePage() {
  const router = useRouter()
  const { user, isAuthenticated, logout, checkAuth } = useAuthStore()
  
  // State for ChatInput
  const [prompt, setPrompt] = useState("")
  const [isGenerating, setIsGenerating] = useState(false)
  const [uploadedAssets, setUploadedAssets] = useState<any[]>([])
  const [availableModels, setAvailableModels] = useState<any[]>([])
  const [selectedModel, setSelectedModel] = useState("")
  const [autoModel, setAutoModel] = useState(false)
  const [genMode, setGenMode] = useState<'agent' | 'image' | 'video'>('agent')
  const [tempModel, setTempModel] = useState<any>(null)
  
  // Projects state
  const [projects, setProjects] = useState<Project[]>([])
  const [isLoadingProjects, setIsLoadingProjects] = useState(false)
  const [balance, setBalance] = useState<number | null>(null)

  // Check auth on mount
  useEffect(() => {
    checkAuth();
  }, []);

  // Fetch projects and balance if authenticated
  useEffect(() => {
    if (isAuthenticated) {
        setIsLoadingProjects(true);
        api.projects.list()
            .then(setProjects)
            .catch(console.error)
            .finally(() => setIsLoadingProjects(false));
            
        api.billing.getBalance()
            .then(res => setBalance(res.balance))
            .catch(console.error);
    } else {
        setProjects([]);
        setBalance(null);
    }
  }, [isAuthenticated]);

  // Fetch models
  useEffect(() => {
    fetch(`${API_BASE_URL}/agents/models`)
      .then(res => res.json())
      .then(data => {
        setAvailableModels(data)
        if (data.length > 0) setSelectedModel(data[0].id)
      })
      .catch(() => {
          setAvailableModels([
              { id: '1', name: 'Stable Diffusion XL', type: 'image', configured: true, description: 'High quality image generation' },
              { id: '2', name: 'DALL-E 3', type: 'image', configured: true, description: 'OpenAI image model' }
          ])
      })
  }, [])

  const t = (key: string) => {
    const map: any = {
      'describe': '让 Lovart 设计...',
      'modelPreference': '模型偏好',
      'agentMode': 'Agent模式',
      'imageGen': '图片生成',
      'videoGen': '视频生成',
      'auto': '自动',
      'model': '模型',
      'image': '图像',
      'video': '视频',
      '3d': '3D',
      'notConfigured': '未配置'
    }
    return map[key] || key
  }

  const handleCreateProject = async (name?: string, initialPrompt?: string, assets?: any[]) => {
    if (!isAuthenticated) {
        router.push('/login');
        return;
    }

    try {
        const project = await api.projects.create(name || 'Untitled Project');
        
        const params = new URLSearchParams();
        params.set('projectId', project.id);
        if (initialPrompt) params.set('prompt', initialPrompt);
        if (selectedModel) params.set('model', selectedModel);
        if (genMode) params.set('mode', genMode);
        if (assets && assets.length > 0) {
            params.set('assets', JSON.stringify(assets));
        }

        router.push(`/canvas?${params.toString()}`);
    } catch (e) {
        console.error("Failed to create project", e);
        alert("Failed to create project");
    }
  }

  const handleSend = () => {
      if (!prompt.trim() && uploadedAssets.length === 0) return
      handleCreateProject(prompt.slice(0, 20) || "New Project", prompt, uploadedAssets);
  }

  const handleStop = () => {
      setIsGenerating(false)
  }

  const handleDeleteProject = async (id: string) => {
      if (!confirm("Are you sure you want to delete this project?")) return;
      try {
          await api.projects.delete(id);
          setProjects(prev => prev.filter(p => p.id !== id));
      } catch (e) {
          console.error("Failed to delete project", e);
      }
  }

  const uploadImage = async (file: File) => {
      try {
          console.log(`[Frontend] Uploading ${file.name}...`)
          const dataUrl = await new Promise<string>((resolve, reject) => { 
              const r = new FileReader(); 
              r.onload = () => resolve(r.result as string); 
              r.onerror = reject; 
              r.readAsDataURL(file) 
          })
          
          const resp = await fetch(`${API_BASE_URL}/assets/upload`, { 
              method: 'POST', 
              headers: { 'Content-Type':'application/json' }, 
              body: JSON.stringify({ dataUrl, mime: file.type }) 
          })
          
          if (!resp.ok) throw new Error('Upload failed')
          
          const { assetId } = await resp.json()
          
          const assetObj = { id: assetId, mime: file.type, name: file.name, type: 'user_upload', hidden: false }
          setUploadedAssets(prev => [...prev, assetObj])
      } catch (e) {
          console.error("Upload error:", e)
      }
  }

  return (
    <div className="min-h-screen bg-white text-black font-sans flex flex-col items-center py-20 px-4 relative">
      
      {/* Auth Header */}
      <div className="absolute top-4 right-4">
        {isAuthenticated && user ? (
            <div className="flex items-center gap-2">
                <BillingModal balance={balance} onBalanceUpdate={() => {
                     api.billing.getBalance().then(res => setBalance(res.balance));
                }} />
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button variant="ghost" className="relative h-10 w-10 rounded-full">
                            <Avatar>
                                <AvatarImage src="" alt={user.username} />
                                <AvatarFallback>{user.username[0].toUpperCase()}</AvatarFallback>
                            </Avatar>
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-56" align="end" forceMount>
                        <DropdownMenuLabel className="font-normal">
                            <div className="flex flex-col space-y-1">
                                <p className="text-sm font-medium leading-none">{user.username}</p>
                                <p className="text-xs leading-none text-muted-foreground">User ID: {user.id.slice(0,8)}</p>
                            </div>
                        </DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={logout}>
                            <LogOut className="mr-2 h-4 w-4" />
                            <span>Log out</span>
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
        ) : (
            <div className="flex gap-2">
                <Link href="/login">
                    <Button variant="ghost">Login</Button>
                </Link>
                <Link href="/register">
                    <Button>Register</Button>
                </Link>
            </div>
        )}
      </div>

      {/* Header */}
      <div className="text-center mb-8 space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-700">
        <h1 className="text-4xl font-bold flex items-center justify-center gap-3">
           <div className="w-10 h-10 bg-black rounded-full flex items-center justify-center text-white font-serif italic text-2xl pt-1">L</div>
           Lovart 让设计更简单
        </h1>
        <p className="text-gray-500 text-lg">懂你的设计代理，帮你搞定一切</p>
      </div>

      {/* Input Section */}
      <div className="w-full max-w-3xl mb-6 animate-in fade-in slide-in-from-bottom-4 duration-700 delay-100">
         <ChatInput 
            prompt={prompt}
            setPrompt={setPrompt}
            isGenerating={isGenerating}
            onStop={handleStop}
            onSend={handleSend}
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
            t={t}
         />
      </div>

      {/* Tags */}
      <div className="flex flex-wrap justify-center gap-3 mb-20 animate-in fade-in slide-in-from-bottom-4 duration-700 delay-200">
          {tags.map((tag, i) => (
              <button key={i} className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors border ${i === 0 ? 'bg-orange-50 text-orange-600 border-orange-200' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
                  {i === 0 && "✨ "} {tag}
              </button>
          ))}
      </div>

      {/* Recent Projects */}
      <div className="w-full max-w-6xl mb-16 animate-in fade-in slide-in-from-bottom-4 duration-700 delay-300">
          <h2 className="text-lg font-bold mb-6">最近项目</h2>
          <div className="flex gap-6 overflow-x-auto pb-4">
              <div 
                onClick={() => handleCreateProject()}
                className="w-64 h-40 bg-gray-50 rounded-xl border flex flex-col items-center justify-center cursor-pointer hover:bg-gray-100 transition-colors shrink-0 border-dashed border-gray-300"
              >
                  <Plus className="w-8 h-8 text-gray-400 mb-2" />
                  <span className="text-sm text-gray-500">新建项目</span>
              </div>
              
              {isAuthenticated ? (
                isLoadingProjects ? (
                    <div className="flex items-center justify-center h-40 w-64 text-gray-400 text-sm">Loading...</div>
                ) : (
                    projects.map(p => (
                        <div key={p.id} onClick={() => router.push(`/canvas?projectId=${p.id}`)} className="w-64 shrink-0 group cursor-pointer relative">
                            <div className="h-40 bg-gray-100 rounded-xl overflow-hidden mb-2 border relative group/card">
                                {p.thumbnail ? (
                                    <img src={p.thumbnail} className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-500" alt={p.name} />
                                ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-50">
                                        <span className="text-gray-300 text-4xl font-black opacity-20">L</span>
                                    </div>
                                )}
                                
                                {/* Action Menu */}
                                <div className="absolute top-2 right-2 opacity-0 group-hover/card:opacity-100 transition-opacity" onClick={e => e.stopPropagation()}>
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <Button variant="secondary" size="icon" className="h-8 w-8 rounded-full shadow-sm bg-white/90 backdrop-blur">
                                                <MoreHorizontal className="h-4 w-4" />
                                            </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end">
                                            <DropdownMenuItem className="text-red-600 focus:text-red-600" onClick={() => handleDeleteProject(p.id)}>
                                                <Trash2 className="mr-2 h-4 w-4" />
                                                Delete
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </div>
                            </div>
                            <h3 className="font-medium text-sm truncate">{p.name}</h3>
                            <p className="text-xs text-gray-400">Updated: {new Date(p.updated_at).toLocaleDateString()}</p>
                        </div>
                    ))
                )
              ) : (
                  <div className="flex items-center justify-center h-40 w-64 bg-gray-50 rounded-xl border text-gray-400 text-sm">
                      Login to view projects
                  </div>
              )}
          </div>
      </div>

      {/* Inspiration */}
      <div className="w-full max-w-6xl animate-in fade-in slide-in-from-bottom-4 duration-700 delay-400">
          <div className="flex items-center gap-6 mb-6">
              <h2 className="text-lg font-bold">灵感发现</h2>
              {/* ... tags ... */}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
              {inspiration.map((item, i) => (
                  <div key={i} className="group cursor-pointer">
                      <div className="aspect-square rounded-xl overflow-hidden mb-2 bg-gray-100 relative">
                           <img src={item.image} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" alt={item.title} />
                           <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
                      </div>
                      <h3 className="font-medium text-sm group-hover:underline">{item.title}</h3>
                  </div>
              ))}
          </div>
      </div>

    </div>
  )
}
