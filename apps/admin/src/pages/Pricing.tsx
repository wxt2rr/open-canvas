import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Trash2, Plus, X } from 'lucide-react';

export default function PricingPage() {
  const [rules, setRules] = useState<any[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'basic' | 'implementations'>('basic');
  
  // Form State for PricingRule
  const [formData, setFormData] = useState({
    model_name: '',
    task_type: '',
    cost: 0,
    description: '',
    config: {
        max_quantity: 1,
        supported_sizes: [] as string[],
        supported_resolutions: [] as string[],
        capabilities: [] as string[],
        supports_reference_image: false,
        supported_languages: [] as string[],
        model_key: ''
    }
  });

  // Form State for New Implementation
  const [implForm, setImplForm] = useState({
    provider_id: '',
    external_model_id: '',
    priority: 0,
    weight: 100,
    qps: 2.0
  });

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    try {
      const [rulesData, providersData] = await Promise.all([
        api.pricing.list(),
        api.providers.list()
      ]);
      setRules(rulesData);
      setProviders(providersData);
    } catch (e) {
      console.error(e);
      alert('加载数据失败');
    } finally {
      setLoading(false);
    }
  }

  function openAddModal() {
    setEditingRule(null);
    setActiveTab('basic');
    setFormData({
      model_name: '',
      task_type: '',
      cost: 10,
      description: '',
      config: {
          max_quantity: 4,
          supported_sizes: ['1024x1024'],
          supported_resolutions: ['1024x1024'],
          capabilities: [],
          supports_reference_image: false,
          supported_languages: ['en', 'zh'],
          model_key: ''
      }
    });
    setIsModalOpen(true);
  }

  function openEditModal(rule: any) {
    setEditingRule(rule);
    setActiveTab('basic');
    let config = {
        max_quantity: 4,
        supported_sizes: ['1024x1024'],
        supported_resolutions: [],
        capabilities: [],
        supports_reference_image: false,
        supported_languages: ['en', 'zh'],
        model_key: ''
    };
    try {
        if (rule.config) {
            const parsed = JSON.parse(rule.config);
            // Filter out legacy fields if they exist, or keep them if needed? 
            // Better to only keep what we manage now.
            config = { ...config, ...parsed };
        }
    } catch (e) {
        console.error("Failed to parse config", e);
    }

    setFormData({
      model_name: rule.model_name,
      task_type: rule.task_type,
      cost: rule.cost,
      description: rule.description || '',
      config
    });
    
    // Reset impl form
    setImplForm({
        provider_id: '',
        external_model_id: '',
        priority: 0,
        weight: 100,
        qps: 2.0
    });

    setIsModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingRule) {
        await api.pricing.update(editingRule.id, formData);
      } else {
        await api.pricing.create(formData);
      }
      setIsModalOpen(false);
      loadData(); // Reload to get updates
    } catch (e) {
      console.error(e);
      alert('保存失败');
    }
  }

  async function handleAddImpl(e: React.FormEvent) {
      e.preventDefault();
      if (!editingRule) return;
      if (!implForm.provider_id || !implForm.external_model_id) {
          alert('请填写完整信息');
          return;
      }
      try {
          await api.implementations.create(editingRule.id, implForm);
          // Reload implementations for this rule
          const updatedImpls = await api.implementations.list(editingRule.id);
          // Update local state (editingRule needs to be updated to show new impls)
          // Actually, we should reload the whole rules list or just update the current rule in the list
          // But editingRule is a snapshot. We need to update it or rely on a separate implementations state.
          // Let's refetch everything for simplicity or update the specific rule in state.
          
          // Better: fetch implementations specifically and update a local state for the modal?
          // But editingRule.implementations comes from the list API. 
          // Let's reload all data and update editingRule from it.
          const [rulesData] = await Promise.all([api.pricing.list()]);
          setRules(rulesData);
          const updatedRule = rulesData.find(r => r.id === editingRule.id);
          if (updatedRule) setEditingRule(updatedRule);

          // Reset form
          setImplForm({
            provider_id: '',
            external_model_id: '',
            priority: 0,
            weight: 100,
            qps: 2.0
          });
      } catch (e: any) {
          console.error(e);
          alert('添加实现失败: ' + e.message);
      }
  }

  async function handleDeleteImpl(implId: string) {
      if (!editingRule) return;
      if (!confirm('确定删除此实现配置吗？')) return;
      try {
          await api.implementations.delete(editingRule.id, implId);
          const [rulesData] = await Promise.all([api.pricing.list()]);
          setRules(rulesData);
          const updatedRule = rulesData.find(r => r.id === editingRule.id);
          if (updatedRule) setEditingRule(updatedRule);
      } catch (e: any) {
          alert('删除失败: ' + e.message);
      }
  }
  
  async function handleDeleteRule(id: string) {
      if (!confirm('确定删除此模型规则吗？')) return;
      try {
          await api.pricing.delete(id);
          loadData();
      } catch (e: any) {
          alert('删除失败: ' + e.message);
      }
  }

  const AVAILABLE_CAPABILITIES = [
      { label: "Fast (快速)", value: "fast" },
      { label: "High Quality (高质量)", value: "high-quality" },
      { label: "Professional (专业级)", value: "professional" },
      { label: "Text to Image (文生图)", value: "text-to-image" },
      { label: "Image to Image (图生图)", value: "image-to-image" },
      { label: "Control Net (精准控制)", value: "control-net" },
      { label: "Artistic (艺术风格)", value: "artistic" },
      { label: "Text to Video (文生视频)", value: "text-to-video" },
      { label: "Image to Video (图生视频)", value: "image-to-video" }
  ];

  function toggleCapability(cap: string) {
      const currentCaps = formData.config.capabilities || [];
      if (currentCaps.includes(cap)) {
          updateConfig('capabilities', currentCaps.filter(c => c !== cap));
      } else {
          updateConfig('capabilities', [...currentCaps, cap]);
      }
  }

  const updateConfig = (field: string, value: any) => {
    setFormData(prev => ({
        ...prev,
        config: { ...prev.config, [field]: value }
    }));
  };

  if (loading) return <div>加载中...</div>;

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">模型定价与配置</h1>
        <button
          onClick={openAddModal}
          className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
        >
          添加规则
        </button>
      </div>
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">模型名称</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">任务类型</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">消耗 (积分)</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">供应商实现</th>
              <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">操作</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {rules.map((rule) => (
              <tr key={rule.id}>
                <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">{rule.model_name}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{rule.task_type}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 font-bold">{rule.cost}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    {rule.implementations && rule.implementations.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                            {rule.implementations.map((impl: any, idx: number) => {
                                const provider = providers.find(p => p.type === impl.provider_type) || { name: impl.provider_type };
                                return (
                                    <span key={idx} className="px-2 py-0.5 rounded text-xs bg-blue-100 text-blue-800 border border-blue-200" title={`QPS: ${impl.qps || 2.0}`}>
                                        {impl.provider_type}/{impl.model_id} (QPS:{impl.qps || 2.0})
                                    </span>
                                );
                            })}
                        </div>
                    ) : (
                        <span className="text-gray-400 italic">无配置</span>
                    )}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                  <button
                    onClick={() => openEditModal(rule)}
                    className="text-indigo-600 hover:text-indigo-900 mr-4"
                  >
                    编辑
                  </button>
                  <button
                    onClick={() => handleDeleteRule(rule.id)}
                    className="text-red-600 hover:text-red-900"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
            <div className="p-6 border-b flex justify-between items-center">
              <h2 className="text-xl font-bold">{editingRule ? '编辑规则' : '添加规则'}</h2>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-500 hover:text-gray-700">
                  <X className="w-6 h-6" />
              </button>
            </div>
            
            <div className="flex border-b">
                <button
                    className={`flex-1 py-3 text-sm font-medium ${activeTab === 'basic' ? 'border-b-2 border-blue-500 text-blue-600' : 'text-gray-500 hover:text-gray-700'}`}
                    onClick={() => setActiveTab('basic')}
                >
                    基本配置
                </button>
                <button
                    className={`flex-1 py-3 text-sm font-medium ${activeTab === 'implementations' ? 'border-b-2 border-blue-500 text-blue-600' : 'text-gray-500 hover:text-gray-700'}`}
                    onClick={() => setActiveTab('implementations')}
                    disabled={!editingRule}
                >
                    供应商实现 {editingRule ? `(${editingRule.implementations?.length || 0})` : '(请先保存)'}
                </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1">
                {activeTab === 'basic' ? (
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700">模型名称 (Display Name)</label>
                                <input
                                type="text"
                                required
                                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                                value={formData.model_name}
                                onChange={e => setFormData({...formData, model_name: e.target.value})}
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700">任务类型</label>
                                <select
                                required
                                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                                value={formData.task_type}
                                onChange={e => setFormData({...formData, task_type: e.target.value})}
                                >
                                    <option value="">选择任务类型...</option>
                                    <option value="image">图像 (image)</option>
                                    <option value="video">视频 (video)</option>
                                    <option value="3d">3D</option>
                                    <option value="text">文本 (text)</option>
                                    <option value="vision">视觉理解 (vision)</option>
                                </select>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700">消耗 (积分)</label>
                                <input
                                type="number"
                                required
                                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                                value={formData.cost}
                                onChange={e => setFormData({...formData, cost: parseInt(e.target.value)})}
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700">描述</label>
                                <input
                                type="text"
                                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                                value={formData.description}
                                onChange={e => setFormData({...formData, description: e.target.value})}
                                />
                            </div>
                        </div>

                        <div className="border-t pt-4 mt-4">
                            <h3 className="text-lg font-medium mb-2">能力配置</h3>
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-gray-700">最大生成数量</label>
                                    <input
                                    type="number"
                                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                                    value={formData.config.max_quantity}
                                    onChange={e => updateConfig('max_quantity', parseInt(e.target.value))}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700">支持参考图</label>
                                    <div className="mt-2">
                                        <label className="inline-flex items-center">
                                            <input
                                            type="checkbox"
                                            className="form-checkbox h-5 w-5 text-blue-600"
                                            checked={formData.config.supports_reference_image}
                                            onChange={e => updateConfig('supports_reference_image', e.target.checked)}
                                            />
                                            <span className="ml-2 text-gray-700">支持</span>
                                        </label>
                                    </div>
                                </div>
                            </div>

                            <div className="mt-4">
                                <label className="block text-sm font-medium text-gray-700">支持尺寸 (逗号分隔)</label>
                                <input
                                type="text"
                                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                                value={formData.config.supported_sizes?.join(', ')}
                                onChange={e => updateConfig('supported_sizes', e.target.value.split(',').map(s => s.trim()).filter(s => s))}
                                />
                            </div>

                            <div className="mt-4">
                                <label className="block text-sm font-medium text-gray-700">支持分辨率 (逗号分隔)</label>
                                <input
                                type="text"
                                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                                value={formData.config.supported_resolutions?.join(', ')}
                                onChange={e => updateConfig('supported_resolutions', e.target.value.split(',').map(s => s.trim()).filter(s => s))}
                                />
                            </div>

                            <div className="mt-4">
                                <label className="block text-sm font-medium text-gray-700 mb-2">Capabilities (能力配置)</label>
                                <div className="grid grid-cols-2 gap-y-2 gap-x-4 border p-3 rounded-md bg-gray-50 max-h-40 overflow-y-auto">
                                    {AVAILABLE_CAPABILITIES.map(cap => (
                                        <label key={cap.value} className="inline-flex items-center space-x-2 cursor-pointer hover:bg-gray-100 p-1 rounded">
                                            <input
                                                type="checkbox"
                                                className="form-checkbox h-4 w-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                                                checked={formData.config.capabilities?.includes(cap.value)}
                                                onChange={() => toggleCapability(cap.value)}
                                            />
                                            <span className="text-sm text-gray-700">{cap.label}</span>
                                        </label>
                                    ))}
                                </div>
                                <div className="mt-1 text-xs text-gray-500">
                                    已选: {formData.config.capabilities?.join(', ') || '无'}
                                </div>
                            </div>
                            
                            <div className="mt-4">
                                <label className="block text-sm font-medium text-gray-700">模型唯一标识 (Model Key)</label>
                                <input
                                type="text"
                                placeholder="Agent 内部路由标识, e.g. sora-2-pro"
                                className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                                value={formData.config.model_key || ''}
                                onChange={e => updateConfig('model_key', e.target.value)}
                                />
                            </div>
                        </div>

                        <div className="flex justify-end space-x-3 mt-6">
                            <button
                                type="submit"
                                className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
                            >
                                {editingRule ? '保存基本信息' : '创建并继续'}
                            </button>
                        </div>
                    </form>
                ) : (
                    <div className="space-y-6">
                        <div className="bg-gray-50 p-4 rounded-md border">
                            <h3 className="text-sm font-bold text-gray-700 mb-3">添加新实现</h3>
                            <form onSubmit={handleAddImpl} className="flex gap-2 items-end">
                                <div className="flex-1">
                                    <label className="block text-xs font-medium text-gray-500 mb-1">供应商</label>
                                    <select
                                        required
                                        className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2 text-sm"
                                        value={implForm.provider_id}
                                        onChange={e => setImplForm({...implForm, provider_id: e.target.value})}
                                    >
                                        <option value="">选择供应商...</option>
                                        {providers.map(p => (
                                            <option key={p.id} value={p.id}>{p.name} ({p.type})</option>
                                        ))}
                                    </select>
                                </div>
                                <div className="flex-1">
                                    <label className="block text-xs font-medium text-gray-500 mb-1">外部模型 ID</label>
                                    <input
                                        type="text"
                                        required
                                        placeholder="e.g. gpt-4-turbo"
                                        className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2 text-sm"
                                        value={implForm.external_model_id}
                                        onChange={e => setImplForm({...implForm, external_model_id: e.target.value})}
                                    />
                                </div>
                                <div className="w-20">
                                    <label className="block text-xs font-medium text-gray-500 mb-1">权重</label>
                                    <input
                                        type="number"
                                        required
                                        className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2 text-sm"
                                        value={implForm.weight}
                                        onChange={e => setImplForm({...implForm, weight: parseInt(e.target.value)})}
                                    />
                                </div>
                                <div className="w-20">
                                    <label className="block text-xs font-medium text-gray-500 mb-1">QPS</label>
                                    <input
                                        type="number"
                                        step="0.1"
                                        required
                                        className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2 text-sm"
                                        value={implForm.qps}
                                        onChange={e => setImplForm({...implForm, qps: parseFloat(e.target.value)})}
                                    />
                                </div>
                                <button
                                    type="submit"
                                    className="bg-green-600 text-white p-2 rounded hover:bg-green-700"
                                >
                                    <Plus className="w-5 h-5" />
                                </button>
                            </form>
                        </div>

                        <div className="space-y-2">
                            <h3 className="text-sm font-bold text-gray-700">现有实现列表</h3>
                            {editingRule?.implementations && editingRule.implementations.length > 0 ? (
                                editingRule.implementations.map((impl: any) => {
                                    const provider = providers.find(p => p.id === impl.provider_id); // Note: API returns provider_type/name joined but we might need id to match or just use provider_name from join
                                    // The list API returns: provider_type, model_id (external_model_id), priority, weight, api_config...
                                    // But to delete we need impl.id.
                                    // Let's check server.ts get pricing output again.
                                    // It selects `i.*` so `id` should be there.
                                    return (
                                        <div key={impl.id} className="flex items-center justify-between p-3 bg-white border rounded shadow-sm">
                                            <div className="flex items-center space-x-3">
                                                <span className="font-medium text-gray-900">{provider?.name || impl.provider_type}</span>
                                                <span className="text-gray-400">→</span>
                                                <span className="font-mono text-sm bg-gray-100 px-2 py-1 rounded">{impl.model_id || impl.external_model_id}</span>
                                                <span className="text-xs text-gray-500">权重: {impl.weight}</span>
                                                <span className="text-xs text-blue-500">QPS: {impl.qps || 2.0}</span>
                                            </div>
                                            <button
                                                onClick={() => handleDeleteImpl(impl.id)}
                                                className="text-red-600 hover:text-red-900 p-1"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                    );
                                })
                            ) : (
                                <p className="text-gray-500 text-sm text-center py-4">暂无实现配置</p>
                            )}
                        </div>
                    </div>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
