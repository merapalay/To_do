import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  apiAddTeamMember,
  apiCreateTask,
  apiCreateTeam,
  apiDeleteTask,
  apiGetTasks,
  apiGetTeams,
  apiLogin,
  apiLogout,
  apiMe,
  apiRemoveTeamMember,
  apiSignup,
  apiUpdateTask,
} from './api'
import type { Filter, Team, Todo, TodoNote, TodoPart, User } from './types'

type Theme = 'light' | 'dark'

const THEME_STORAGE_KEY = 'todo-step-theme'

function getInitialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // Storage may be unavailable; fall back to the system preference.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function formatDate(date: Date): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(date)
  } catch {
    return date.toDateString()
  }
}

function formatTime(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(timestamp))
  } catch {
    return ''
  }
}

function formatDateTime(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(timestamp))
  } catch {
    return new Date(timestamp).toLocaleString()
  }
}

function formatNoteDateTime(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(timestamp))
  } catch {
    return new Date(timestamp).toLocaleString()
  }
}

function toDateTimeLocalValue(timestamp: number): string {
  const d = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  const yyyy = d.getFullYear()
  const mm = pad(d.getMonth() + 1)
  const dd = pad(d.getDate())
  const hh = pad(d.getHours())
  const min = pad(d.getMinutes())
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`
}

function parseDateTimeLocalValue(value: string): number | null {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

function truncateForLabel(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length > 60) return `${trimmed.slice(0, 57)}...`
  return trimmed
}

type NamedUser = { name?: string; email: string }

function hasDisplayName(user: NamedUser): boolean {
  return Boolean((user.name || '').trim())
}

function displayName(user: NamedUser): string {
  return (user.name || '').trim() || user.email
}

function isOverdue(task: Todo, now: number): boolean {
  return task.dueAt !== null && task.dueAt < now && !task.completed
}

function isAssignmentLockedForUser(task: Todo, userId: string): boolean {
  if (!task.assignedToUserId) return false
  const lockOwner = task.assignedByUserId || task.ownerUserId
  return lockOwner !== userId
}

function getProgress(task: Todo): { done: number; total: number; percent: number } {
  const total = task.parts.length
  const done = task.parts.filter((p) => p.done).length
  const percent = total === 0 ? 0 : Math.round((done / total) * 100)
  return { done, total, percent }
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'completed', label: 'Completed' },
]

type AuthMode = 'signin' | 'signup'
type Workspace = { type: 'personal' } | { type: 'team'; teamId: string }

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message
  return fallback
}

function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null)
  const [authLoading, setAuthLoading] = useState(true)

  const [authMode, setAuthMode] = useState<AuthMode>('signin')
  const [authName, setAuthName] = useState('')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authBusy, setAuthBusy] = useState(false)

  const [teams, setTeams] = useState<Team[]>([])
  const [teamsLoading, setTeamsLoading] = useState(false)
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace>({ type: 'personal' })

  const [tasks, setTasks] = useState<Todo[]>([])
  const [tasksLoading, setTasksLoading] = useState(false)
  const [tasksError, setTasksError] = useState('')

  const [filter, setFilter] = useState<Filter>('all')
  const [inputValue, setInputValue] = useState('')
  const [dueInput, setDueInput] = useState('')
  const [assigneeDraft, setAssigneeDraft] = useState('')
  const [hint, setHint] = useState('')
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [partDrafts, setPartDrafts] = useState<Record<string, string>>({})
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({})
  const [now, setNow] = useState(() => Date.now())
  const [theme, setTheme] = useState<Theme>(getInitialTheme)

  const [newTeamName, setNewTeamName] = useState('')
  const [teamActionError, setTeamActionError] = useState('')
  const [teamActionBusy, setTeamActionBusy] = useState(false)
  const [memberEmailDrafts, setMemberEmailDrafts] = useState<Record<string, string>>({})
  const [memberActionBusyTeamId, setMemberActionBusyTeamId] = useState<string | null>(null)

  // Keep "overdue" state reasonably fresh.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  // Apply the selected theme to the document and remember it for next time.
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Ignore storage failures (private browsing, etc.).
    }
  }, [theme])

  // Auto-clear hint
  useEffect(() => {
    if (!hint) return
    const timer = window.setTimeout(() => setHint(''), 2600)
    return () => window.clearTimeout(timer)
  }, [hint])

  // Restore session
  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await apiMe()
        if (!cancelled) {
          setCurrentUser(res.user)
        }
      } catch {
        if (!cancelled) setCurrentUser(null)
      } finally {
        if (!cancelled) setAuthLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function loadTeams(selectTeamId?: string) {
    setTeamsLoading(true)
    try {
      const res = await apiGetTeams()
      setTeams(res.teams)
      if (selectTeamId) {
        setActiveWorkspace({ type: 'team', teamId: selectTeamId })
      } else {
        setActiveWorkspace((prev) => {
          if (prev.type === 'personal') return prev
          const exists = res.teams.some((t) => t.id === prev.teamId)
          return exists ? prev : { type: 'personal' }
        })
      }
      return res.teams
    } catch (err) {
      setTeamActionError(getErrorMessage(err, 'Could not load teams.'))
      return []
    } finally {
      setTeamsLoading(false)
    }
  }

  async function loadTasks(workspace: Workspace) {
    setTasksLoading(true)
    setTasksError('')
    try {
      const res =
        workspace.type === 'personal'
          ? await apiGetTasks('personal')
          : await apiGetTasks('team', workspace.teamId)
      setTasks(res.tasks)
    } catch (err) {
      setTasks([])
      setTasksError(getErrorMessage(err, 'Could not load tasks.'))
    } finally {
      setTasksLoading(false)
    }
  }

  // Load teams when signed in
  useEffect(() => {
    if (!currentUser) {
      setTeams([])
      setActiveWorkspace({ type: 'personal' })
      setTasks([])
      return
    }
    void loadTeams()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id])

  // Load tasks when workspace changes (and user is signed in)
  useEffect(() => {
    if (!currentUser) return
    if (activeWorkspace.type === 'team') {
      const exists = teams.some((t) => t.id === activeWorkspace.teamId)
      // If teams haven't loaded yet, wait for them; otherwise only load if team exists.
      if (!exists && teamsLoading) return
      if (!exists && teams.length > 0) {
        setActiveWorkspace({ type: 'personal' })
        return
      }
      if (!exists && teams.length === 0 && !teamsLoading) {
        // Could be a stale workspace; let loadTeams resolve it.
      }
    }
    void loadTasks(activeWorkspace)
    setFilter('all')
    setExpandedIds({})
    setPartDrafts({})
    setNoteDrafts({})
    setAssigneeDraft('')
    setHint('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, activeWorkspace.type, activeWorkspace.type === 'team' ? activeWorkspace.teamId : 'personal', teamsLoading])

  const activeTeam = useMemo(() => {
    if (activeWorkspace.type !== 'team') return null
    return teams.find((t) => t.id === activeWorkspace.teamId) ?? null
  }, [teams, activeWorkspace])

  const activeCount = useMemo(() => tasks.filter((t) => !t.completed).length, [tasks])
  const completedCount = tasks.length - activeCount
  const overdueCount = useMemo(() => tasks.filter((t) => isOverdue(t, now)).length, [tasks, now])
  const pendingCount = Math.max(0, activeCount - overdueCount)
  const clearableCompletedCount = useMemo(
    () => tasks.filter((t) => t.completed && !isAssignmentLockedForUser(t, currentUser?.id || '')).length,
    [tasks, currentUser?.id],
  )

  const filteredTasks = useMemo(() => {
    if (filter === 'pending') return tasks.filter((t) => !t.completed && !isOverdue(t, now))
    if (filter === 'overdue') return tasks.filter((t) => isOverdue(t, now))
    if (filter === 'completed') return tasks.filter((t) => t.completed)
    return tasks
  }, [tasks, filter, now])

  const todayLabel = useMemo(() => formatDate(new Date()), [])

  function resetTaskUiState() {
    setInputValue('')
    setDueInput('')
    setAssigneeDraft('')
    setHint('')
    setPartDrafts({})
    setNoteDrafts({})
  }

  async function handleAuthSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setAuthError('')

    const name = authName.trim()
    const email = authEmail.trim().toLowerCase()
    const password = authPassword
    if (authMode === 'signup' && !name) {
      setAuthError('Please enter your name.')
      return
    }
    if (authMode === 'signup' && name.length > 60) {
      setAuthError('Name must be 60 characters or fewer.')
      return
    }
    if (!isValidEmail(email)) {
      setAuthError('Please enter a valid email address.')
      return
    }
    if (password.length < 6) {
      setAuthError('Password must be at least 6 characters.')
      return
    }

    setAuthBusy(true)
    try {
      const res = authMode === 'signup' ? await apiSignup(name, email, password) : await apiLogin(email, password)
      setCurrentUser(res.user)
      setAuthPassword('')
      setAuthName(res.user.name || name)
      setAuthEmail(email)
      setAuthError('')
      setActiveWorkspace({ type: 'personal' })
    } catch (err) {
      setAuthError(getErrorMessage(err, 'Authentication failed.'))
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleSignOut() {
    try {
      await apiLogout()
    } catch {
      // Clear local state anyway so the user isn't stuck.
    } finally {
      setCurrentUser(null)
      setTeams([])
      setTasks([])
      setActiveWorkspace({ type: 'personal' })
      resetTaskUiState()
      setFilter('all')
      setExpandedIds({})
      setTeamActionError('')
      setAuthPassword('')
      setAuthName('')
    }
  }

  async function handleCreateTeam(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const name = newTeamName.trim()
    if (!name) {
      setTeamActionError('Please enter a team name.')
      return
    }
    setTeamActionBusy(true)
    setTeamActionError('')
    try {
      const res = await apiCreateTeam(name)
      setNewTeamName('')
      await loadTeams(res.team.id)
    } catch (err) {
      setTeamActionError(getErrorMessage(err, 'Could not create team.'))
    } finally {
      setTeamActionBusy(false)
    }
  }

  async function handleAddMember(teamId: string) {
    const email = (memberEmailDrafts[teamId] || '').trim().toLowerCase()
    if (!isValidEmail(email)) {
      setTeamActionError('Enter a valid email address to add a team member.')
      return
    }
    setMemberActionBusyTeamId(teamId)
    setTeamActionError('')
    try {
      const res = await apiAddTeamMember(teamId, email)
      setTeams((prev) => prev.map((t) => (t.id === teamId ? res.team : t)))
      setMemberEmailDrafts((prev) => ({ ...prev, [teamId]: '' }))
    } catch (err) {
      setTeamActionError(getErrorMessage(err, 'Could not add team member.'))
    } finally {
      setMemberActionBusyTeamId(null)
    }
  }

  async function handleRemoveMember(teamId: string, userId: string) {
    setMemberActionBusyTeamId(teamId)
    setTeamActionError('')
    try {
      const res = await apiRemoveTeamMember(teamId, userId)
      if (userId === currentUser?.id) {
        // Left the team
        await loadTeams()
        setActiveWorkspace({ type: 'personal' })
      } else {
        setTeams((prev) => prev.map((t) => (t.id === teamId ? res.team : t)))
      }
      if (assigneeDraft === userId) setAssigneeDraft('')
    } catch (err) {
      setTeamActionError(getErrorMessage(err, 'Could not update team member.'))
    } finally {
      setMemberActionBusyTeamId(null)
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!currentUser) return
    const trimmed = inputValue.trim()
    if (!trimmed) {
      setHint('Please type a task first.')
      return
    }

    const dueAt = parseDateTimeLocalValue(dueInput)
    if (dueInput && dueAt === null) {
      setHint('Please enter a valid deadline date and time.')
      return
    }

    try {
      const payload = {
        scope: activeWorkspace.type,
        teamId: activeWorkspace.type === 'team' ? activeWorkspace.teamId : null,
        text: trimmed,
        dueAt,
        assignedToUserId: activeWorkspace.type === 'team' ? (assigneeDraft || null) : null,
        parts: [] as TodoPart[],
        notes: [] as TodoNote[],
        completed: false,
      }
      const res = await apiCreateTask(payload)
      setTasks((prev) => [res.task, ...prev])
      setInputValue('')
      setDueInput('')
      setAssigneeDraft('')
      setHint('')
      if (filter === 'completed') setFilter('all')
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not add task.'))
    }
  }

  async function patchTask(taskId: string, payload: Partial<Pick<Todo, 'text' | 'completed' | 'dueAt' | 'assignedToUserId' | 'parts' | 'notes'>>) {
    const task = tasks.find((t) => t.id === taskId)
    if (
      task &&
      currentUser &&
      'assignedToUserId' in payload &&
      isAssignmentLockedForUser(task, currentUser.id)
    ) {
      throw new Error('Only the user who assigned this task can reassign or unassign it.')
    }
    const res = await apiUpdateTask(taskId, payload)
    setTasks((prev) => prev.map((t) => (t.id === taskId ? res.task : t)))
    return res.task
  }

  async function handleToggle(id: string) {
    const task = tasks.find((t) => t.id === id)
    if (!task) return
    try {
      await patchTask(id, { completed: !task.completed })
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not update task.'))
    }
  }

  async function handleDelete(id: string) {
    const task = tasks.find((t) => t.id === id)
    if (task && currentUser && isAssignmentLockedForUser(task, currentUser.id)) {
      setHint('Only the user who assigned this task can delete it.')
      return
    }
    try {
      await apiDeleteTask(id)
      setTasks((prev) => prev.filter((t) => t.id !== id))
      setExpandedIds((prev) => {
        if (!prev[id]) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not delete task.'))
    }
  }

  async function handleClearCompleted() {
    const completedTasks = tasks.filter((t) => t.completed && !isAssignmentLockedForUser(t, currentUser?.id || ''))
    if (completedTasks.length === 0) return
    try {
      await Promise.all(completedTasks.map((t) => apiDeleteTask(t.id)))
      setTasks((prev) => prev.filter((t) => !t.completed))
    } catch (err) {
      setHint(getErrorMessage(err, 'Some completed tasks could not be cleared.'))
      void loadTasks(activeWorkspace)
    }
  }

  function toggleExpanded(taskId: string) {
    setExpandedIds((prev) => ({ ...prev, [taskId]: !prev[taskId] }))
  }

  async function handleDueChange(taskId: string, value: string) {
    const dueAt = parseDateTimeLocalValue(value)
    try {
      await patchTask(taskId, { dueAt })
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not update deadline.'))
    }
  }

  async function handleClearDueDate(taskId: string) {
    try {
      await patchTask(taskId, { dueAt: null })
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not clear deadline.'))
    }
  }

  async function handleAssignTask(taskId: string, userId: string) {
    try {
      await patchTask(taskId, { assignedToUserId: userId || null })
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not update assignment.'))
    }
  }

  async function handleAddPart(taskId: string) {
    const task = tasks.find((t) => t.id === taskId)
    const draft = (partDrafts[taskId] || '').trim()
    if (!task || !draft) return
    const newPart: TodoPart = { id: generateId('p'), text: draft, done: false }
    try {
      await patchTask(taskId, { parts: [...task.parts, newPart] })
      setPartDrafts((prev) => ({ ...prev, [taskId]: '' }))
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not add part.'))
    }
  }

  async function handleTogglePart(taskId: string, partId: string) {
    const task = tasks.find((t) => t.id === taskId)
    if (!task) return
    try {
      await patchTask(taskId, {
        parts: task.parts.map((part) => (part.id === partId ? { ...part, done: !part.done } : part)),
      })
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not update part.'))
    }
  }

  async function handleDeletePart(taskId: string, partId: string) {
    const task = tasks.find((t) => t.id === taskId)
    if (!task) return
    try {
      await patchTask(taskId, { parts: task.parts.filter((part) => part.id !== partId) })
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not delete part.'))
    }
  }

  async function handleAddNote(taskId: string) {
    const task = tasks.find((t) => t.id === taskId)
    const draft = (noteDrafts[taskId] || '').trim()
    if (!task || !draft) return
    const note: TodoNote = { id: generateId('n'), text: draft, createdAt: Date.now() }
    try {
      await patchTask(taskId, { notes: [note, ...task.notes] })
      setNoteDrafts((prev) => ({ ...prev, [taskId]: '' }))
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not add note.'))
    }
  }

  async function handleDeleteNote(taskId: string, noteId: string) {
    const task = tasks.find((t) => t.id === taskId)
    if (!task) return
    try {
      await patchTask(taskId, { notes: task.notes.filter((note) => note.id !== noteId) })
    } catch (err) {
      setHint(getErrorMessage(err, 'Could not delete note.'))
    }
  }

  function getEmptyState() {
    if (tasks.length === 0) {
      return {
        title: activeWorkspace.type === 'team' ? 'No team tasks yet' : 'All clear for now',
        text:
          activeWorkspace.type === 'team'
            ? 'Add a team task so everyone can see progress and updates.'
            : 'Add a task above and it will show up here.',
      }
    }
    if (filter === 'pending') {
      return {
        title: 'No pending tasks',
        text:
          overdueCount > 0
            ? 'You have overdue tasks to review, but nothing else pending.'
            : completedCount > 0
              ? 'Everything is done. Nice work!'
              : 'Add a task above and it will show up here.',
      }
    }
    if (filter === 'overdue') {
      return {
        title: 'No overdue tasks',
        text: pendingCount > 0 ? 'You’re on track. Nothing is overdue right now.' : 'Nice job staying ahead of your deadlines.',
      }
    }
    if (filter === 'completed') {
      return {
        title: 'No completed tasks yet',
        text: activeCount > 0 ? 'Finish a task and it will appear here.' : 'Add a task above to get started.',
      }
    }
    return {
      title: 'All clear for now',
      text: 'Add a task above and it will show up here.',
    }
  }

  const emptyState = getEmptyState()
  const workspaceTitle = activeWorkspace.type === 'personal' ? 'My Tasks' : (activeTeam?.name || 'Team Tasks')
  const workspaceSubtitle =
    activeWorkspace.type === 'personal'
      ? 'Private tasks only you can see.'
      : 'Team tasks are shared. Everyone in this team can view and update them.'

  return (
    <>
      <div className="page-bg" aria-hidden="true">
        <span className="blob blob-a" />
        <span className="blob blob-b" />
      </div>

      <main className="app">
        <header className="app-header">
          <div className="header-top">
            <div>
              <p className="eyebrow">Stay on track</p>
              <h1 className="app-title">
                <span className="title-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 11l2 2 4-4" />
                    <path d="M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z" />
                  </svg>
                </span>
                My To-Do List
              </h1>
            </div>

            <div className="header-actions">
              <button
                type="button"
                className="btn-theme"
                onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                aria-pressed={theme === 'dark'}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {theme === 'dark' ? (
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
                  </svg>
                )}
                <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>

              {currentUser && (
                <div className="account-bar" aria-label="Account">
                  <div className="account-meta">
                    <span className="account-label">Signed in as</span>
                    <span className="account-name" title={displayName(currentUser)}>
                      {displayName(currentUser)}
                    </span>
                    <span className="account-email" title={currentUser.email}>
                      {currentUser.email}
                    </span>
                  </div>
                  <button type="button" className="btn-signout" onClick={() => void handleSignOut()}>
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>

          <p className="app-subtitle">A little space for the things that matter today.</p>
          <p className="date-display">{todayLabel}</p>
        </header>

        {authLoading ? (
          <section className="card auth-card" aria-label="Loading">
            <div className="auth-card-inner">
              <p className="auth-kicker">Loading</p>
              <h2 className="auth-title">Checking your account…</h2>
              <p className="auth-subtitle">Just a moment.</p>
            </div>
          </section>
        ) : !currentUser ? (
          <section className="card auth-card" aria-labelledby="auth-heading">
            <div className="auth-card-inner">
              <p className="auth-kicker">Personal & team workspace</p>
              <h2 id="auth-heading" className="auth-title">
                {authMode === 'signin' ? 'Welcome back' : 'Create your account'}
              </h2>
              <p className="auth-subtitle">
                {authMode === 'signin'
                  ? 'Sign in to access your personal tasks and team workspaces.'
                  : 'Create an account to manage personal tasks and collaborate in teams.'}
              </p>

              <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'signin'}
                  className={`auth-tab${authMode === 'signin' ? ' is-active' : ''}`}
                  onClick={() => {
                    setAuthMode('signin')
                    setAuthError('')
                  }}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'signup'}
                  className={`auth-tab${authMode === 'signup' ? ' is-active' : ''}`}
                  onClick={() => {
                    setAuthMode('signup')
                    setAuthError('')
                  }}
                >
                  Create account
                </button>
              </div>

              <form className="auth-form" onSubmit={(e) => void handleAuthSubmit(e)}>
                {authMode === 'signup' && (
                  <label className="auth-field">
                    <span className="auth-label">Your name</span>
                    <input
                      className="auth-input"
                      type="text"
                      autoComplete="name"
                      placeholder="e.g. Alex Morgan"
                      value={authName}
                      onChange={(e) => {
                        setAuthName(e.target.value)
                        if (authError) setAuthError('')
                      }}
                      maxLength={60}
                      required
                    />
                  </label>
                )}

                <label className="auth-field">
                  <span className="auth-label">Email</span>
                  <input
                    className="auth-input"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={authEmail}
                    onChange={(e) => {
                      setAuthEmail(e.target.value)
                      if (authError) setAuthError('')
                    }}
                    required
                  />
                </label>

                <label className="auth-field">
                  <span className="auth-label">Password</span>
                  <input
                    className="auth-input"
                    type="password"
                    autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                    placeholder={authMode === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                    value={authPassword}
                    onChange={(e) => {
                      setAuthPassword(e.target.value)
                      if (authError) setAuthError('')
                    }}
                    required
                    minLength={6}
                  />
                </label>

                {authError && (
                  <p className="auth-error" role="alert" aria-live="polite">
                    {authError}
                  </p>
                )}

                <button type="submit" className="btn-auth" disabled={authBusy}>
                  {authBusy ? 'Please wait...' : authMode === 'signin' ? 'Sign in' : 'Create account'}
                </button>
              </form>

              <p className="auth-note">
                <span className="auth-note-dot" aria-hidden="true" />
                <span>Accounts and shared team tasks are stored on the local app server (SQLite).</span>
              </p>
            </div>
          </section>
        ) : (
          <div className="workspace-shell">
            <aside className="sidebar card" aria-label="Workspace sidebar">
              <div className="sidebar-section">
                <p className="sidebar-heading">Workspace</p>
                <button
                  type="button"
                  className={`sidebar-item${activeWorkspace.type === 'personal' ? ' is-active' : ''}`}
                  onClick={() => setActiveWorkspace({ type: 'personal' })}
                >
                  <span className="sidebar-item-main">
                    <span className="sidebar-item-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Z" />
                        <path d="M4 20a8 8 0 0 1 16 0" strokeLinecap="round" />
                      </svg>
                    </span>
                    <span className="sidebar-item-label">My Tasks</span>
                  </span>
                  <span className="sidebar-item-badge">Private</span>
                </button>
              </div>

              <div className="sidebar-section">
                <div className="sidebar-section-head">
                  <p className="sidebar-heading">Teams</p>
                  {teamsLoading && <span className="sidebar-subtle">Loading…</span>}
                </div>

                <div className="sidebar-team-list">
                  {teams.length === 0 && !teamsLoading ? (
                    <p className="sidebar-empty">No teams yet. Create one to collaborate.</p>
                  ) : (
                    teams.map((team) => {
                      const isActive = activeWorkspace.type === 'team' && activeWorkspace.teamId === team.id
                      return (
                        <button
                          key={team.id}
                          type="button"
                          className={`sidebar-item sidebar-item-team${isActive ? ' is-active' : ''}`}
                          onClick={() => setActiveWorkspace({ type: 'team', teamId: team.id })}
                          title={team.name}
                        >
                          <span className="sidebar-item-main">
                            <span className="sidebar-item-icon" aria-hidden="true">
                              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                                <path d="M8 10a3 3 0 1 0-3-3 3 3 0 0 0 3 3Z" />
                                <path d="M17 11a2.5 2.5 0 1 0-2.5-2.5A2.5 2.5 0 0 0 17 11Z" />
                                <path d="M3 20a5 5 0 0 1 10 0" strokeLinecap="round" />
                                <path d="M14 20a4 4 0 0 1 7 0" strokeLinecap="round" />
                              </svg>
                            </span>
                            <span className="sidebar-item-label">{team.name}</span>
                          </span>
                          <span className="sidebar-item-badge">{team.myRole === 'host' ? 'Host' : 'Team'}</span>
                        </button>
                      )
                    })
                  )}
                </div>
              </div>

              <div className="sidebar-section sidebar-section-create">
                <p className="sidebar-heading">Create a team</p>
                <form className="sidebar-create-form" onSubmit={(e) => void handleCreateTeam(e)}>
                  <label className="sr-only" htmlFor="newTeamName">Team name</label>
                  <input
                    id="newTeamName"
                    className="sidebar-input"
                    type="text"
                    placeholder="Team name"
                    value={newTeamName}
                    onChange={(e) => {
                      setNewTeamName(e.target.value)
                      if (teamActionError) setTeamActionError('')
                    }}
                    maxLength={60}
                  />
                  <button type="submit" className="btn-secondary sidebar-create-btn" disabled={teamActionBusy}>
                    {teamActionBusy ? 'Creating...' : 'Create'}
                  </button>
                </form>
                <p className="sidebar-subtle sidebar-help">
                  You’ll be the host. Add members by their email after creating the team.
                </p>
                {teamActionError && <p className="sidebar-error" role="alert">{teamActionError}</p>}
              </div>
            </aside>

            <section className="card workspace-main" aria-labelledby="tasks-heading">
              <div className="workspace-main-head">
                <div>
                  <p className="workspace-kicker">{activeWorkspace.type === 'personal' ? 'Personal workspace' : 'Team workspace'}</p>
                  <h2 id="tasks-heading" className="workspace-title">{workspaceTitle}</h2>
                  <p className="workspace-subtitle">{workspaceSubtitle}</p>
                </div>
                {activeWorkspace.type === 'team' && activeTeam && (
                  <div className="workspace-pill">
                    <span className="workspace-pill-dot" aria-hidden="true" />
                    <span>{activeTeam.members.length} member{activeTeam.members.length === 1 ? '' : 's'}</span>
                  </div>
                )}
              </div>

              {activeWorkspace.type === 'team' && activeTeam && (
                <div className="team-panel">
                  <div className="team-panel-top">
                    <div>
                      <h3 className="team-panel-title">Team members</h3>
                      <p className="team-panel-subtitle">
                        Everyone in this team can see and update team tasks.
                        Once a task is assigned, only the user who assigned it can reassign or delete it.
                        {activeTeam.myRole === 'host' ? ' As host, you can add members by email.' : ''}
                      </p>
                    </div>
                    {activeTeam.myRole !== 'host' && (
                      <button
                        type="button"
                        className="btn-link team-leave-btn"
                        onClick={() => void handleRemoveMember(activeTeam.id, currentUser.id)}
                        disabled={memberActionBusyTeamId === activeTeam.id}
                      >
                        Leave team
                      </button>
                    )}
                  </div>

                  <div className="member-list">
                    {activeTeam.members.map((member) => (
                      <div key={member.id} className="member-chip">
                        <span className="member-avatar" aria-hidden="true">
                          {displayName(member).slice(0, 1).toUpperCase()}
                        </span>
                        <span className="member-identity">
                          {hasDisplayName(member) && (
                            <span className="member-name" title={member.name}>{member.name}</span>
                          )}
                          <span className="member-email" title={member.email}>{member.email}</span>
                        </span>
                        <span className={`member-role ${member.role === 'host' ? 'is-host' : ''}`}>
                          {member.role === 'host' ? 'Host' : 'Member'}
                        </span>
                        {activeTeam.myRole === 'host' && member.id !== currentUser.id && (
                          <button
                            type="button"
                            className="member-remove-btn"
                            onClick={() => void handleRemoveMember(activeTeam.id, member.id)}
                            disabled={memberActionBusyTeamId === activeTeam.id}
                            aria-label={`Remove ${member.email} from team`}
                            title="Remove member"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {activeTeam.myRole === 'host' && (
                    <div className="team-add-member">
                      <label className="sr-only" htmlFor={`add-member-${activeTeam.id}`}>Add member by email</label>
                      <input
                        id={`add-member-${activeTeam.id}`}
                        className="mini-input team-add-member-input"
                        type="email"
                        placeholder="Add member by email (they must have an account)"
                        value={memberEmailDrafts[activeTeam.id] || ''}
                        onChange={(e) => {
                          setMemberEmailDrafts((prev) => ({ ...prev, [activeTeam.id]: e.target.value }))
                          if (teamActionError) setTeamActionError('')
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            void handleAddMember(activeTeam.id)
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void handleAddMember(activeTeam.id)}
                        disabled={memberActionBusyTeamId === activeTeam.id}
                      >
                        {memberActionBusyTeamId === activeTeam.id ? 'Adding...' : 'Add member'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <form className="add-form add-form-stacked" onSubmit={(e) => void handleSubmit(e)} autoComplete="off">
                <div className="add-form-main">
                  <label className="sr-only" htmlFor="taskInput">New task</label>
                  <div className="input-wrap">
                    <span className="input-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </span>
                    <input
                      id="taskInput"
                      className="task-input"
                      type="text"
                      placeholder={activeWorkspace.type === 'team' ? 'Add a team task...' : 'What needs to be done?'}
                      maxLength={200}
                      value={inputValue}
                      onChange={(e) => {
                        setInputValue(e.target.value)
                        if (hint) setHint('')
                      }}
                      spellCheck={false}
                    />
                  </div>
                  <button type="submit" className="btn-add">
                    <span>Add task</span>
                  </button>
                </div>

                <div className="add-form-meta">
                  <label className="due-field" htmlFor="dueInput">
                    <span className="due-field-label">Deadline (optional)</span>
                    <input
                      id="dueInput"
                      className="due-input"
                      type="datetime-local"
                      value={dueInput}
                      onChange={(e) => {
                        setDueInput(e.target.value)
                        if (hint) setHint('')
                      }}
                    />
                  </label>
                  {activeWorkspace.type === 'team' && (
                    <label className="assignee-field" htmlFor="newTaskAssignee">
                      <span className="due-field-label">Assign to (optional)</span>
                      <select
                        id="newTaskAssignee"
                        className="assign-select"
                        value={assigneeDraft}
                        onChange={(e) => {
                          setAssigneeDraft(e.target.value)
                          if (hint) setHint('')
                        }}
                      >
                        <option value="">Unassigned</option>
                        {(activeTeam?.members || []).map((member) => (
                          <option key={member.id} value={member.id}>
                            {displayName(member)} ({member.email})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <p className="add-form-meta-hint">
                    {activeWorkspace.type === 'team'
                      ? 'Team tasks are visible to all team members. Once assigned, only the assigner can reassign or delete them.'
                      : 'Personal tasks are private to your account.'}
                  </p>
                </div>
              </form>

              <p className="form-hint" role="status" aria-live="polite">
                {hint || tasksError}
              </p>

              <div className="toolbar">
                <div className="filters" role="group" aria-label="Filter tasks">
                  {FILTERS.map((item) => {
                    const isActive = filter === item.value
                    const count =
                      item.value === 'all'
                        ? tasks.length
                        : item.value === 'pending'
                          ? pendingCount
                          : item.value === 'overdue'
                            ? overdueCount
                            : completedCount
                    return (
                      <button
                        key={item.value}
                        type="button"
                        className={`filter-btn${isActive ? ' active' : ''}`}
                        aria-pressed={isActive}
                        onClick={() => setFilter(item.value)}
                      >
                        <span className="filter-label">{item.label}</span>
                        <span className="filter-count" aria-hidden="true">{count}</span>
                      </button>
                    )
                  })}
                </div>

                <p className="task-count" aria-live="polite">
                  <span>{pendingCount}</span> pending <span className="task-count-sep">/</span> <span>{overdueCount}</span> overdue
                </p>
              </div>

              <div className="list-wrap">
                {tasksLoading ? (
                  <div className="empty-state is-visible">
                    <h2 className="empty-title">Loading tasks…</h2>
                    <p className="empty-text">Fetching the latest tasks for this workspace.</p>
                  </div>
                ) : filteredTasks.length > 0 ? (
                  <ul className="task-list" aria-label="To-do items">
                    {filteredTasks.map((task) => {
                      const expanded = Boolean(expandedIds[task.id])
                      const overdue = isOverdue(task, now)
                      const progress = getProgress(task)
                      const partDraft = partDrafts[task.id] || ''
                      const noteDraft = noteDrafts[task.id] || ''
                      const detailsId = `details-${task.id}`
                      const isMine = task.ownerUserId === currentUser.id
                      const ownerLabel = displayName(task)
                      const assigneeLabel = task.assignedToEmail
                        ? displayName({ name: task.assignedToName, email: task.assignedToEmail })
                        : ''
                      const assignerLabel = task.assignedByEmail
                        ? displayName({ name: task.assignedByName, email: task.assignedByEmail })
                        : displayName(task)
                      const isLocked = Boolean(task.assignedToUserId)
                      const lockedByOther = isAssignmentLockedForUser(task, currentUser.id)

                      return (
                        <li
                          key={task.id}
                          className={`task-item${task.completed ? ' is-completed' : ''}${overdue ? ' is-overdue' : ''}${expanded ? ' is-expanded' : ''}${isLocked ? ' is-locked' : ''}${lockedByOther ? ' is-assignment-locked' : ''}`}
                        >
                          <div className="task-main">
                            <div className="task-check">
                              <input
                                id={`task-${task.id}`}
                                className="task-checkbox"
                                type="checkbox"
                                checked={task.completed}
                                onChange={() => void handleToggle(task.id)}
                                aria-label={`Mark "${truncateForLabel(task.text)}" as ${task.completed ? 'incomplete' : 'complete'}`}
                              />
                              <span className="check-ui" aria-hidden="true">
                                <svg viewBox="0 0 12 12">
                                  <path d="M2 6l2.5 2.5L10 3" />
                                </svg>
                              </span>
                            </div>

                            <div className="task-content">
                              <label className="task-text" htmlFor={`task-${task.id}`}>
                                {task.text}
                              </label>
                              <div className="task-meta-row">
                                <span className={`status-badge ${task.completed ? 'is-completed' : overdue ? 'is-overdue' : 'is-pending'}`}>
                                  {task.completed ? 'Completed' : overdue ? 'Overdue' : 'Pending'}
                                </span>
                                {activeWorkspace.type === 'team' && (
                                  <>
                                    <span className={`owner-badge ${isMine ? 'is-mine' : ''}`} title={`${ownerLabel} (${task.ownerEmail})`}>
                                      {isMine ? `You · ${ownerLabel}` : ownerLabel}
                                    </span>
                                    {assigneeLabel && (
                                      <span className={`assignee-badge ${task.assignedToUserId === currentUser.id ? 'is-mine' : ''}`} title={`Assigned to ${assigneeLabel} (${task.assignedToEmail})`}>
                                        Assigned to {task.assignedToUserId === currentUser.id ? 'you' : assigneeLabel}
                                      </span>
                                    )}
                                    {isLocked && (
                                      <span className={`lock-badge ${lockedByOther ? '' : 'is-mine'}`} title={lockedByOther ? `Only ${assignerLabel} can reassign or delete this task` : 'Only you can reassign or delete this task while it is assigned'}>
                                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                          <rect x="5" y="10" width="14" height="10" rx="2" />
                                          <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                                        </svg>
                                        {lockedByOther ? `Assignment locked by ${assignerLabel}` : 'Assignment locked by you'}
                                      </span>
                                    )}
                                  </>
                                )}
                                <span className="task-meta">Added {formatTime(task.createdAt)}</span>
                                {task.dueAt !== null && (
                                  <span className={`due-badge${overdue ? ' is-overdue' : ''}${task.completed ? ' is-completed' : ''}`}>
                                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                                      <circle cx="12" cy="12" r="8" />
                                      <path d="M12 8v4l2.5 2.5" strokeLinecap="round" />
                                    </svg>
                                    <span>
                                      {overdue ? 'Overdue: ' : 'Due: '}
                                      {formatDateTime(task.dueAt)}
                                    </span>
                                  </span>
                                )}
                                {progress.total > 0 && (
                                  <span className="progress-pill" aria-label={`${progress.done} of ${progress.total} parts done`}>
                                    {progress.done}/{progress.total} parts
                                  </span>
                                )}
                                {task.notes.length > 0 && (
                                  <span className="notes-pill">
                                    {task.notes.length} {task.notes.length === 1 ? 'note' : 'notes'}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="task-actions">
                              <button
                                type="button"
                                className={`btn-details${expanded ? ' is-open' : ''}`}
                                onClick={() => toggleExpanded(task.id)}
                                aria-expanded={expanded}
                                aria-controls={detailsId}
                                aria-label={`${expanded ? 'Hide' : 'Show'} details for "${truncateForLabel(task.text)}"`}
                                title={expanded ? 'Hide details' : 'Show details'}
                              >
                                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="btn-details-icon">
                                  <path d="M6 9l6 6 6-6" />
                                </svg>
                              </button>

                              <button
                                type="button"
                                className="btn-delete"
                                onClick={() => void handleDelete(task.id)}
                                disabled={lockedByOther}
                                aria-label={`Delete "${truncateForLabel(task.text)}"`}
                                title={lockedByOther ? `Only ${assignerLabel} can delete this task` : 'Delete task'}
                              >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M6 7l1 12h10l1-12" />
                                  <path d="M9 7V5h6v2" />
                                  <path d="M4 7h16" />
                                  <path d="M10 11v5M14 11v5" />
                                </svg>
                              </button>
                            </div>
                          </div>

                          {expanded && (
                            <div className="task-details" id={detailsId}>
                              <div className={`details-grid${activeWorkspace.type === 'team' ? ' has-assignment' : ''}`}>
                                <div className="details-block">
                                  <div className="details-block-header">
                                    <h3 className="details-title">Deadline</h3>
                                    {task.dueAt !== null && (
                                      <button
                                        type="button"
                                        className="btn-link"
                                        onClick={() => void handleClearDueDate(task.id)}
                                      >
                                        Clear
                                      </button>
                                    )}
                                  </div>
                                  <div className="details-deadline-row">
                                    <input
                                      type="datetime-local"
                                      className="due-input due-input-details"
                                      value={task.dueAt ? toDateTimeLocalValue(task.dueAt) : ''}
                                      onChange={(e) => void handleDueChange(task.id, e.target.value)}
                                      aria-label={`Deadline for ${truncateForLabel(task.text)}`}
                                    />
                                    {task.dueAt !== null ? (
                                      <p className={`details-deadline-status${overdue ? ' is-overdue' : ''}`}>
                                        {task.completed ? 'Completed' : overdue ? 'Overdue' : 'Scheduled'}
                                      </p>
                                    ) : (
                                      <p className="details-deadline-status is-muted">No deadline set</p>
                                    )}
                                  </div>
                                  {activeWorkspace.type === 'team' && (
                                    <p className="details-subtle task-owner-line">
                                      Created by {ownerLabel}{hasDisplayName(task) ? ` (${task.ownerEmail})` : ''}{isMine ? ' (you)' : ''}
                                    </p>
                                  )}
                                </div>

                                <div className="details-block">
                                  <div className="details-block-header">
                                    <h3 className="details-title">Progress</h3>
                                    <span className="details-subtle">{progress.total > 0 ? `${progress.percent}% done` : 'No parts yet'}</span>
                                  </div>
                                  <div className="progress-bar" aria-hidden="true">
                                    <span className="progress-bar-fill" style={{ width: `${progress.percent}%` }} />
                                  </div>
                                  <p className="details-subtle progress-summary">
                                    {progress.total > 0
                                      ? `${progress.done} of ${progress.total} parts completed`
                                      : 'Break the task into parts to track progress.'}
                                  </p>
                                </div>

                                {activeWorkspace.type === 'team' && (
                                  <div className="details-block">
                                    <div className="details-block-header">
                                      <h3 className="details-title">Assigned to</h3>
                                      <span className="details-subtle">{assigneeLabel || 'Unassigned'}</span>
                                    </div>
                                    <label className="sr-only" htmlFor={`assignee-${task.id}`}>
                                      Assign {truncateForLabel(task.text)} to a team member
                                    </label>
                                    <select
                                      id={`assignee-${task.id}`}
                                      className="assign-select assign-select-details"
                                      value={task.assignedToUserId || ''}
                                      disabled={lockedByOther}
                                      onChange={(e) => void handleAssignTask(task.id, e.target.value)}
                                    >
                                      <option value="">Unassigned</option>
                                      {(activeTeam?.members || []).map((member) => (
                                        <option key={member.id} value={member.id}>
                                          {displayName(member)} ({member.email})
                                        </option>
                                      ))}
                                    </select>
                                    <p className="details-subtle assignment-help">
                                      {isLocked
                                        ? lockedByOther
                                          ? `Only ${assignerLabel} can reassign or unassign this task.`
                                          : 'Only you can reassign or unassign this task.'
                                        : 'Any team member can assign this task.'}
                                    </p>
                                    {isLocked && (
                                      <p className="locked-note">
                                        {lockedByOther
                                          ? `Only ${assignerLabel} can reassign, unassign, or delete this task while it is assigned.`
                                          : 'Only you can reassign, unassign, or delete this task while it is assigned.'}
                                      </p>
                                    )}
                                    {assigneeLabel && (
                                      <p className="details-subtle task-assignee-line">
                                        Currently assigned to {assigneeLabel}{task.assignedToEmail ? ` (${task.assignedToEmail})` : ''}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="details-grid details-grid-lower">
                                <div className="details-block">
                                  <div className="details-block-header">
                                    <h3 className="details-title">Parts</h3>
                                    <span className="details-subtle">{task.parts.length} total</span>
                                  </div>

                                  <div className="parts-add-row">
                                    <label className="sr-only" htmlFor={`part-input-${task.id}`}>
                                      Add a part for {truncateForLabel(task.text)}
                                    </label>
                                    <input
                                      id={`part-input-${task.id}`}
                                      className="mini-input"
                                      type="text"
                                      placeholder="Add a part (e.g. Draft outline)"
                                      value={partDraft}
                                      onChange={(e) => setPartDrafts((prev) => ({ ...prev, [task.id]: e.target.value }))}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault()
                                          void handleAddPart(task.id)
                                        }
                                      }}
                                      maxLength={120}
                                    />
                                    <button
                                      type="button"
                                      className="btn-secondary"
                                      onClick={() => void handleAddPart(task.id)}
                                    >
                                      Add part
                                    </button>
                                  </div>

                                  {task.parts.length > 0 ? (
                                    <ul className="parts-list" aria-label="Task parts">
                                      {task.parts.map((part) => (
                                        <li key={part.id} className={`part-item${part.done ? ' is-done' : ''}`}>
                                          <label className="part-label">
                                            <input
                                              type="checkbox"
                                              className="part-checkbox"
                                              checked={part.done}
                                              onChange={() => void handleTogglePart(task.id, part.id)}
                                            />
                                            <span className="part-check-ui" aria-hidden="true">
                                              <svg viewBox="0 0 12 12">
                                                <path d="M2 6l2.5 2.5L10 3" />
                                              </svg>
                                            </span>
                                            <span className="part-text">{part.text}</span>
                                          </label>
                                          <button
                                            type="button"
                                            className="btn-icon"
                                            onClick={() => void handleDeletePart(task.id, part.id)}
                                            aria-label={`Delete part "${truncateForLabel(part.text)}"`}
                                            title="Delete part"
                                          >
                                            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                                              <path d="M6 6l12 12M18 6 6 18" />
                                            </svg>
                                          </button>
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="details-empty">No parts yet. Add small steps to make the task easier to finish.</p>
                                  )}
                                </div>

                                <div className="details-block">
                                  <div className="details-block-header">
                                    <h3 className="details-title">Progress notes</h3>
                                    <span className="details-subtle">{task.notes.length} total</span>
                                  </div>

                                  <div className="notes-add-row">
                                    <label className="sr-only" htmlFor={`note-input-${task.id}`}>
                                      Add a progress note for {truncateForLabel(task.text)}
                                    </label>
                                    <textarea
                                      id={`note-input-${task.id}`}
                                      className="note-input"
                                      placeholder="Add a note (e.g. 50% done - finished the first draft)"
                                      value={noteDraft}
                                      onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [task.id]: e.target.value }))}
                                      rows={3}
                                      maxLength={280}
                                    />
                                    <div className="notes-add-actions">
                                      <span className="details-subtle">{noteDraft.length}/280</span>
                                      <button
                                        type="button"
                                        className="btn-secondary"
                                        onClick={() => void handleAddNote(task.id)}
                                      >
                                        Add note
                                      </button>
                                    </div>
                                  </div>

                                  {task.notes.length > 0 ? (
                                    <ul className="notes-list" aria-label="Progress notes">
                                      {task.notes.map((note) => (
                                        <li key={note.id} className="note-item">
                                          <div className="note-meta-row">
                                            <span className="note-time">{formatNoteDateTime(note.createdAt)}</span>
                                            <button
                                              type="button"
                                              className="btn-icon btn-icon-sm"
                                              onClick={() => void handleDeleteNote(task.id, note.id)}
                                              aria-label="Delete note"
                                              title="Delete note"
                                            >
                                              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                                                <path d="M6 6l12 12M18 6 6 18" />
                                              </svg>
                                            </button>
                                          </div>
                                          <p className="note-text">{note.text}</p>
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="details-empty">No notes yet. Leave yourself a quick update on what's done.</p>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <div className="empty-state is-visible">
                    <div className="empty-illustration" aria-hidden="true">
                      <svg viewBox="0 0 120 120" width="120" height="120" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <circle cx="60" cy="60" r="52" fill="#F3F6F4" stroke="#DCE7E1" strokeWidth="2" />
                        <rect x="38" y="36" width="44" height="52" rx="6" fill="#FFFFFF" stroke="#C9DAD2" strokeWidth="2" />
                        <path d="M48 50h24M48 60h18M48 70h12" stroke="#B7CEC2" strokeWidth="2" strokeLinecap="round" />
                        <circle cx="78" cy="78" r="14" fill="#EAF4EF" stroke="#7FAF96" strokeWidth="2" />
                        <path d="M73 78l3 3 6-7" stroke="#5A9477" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </div>
                    <h2 className="empty-title">{emptyState.title}</h2>
                    <p className="empty-text">{emptyState.text}</p>
                  </div>
                )}
              </div>

              <footer className="card-footer">
                <p className="footer-note">
                  <span className="footer-dot" aria-hidden="true" />
                  <span>
                    {activeWorkspace.type === 'team'
                      ? `Shared team workspace${activeTeam ? `: ${activeTeam.name}` : ''}.`
                      : `Private tasks for ${displayName(currentUser)}.`}
                  </span>
                </p>
                <button
                  type="button"
                  className="btn-clear"
                  onClick={() => void handleClearCompleted()}
                  disabled={clearableCompletedCount === 0}
                  style={{ visibility: tasks.length === 0 ? 'hidden' : 'visible' }}
                >
                  Clear completed
                </button>
              </footer>
            </section>
          </div>
        )}

        <p className="app-footnote">
          {currentUser ? (
            <>Tip: use <strong>My Tasks</strong> for private work and team workspaces for shared tasks.</>
          ) : (
            <>Sign in to access your personal and team to-do lists.</>
          )}
        </p>
      </main>
    </>
  )
}

export default App
