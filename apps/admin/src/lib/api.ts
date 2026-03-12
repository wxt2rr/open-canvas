const API_URL = 'http://localhost:8000';

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const url = `${API_URL}${path}`;
  const token = localStorage.getItem('adminTempKey') || '';
  
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-token': token,
      ...options.headers,
    },
  });

  if (response.status === 401) {
    // If not on login page, clear token and reload
    if (localStorage.getItem('adminTempKey')) {
        localStorage.removeItem('adminTempKey');
        window.location.reload();
    }
    throw new Error('Unauthorized');
  }

  if (!response.ok) {
    const error = await response.text();
    throw new Error(error || response.statusText);
  }

  return response.json();
}

export const api = {
  auth: {
    login: async (key: string) => {
        const res = await fetch(`${API_URL}/admin/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key })
        })
        if (!res.ok) throw new Error('Login failed')
        return res.json() as Promise<{ token: string }>
    }
  },
  users: {
    list: () => request<any[]>('/admin/users'), // We might need to implement this endpoint
    updateBalance: (userId: string, balance: number) => request(`/admin/users/${userId}/balance`, {
      method: 'POST',
      body: JSON.stringify({ balance })
    })
  },
  pricing: {
    list: () => request<any[]>('/billing/pricing'),
    update: (id: string, data: any) => request(`/billing/pricing/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),
    create: (data: any) => request('/billing/pricing', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
    delete: (id: string) => request(`/billing/pricing/${id}`, {
      method: 'DELETE'
    })
  },
  providers: {
    list: () => request<any[]>('/billing/providers'),
    create: (data: any) => request('/billing/providers', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
    update: (id: string, data: any) => request(`/billing/providers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),
    delete: (id: string) => request(`/billing/providers/${id}`, {
      method: 'DELETE'
    })
  },
  implementations: {
    list: (modelId: string) => request<any[]>(`/billing/models/${modelId}/implementations`),
    create: (modelId: string, data: any) => request(`/billing/models/${modelId}/implementations`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),
    delete: (modelId: string, implId: string) => request(`/billing/models/${modelId}/implementations/${implId}`, {
      method: 'DELETE'
    })
  },
  settings: {
    get: () => request<Record<string, string>>('/admin/settings'),
    update: (settings: Record<string, string>) => request('/admin/settings', {
      method: 'POST',
      body: JSON.stringify({ settings })
    })
  }
};
