import { Routes, Route, Link, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, CreditCard, Settings, Database, Sliders } from 'lucide-react';
import { clsx } from 'clsx';
import { useState, useEffect, FormEvent } from 'react';
import { api } from './lib/api';
import UsersPage from './pages/Users';
import PricingPage from './pages/Pricing';
import ProvidersPage from './pages/Providers';
import SettingsPage from './pages/Settings';

function Sidebar() {
  const location = useLocation();
  const links = [
    { to: '/', label: '用户与积分', icon: Users },
    { to: '/pricing', label: '模型定价与配置', icon: CreditCard },
    { to: '/providers', label: '模型供应商管理', icon: Database },
    { to: '/settings', label: '系统设置', icon: Settings },
  ];

  return (
    <div className="w-64 bg-gray-900 text-white min-h-screen flex flex-col p-4">
      <div className="text-xl font-bold mb-8 px-4">Lovart 管理后台</div>
      <nav className="space-y-2">
        {links.map((link) => {
          const Icon = link.icon;
          const isActive = location.pathname === link.to;
          return (
            <Link
              key={link.to}
              to={link.to}
              className={clsx(
                "flex items-center space-x-3 px-4 py-2 rounded-lg transition-colors",
                isActive ? "bg-blue-600 text-white" : "text-gray-400 hover:text-white hover:bg-gray-800"
              )}
            >
              <Icon size={20} />
              <span>{link.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const checkAuth = async () => {
      const storedKey = localStorage.getItem('adminTempKey');
      if (storedKey) {
        try {
          // Verify token by making a request
          await api.users.list();
          setIsAuthenticated(true);
        } catch (e) {
          console.error('Auth check failed:', e);
          localStorage.removeItem('adminTempKey');
          setIsAuthenticated(false);
        }
      }
      setIsLoading(false);
    };
    checkAuth();
  }, []);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    
    if (key.trim()) {
      setIsLoading(true);
      
      try {
        const { token } = await api.auth.login(key.trim());
        localStorage.setItem('adminTempKey', token);
        setIsAuthenticated(true);
      } catch (e) {
        console.error('Login failed:', e);
        localStorage.removeItem('adminTempKey');
        setError('Invalid Access Key');
        setIsAuthenticated(false);
      } finally {
        setIsLoading(false);
      }
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <div className="text-gray-500">加载中...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <div className="bg-white p-8 rounded-lg shadow-md w-96">
          <h1 className="text-2xl font-bold mb-6 text-center">管理员登录</h1>
          <form onSubmit={handleLogin} className="space-y-4">
            {error && (
              <div className="bg-red-50 text-red-500 p-3 rounded text-sm text-center">
                {error}
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                访问密钥
              </label>
              <input
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="请输入管理密钥"
              />
            </div>
            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-blue-600 text-white py-2 rounded-md hover:bg-blue-700 transition-colors disabled:bg-blue-400"
            >
              {isLoading ? '验证中...' : '登录'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-gray-100">
      <Sidebar />
      <main className="flex-1 p-8 overflow-auto">
        <Routes>
          <Route path="/" element={<UsersPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/providers" element={<ProvidersPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </main>
    </div>
  );
}

export default App;
