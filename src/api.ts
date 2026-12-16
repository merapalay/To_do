import type { Team, Todo, User } from './types'

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    credentials: 'same-origin',
    ...options,
  })

  if (res.status === 204) {
    return undefined as T
  }

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const message = typeof (data as { error?: unknown }).error === 'string' ? (data as { error: string }).error : 'Request failed'
    throw new Error(message)
  }
  return data as T
}

export function apiMe(): Promise<{ user: User }> {
  return request('/api/auth/me')
}

export function apiSignup(name: string, email: string, password: string): Promise<{ user: User }> {
  return request('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  })
}

export function apiLogin(email: string, password: string): Promise<{ user: User }> {
  return request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export function apiLogout(): Promise<void> {
  return request('/api/auth/logout', { method: 'POST' })
}

export function apiGetTeams(): Promise<{ teams: Team[] }> {
  return request('/api/teams')
}

export function apiCreateTeam(name: string): Promise<{ team: Team }> {
  return request('/api/teams', {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function apiAddTeamMember(teamId: string, email: string): Promise<{ team: Team }> {
  return request(`/api/teams/${encodeURIComponent(teamId)}/members`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
}

export function apiRemoveTeamMember(teamId: string, userId: string): Promise<{ team: Team }> {
  return request(`/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  })
}

export function apiGetTasks(scope: 'personal' | 'team', teamId?: string): Promise<{ tasks: Todo[] }> {
  const params = new URLSearchParams({ scope })
  if (scope === 'team' && teamId) params.set('teamId', teamId)
  return request(`/api/tasks?${params.toString()}`)
}

export function apiCreateTask(payload: {
  scope: 'personal' | 'team'
  teamId?: string | null
  text: string
  dueAt: number | null
  assignedToUserId?: string | null
  parts: Todo['parts']
  notes: Todo['notes']
  completed: boolean
}): Promise<{ task: Todo }> {
  return request('/api/tasks', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function apiUpdateTask(
  id: string,
  payload: Partial<Pick<Todo, 'text' | 'completed' | 'dueAt' | 'assignedToUserId' | 'parts' | 'notes'>>,
): Promise<{ task: Todo }> {
  return request(`/api/tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function apiDeleteTask(id: string): Promise<void> {
  return request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
