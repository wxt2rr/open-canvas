import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export default function SettingsPage() {
    const [settings, setSettings] = useState<Record<string, string>>({});
    const [rules, setRules] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        loadData();
    }, []);

    async function loadData() {
        try {
            const [s, r] = await Promise.all([
                api.settings.get(),
                api.pricing.list()
            ]);
            setSettings(s);
            setRules(r);
        } catch (e) {
            console.error(e);
            alert('Failed to load data');
        } finally {
            setLoading(false);
        }
    }

    async function handleSave() {
        try {
            await api.settings.update(settings);
            alert('Settings saved');
        } catch (e) {
            alert('Failed to save settings');
        }
    }

    if (loading) return <div>Loading...</div>;

    const textModels = rules.filter(r => r.task_type === 'text');
    
    return (
        <div>
            <h1 className="text-2xl font-bold mb-6">系统设置 (System Settings)</h1>
            
            <div className="bg-white rounded-lg shadow p-6 max-w-2xl">
                <h2 className="text-lg font-semibold mb-4">默认模型配置 (Default Models)</h2>
                
                <div className="space-y-6">
                    <div>
                        <label className="block text-sm font-medium text-gray-700">Planner Agent (LLM)</label>
                        <select 
                            className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                            value={settings.system_planner_model_id || ''}
                            onChange={e => setSettings({...settings, system_planner_model_id: e.target.value})}
                        >
                            <option value="">选择模型...</option>
                            {textModels.map(m => (
                                <option key={m.id} value={m.id}>{m.model_name} ({m.provider})</option>
                            ))}
                        </select>
                        <p className="text-xs text-gray-500 mt-1">用于高层规划和对话 (Used for high-level planning and chat).</p>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700">Vision Agent (Multimodal)</label>
                        <select 
                            className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 border p-2"
                            value={settings.system_vision_model_id || ''}
                            onChange={e => setSettings({...settings, system_vision_model_id: e.target.value})}
                        >
                            <option value="">选择模型...</option>
                            {rules.map(m => (
                                <option key={m.id} value={m.id}>{m.model_name} ({m.task_type})</option>
                            ))}
                        </select>
                         <p className="text-xs text-gray-500 mt-1">用于图像分析和视觉上下文 (Used for image analysis and visual context).</p>
                    </div>
                </div>

                <div className="mt-8 border-t pt-4">
                    <button 
                        onClick={handleSave}
                        className="bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700"
                    >
                        保存设置 (Save)
                    </button>
                </div>
            </div>
        </div>
    );
}
