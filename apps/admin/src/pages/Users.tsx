import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export default function UsersPage() {
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadUsers();
  }, []);

  async function loadUsers() {
    try {
      const data = await api.users.list();
      setUsers(data);
    } catch (e) {
      console.error(e);
      alert('加载用户失败');
    } finally {
      setLoading(false);
    }
  }

  async function handleUpdateBalance(userId: string, currentBalance: number) {
    const newBalanceStr = prompt('请输入新余额:', currentBalance.toString());
    if (newBalanceStr === null) return;
    
    const newBalance = parseInt(newBalanceStr);
    if (isNaN(newBalance)) {
      alert('请输入有效数字');
      return;
    }

    try {
      await api.users.updateBalance(userId, newBalance);
      await loadUsers();
    } catch (e) {
      console.error(e);
      alert('更新余额失败');
    }
  }

  if (loading) return <div>加载中...</div>;

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">用户管理</h1>
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">用户ID</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">用户名</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">余额</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">创建时间</th>
              <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">操作</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {users.map((user) => (
              <tr key={user.id}>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{user.id}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">{user.username}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 font-bold">{user.balance ?? 0}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{new Date(user.created_at).toLocaleDateString()}</td>
                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                  <button
                    onClick={() => handleUpdateBalance(user.id, user.balance ?? 0)}
                    className="text-indigo-600 hover:text-indigo-900"
                  >
                    修改余额
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
