import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Trash2, Edit } from 'lucide-react';

export default function ProvidersPage() {
  const [providers, setProviders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<any>(null);
  
  // Form State
  const [formData, setFormData] = useState({
    name: '',
    type: 'openai',
    base_url: '',
    api_key: '',
    extra_config: {}
  });
  
  const [configJson, setConfigJson] = useState('{}');

  useEffect(() => {
    loadProviders();
  }, []);

  async function loadProviders() {
    try {
      const data = await api.providers.list();
      setProviders(data);
    } catch (e) {
      console.error(e);
      alert('加载供应商列表失败');
    } finally {
      setLoading(false);
    }
  }

  function openAddModal() {
    setEditingProvider(null);
    setFormData({
      name: '',
      type: 'openai',
      base_url: '',
      api_key: '',
      extra_config: {}
    });
    setConfigJson('{}');
    setIsModalOpen(true);
  }

  function openEditModal(provider: any) {
    setEditingProvider(provider);
    setFormData({
      name: provider.name,
      type: provider.type,
      base_url: provider.base_url || '',
      api_key: provider.api_key || '',
      extra_config: provider.extra_config || {}
    });
    setConfigJson(JSON.stringify(provider.extra_config || {}, null, 2));
    setIsModalOpen(true);
  }

  async function handleDelete(id: string) {
    if (!confirm('确定要删除该供应商吗？如果它被模型引用，删除将失败。')) return;
    try {
        await api.providers.delete(id);
        loadProviders();
    } catch (e: any) {
        alert('删除失败: ' + e.message);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      let extra_config = {};
      try {
          extra_config = JSON.parse(configJson);
      } catch (e) {
          alert('额外配置 JSON 格式错误');
          return;
      }

      const data = { ...formData, extra_config };

      if (editingProvider) {
        await api.providers.update(editingProvider.id, data);
      } else {
        await api.providers.create(data);
      }
      setIsModalOpen(false);
      loadProviders();
    } catch (e) {
      console.error(e);
      alert('保存失败');
    }
  }

  if (loading) return <div>加载中...</div>;

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">模型供应商管理</h1>
        <button
          onClick={openAddModal}
          className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
        >
          添加供应商
        </button>
      </div>
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">名称</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">类型</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Base URL</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">更新时间</th>
              <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">操作</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {providers.map((p) => (
              <tr key={p.id}>
                <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">{p.name}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-green-100 text-green-800">
                        {p.type}
                    </span>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 truncate max-w-xs">{p.base_url}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{new Date(p.updated_at).toLocaleString()}</td>
                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                  <button
                    onClick={() => openEditModal(p)}
                    className="text-indigo-600 hover:text-indigo-900 mr-4"
                  >
                    <Edit className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(p.id)}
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
          <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <h2 className="text-xl font-bold mb-4">{editingProvider ? '编辑供应商' : '添加供应商'}</h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                    <div>
                        <label className="block text-sm font-medium text-gray-700">名称</label>
                        <input
                        type="text"
                        required
                        placeholder="e.g. OpenAI Production"
                        className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                        value={formData.name}
                        onChange={e => setFormData({...formData, name: e.target.value})}
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-gray-700">类型</label>
                        <select
                        className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                        value={formData.type}
                        onChange={e => setFormData({...formData, type: e.target.value})}
                        >
                            <option value="openai">OpenAI</option>
                            <option value="azure">Azure OpenAI</option>
                            <option value="anthropic">Anthropic</option>
                            <option value="google">Google Gemini</option>
                            <option value="replicate">Replicate</option>
                            <option value="runway">Runway</option>
                            <option value="stability">Stability AI</option>
                            <option value="midjourney">Midjourney</option>
                            <option value="luma">Luma AI</option>
                            <option value="pika">Pika</option>
                            <option value="tuzi">Tuzi (Internal)</option>
                            <option value="volcengine">Volcengine (火山引擎)</option>
                            <option value="custom">Custom (OpenAI Compatible)</option>
                            <option value="mock">Mock</option>
                        </select>
                    </div>
                </div>

                <div>
                    <label className="block text-sm font-medium text-gray-700">Base URL</label>
                    <input
                    type="text"
                    placeholder="https://api.openai.com/v1"
                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                    value={formData.base_url}
                    onChange={e => setFormData({...formData, base_url: e.target.value})}
                    />
                    <p className="text-xs text-gray-500 mt-1">可选。如果不填，将使用 SDK 默认值。</p>
                </div>

                <div>
                    <label className="block text-sm font-medium text-gray-700">API Key</label>
                    <input
                    type="password"
                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                    value={formData.api_key}
                    onChange={e => setFormData({...formData, api_key: e.target.value})}
                    />
                </div>

                <div>
                    <label className="block text-sm font-medium text-gray-700">额外配置 (JSON)</label>
                    <textarea
                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2 h-32 font-mono text-sm"
                    value={configJson}
                    onChange={e => setConfigJson(e.target.value)}
                    placeholder="{}"
                    />
                    <p className="text-xs text-gray-500 mt-1">例如: Azure deployment name, api version 等</p>
                </div>

                <div className="flex justify-end space-x-3 mt-6">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
                  >
                    保存
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
