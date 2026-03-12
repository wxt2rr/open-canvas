export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
export const CLICK_SUGGEST_URL = process.env.NEXT_PUBLIC_CLICK_SUGGEST_URL || 'http://localhost:9527';
export const OCR_URL = process.env.NEXT_PUBLIC_OCR_URL || 'http://localhost:8002';
export const AGENT_URL = process.env.NEXT_PUBLIC_AGENT_URL || 'http://localhost:8010';

export interface User {
  id: string;
  username: string;
}

export interface Project {
  id: string;
  name: string;
  updated_at: string;
  thumbnail?: string;
}

interface ApiError {
  error: string;
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = localStorage.getItem('auth-storage')
    ? JSON.parse(localStorage.getItem('auth-storage')!).state.token
    : null;

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (token) {
    (headers as any)['Authorization'] = `Bearer ${token}`;
  }

  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint}`;

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
    throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
  }

  return response.json();
}

export const api = {
  auth: {
    register: (username: string, password: string) =>
      request<{ user: User; token: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      }),
    login: (username: string, password: string) =>
      request<{ user: User; token: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      }),
    me: () => request<{ user: User }>('/auth/me'),
  },
  projects: {
    list: () => request<Project[]>('/projects'),
    create: (name: string) =>
      request<{ id: string; name: string }>('/projects', {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    get: (id: string) => request<any>(`/projects/${id}`),
    update: (id: string, data: any) => request<{ success: boolean }>(`/projects/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
    }),
    delete: (id: string) => request<{ success: boolean }>(`/projects/${id}`, { method: 'DELETE' }),
  },
  agent: {
    clickSuggest: (data: { id: string; image_base64: string; point: number[]; lang: string }) =>
      request<{ suggestions: any[] }>(`${CLICK_SUGGEST_URL}/v1/vision/click_suggest`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    ocrDetect: (data: { image_base64: string }) =>
      request<{ texts: any[] }>(`${OCR_URL}/ocr/detect`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    modifyText: (data: { image_base64: string; prompt: string; target_model_id?: string }) =>
        request<any>(`${AGENT_URL}/tools/edit-text`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),
    editImage: (data: { image_base64: string; prompt: string; mask_base64?: string; model_id?: string; size?: string }) =>
        request<any>(`${AGENT_URL}/tools/edit-image`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),
    removeBackground: (data: { image_base64: string; model_id?: string }) =>
        request<any>(`${AGENT_URL}/tools/remove-background`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),
    getTasks: (taskIds: string[]) =>
        request<{ tasks: any[] }>(`${AGENT_URL}/tasks/batch`, {
            method: 'POST',
            body: JSON.stringify({ task_ids: taskIds }),
        }),
    run: (data: any) =>
        request<any>(`${AGENT_URL}/run`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),
  },
  billing: {
    getBalance: () => request<{ balance: number }>('/billing/balance'),
    recharge: (amount: number) => request<{ success: boolean; balance: number }>('/billing/recharge', {
        method: 'POST',
        body: JSON.stringify({ amount })
    }),
    getTransactions: () => request<any[]>('/billing/transactions'),
  }
};
