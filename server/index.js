import express from 'express'
import cookieParser from 'cookie-parser'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { db } from './db.js'
import {
  clearSessionByToken,
  createSession,
  getClearCookieOptions,
  getCookieOptions,
  getSessionCookieName,
  getUserFromRequest,
  hashPassword,
  isValidEmail,
  normalizeEmail,
  publicUser,
  requireAuth,
  verifyPassword,
} from './auth.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const app = express()
const PORT = Number(process.env.PORT) || 3001

app.use(express.json())
app.use(cookieParser())

function now() {
  return Date.now()
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`
}

function parseDetailsJson(value) {
  try {
    const parsed = JSON.parse(value || '{}')
    const parts = Array.isArray(parsed.parts) ? parsed.parts : []
    const notes = Array.isArray(parsed.notes) ? parsed.notes : []
    return {
      parts: parts
        .filter((p) => p && typeof p === 'object' && typeof p.text === 'string' && p.text.trim())
        .map((p) => ({
          id: typeof p.id === 'string' ? p.id : makeId('p'),
          text: String(p.text).trim(),
          done: Boolean(p.done),
        })),
      notes: notes
        .filter((n) => n && typeof n === 'object' && typeof n.text === 'string' && n.text.trim())
        .map((n) => ({
          id: typeof n.id === 'string' ? n.id : makeId('n'),
          text: String(n.text).trim(),
          createdAt: typeof n.createdAt === 'number' ? n.createdAt : now(),
        }))
        .sort((a, b) => b.createdAt - a.createdAt),
    }
  } catch {
    return { parts: [], notes: [] }
  }
}

function serializeDetails(details) {
  const safe = {
    parts: Array.isArray(details?.parts)
      ? details.parts
          .filter((p) => p && typeof p.text === 'string' && p.text.trim())
          .map((p) => ({
            id: typeof p.id === 'string' ? p.id : makeId('p'),
            text: String(p.text).trim(),
            done: Boolean(p.done),
          }))
      : [],
    notes: Array.isArray(details?.notes)
      ? details.notes
          .filter((n) => n && typeof n.text === 'string' && n.text.trim())
          .map((n) => ({
            id: typeof n.id === 'string' ? n.id : makeId('n'),
            text: String(n.text).trim(),
            createdAt: typeof n.createdAt === 'number' ? n.createdAt : now(),
          }))
          .sort((a, b) => b.createdAt - a.createdAt)
      : [],
  }
  return JSON.stringify(safe)
}

function mapTaskRow(row) {
  const details = parseDetailsJson(row.details_json)
  return {
    id: row.id,
    scope: row.scope,
    ownerUserId: row.owner_user_id,
    ownerName: row.owner_name || '',
    ownerEmail: row.owner_email,
    assignedToUserId: row.assigned_to_user_id ?? null,
    assignedToName: row.assignee_name || '',
    assignedToEmail: row.assignee_email ?? null,
    assignedByUserId: row.assigned_by_user_id ?? null,
    assignedByName: row.assigner_name || '',
    assignedByEmail: row.assigner_email ?? null,
    teamId: row.team_id ?? null,
    text: row.title,
    completed: Boolean(row.completed),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    dueAt: row.due_at ?? null,
    parts: details.parts,
    notes: details.notes,
  }
}

function getTeamForMember(teamId, userId) {
  return db
    .prepare(
      `SELECT t.id, t.name, t.host_user_id, t.created_at, tm.role
       FROM teams t
       JOIN team_members tm ON tm.team_id = t.id
       WHERE t.id = ? AND tm.user_id = ?`,
    )
    .get(teamId, userId)
}

function isTeamMember(teamId, userId) {
  if (!teamId || !userId) return false
  return Boolean(
    db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId),
  )
}

function getTeamMembers(teamId) {
  return db
    .prepare(
      `SELECT u.id, u.name, u.email, u.created_at, tm.role
       FROM team_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.team_id = ?
       ORDER BY CASE WHEN tm.role = 'host' THEN 0 ELSE 1 END, COALESCE(NULLIF(u.name, ''), u.email) ASC`,
    )
    .all(teamId)
    .map((row) => ({
      id: row.id,
      name: row.name || '',
      email: row.email,
      createdAt: row.created_at,
      role: row.role,
    }))
}

function getUserTeams(userId) {
  const teams = db
    .prepare(
      `SELECT t.id, t.name, t.host_user_id, t.created_at, tm.role
       FROM teams t
       JOIN team_members tm ON tm.team_id = t.id
       WHERE tm.user_id = ?
       ORDER BY t.created_at DESC`,
    )
    .all(userId)

  return teams.map((team) => ({
    id: team.id,
    name: team.name,
    hostUserId: team.host_user_id,
    createdAt: team.created_at,
    myRole: team.role,
    members: getTeamMembers(team.id),
  }))
}

function sanitizeTaskPayload(body) {
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text) return { error: 'Task text is required.' }
  if (text.length > 200) return { error: 'Task text is too long (max 200 characters).' }

  const dueAt = body?.dueAt === null || body?.dueAt === undefined
    ? null
    : Number(body.dueAt)
  if (dueAt !== null && (!Number.isFinite(dueAt) || dueAt < 0)) {
    return { error: 'Invalid due date.' }
  }

  const details = {
    parts: Array.isArray(body?.parts) ? body.parts : [],
    notes: Array.isArray(body?.notes) ? body.notes : [],
  }

  return {
    value: {
      text,
      dueAt,
      detailsJson: serializeDetails(details),
      completed: Boolean(body?.completed),
    },
  }
}

function getAssigneeUpdate(body) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, 'assignedToUserId')) {
    return { provided: false, userId: null }
  }
  const value = body.assignedToUserId
  if (value === null || value === '') {
    return { provided: true, userId: null }
  }
  if (typeof value !== 'string') {
    return { error: 'Invalid assignee.' }
  }
  return { provided: true, userId: value }
}

function validateAssignee(teamId, userId) {
  if (!userId) return null
  if (!isTeamMember(teamId, userId)) {
    return 'The selected user is not a member of this team.'
  }
  return null
}

function canAccessTask(userId, taskRow) {
  if (!taskRow) return false
  if (taskRow.scope === 'personal') return taskRow.owner_user_id === userId
  if (taskRow.scope === 'team' && taskRow.team_id) {
    return Boolean(getTeamForMember(taskRow.team_id, userId))
  }
  return false
}

function isAssignmentLocked(userId, taskRow) {
  if (!taskRow || !taskRow.assigned_to_user_id) return false
  const lockOwner = taskRow.assigned_by_user_id || taskRow.owner_user_id
  return lockOwner !== userId
}

// -------------------------
// Auth
// -------------------------
app.post('/api/auth/signup', (req, res) => {
  const name = String(req.body?.name || '').trim()
  const email = normalizeEmail(req.body?.email)
  const password = String(req.body?.password || '')

  if (!name) {
    res.status(400).json({ error: 'Please enter your name.' })
    return
  }
  if (name.length > 60) {
    res.status(400).json({ error: 'Name is too long (max 60 characters).' })
    return
  }
  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' })
    return
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' })
    return
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email)
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists. Try signing in.' })
    return
  }

  const id = makeId('u')
  const passwordHash = hashPassword(password)
  const createdAt = now()
  db.prepare('INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    name,
    email,
    passwordHash,
    createdAt,
  )

  const session = createSession(id)
  res.cookie(getSessionCookieName(), session.token, getCookieOptions(session.expiresAt))
  res.status(201).json({ user: { id, name, email, createdAt } })
})

app.post('/api/auth/login', (req, res) => {
  const email = normalizeEmail(req.body?.email)
  const password = String(req.body?.password || '')

  if (!isValidEmail(email) || !password) {
    res.status(400).json({ error: 'Email and password are required.' })
    return
  }

  const user = db.prepare('SELECT id, name, email, password_hash, created_at FROM users WHERE email = ?').get(email)
  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Incorrect email or password.' })
    return
  }

  const session = createSession(user.id)
  res.cookie(getSessionCookieName(), session.token, getCookieOptions(session.expiresAt))
  res.json({ user: publicUser(user) })
})

app.post('/api/auth/logout', (req, res) => {
  const token = req.cookies?.[getSessionCookieName()]
  clearSessionByToken(token)
  res.clearCookie(getSessionCookieName(), getClearCookieOptions())
  res.status(204).end()
})

app.get('/api/auth/me', (req, res) => {
  const user = getUserFromRequest(req)
  if (!user) {
    res.status(401).json({ error: 'Not authenticated' })
    return
  }
  res.json({ user })
})

// -------------------------
// Teams
// -------------------------
app.get('/api/teams', requireAuth, (req, res) => {
  res.json({ teams: getUserTeams(req.user.id) })
})

app.post('/api/teams', requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim()
  if (!name) {
    res.status(400).json({ error: 'Team name is required.' })
    return
  }
  if (name.length > 60) {
    res.status(400).json({ error: 'Team name is too long (max 60 characters).' })
    return
  }

  const teamId = makeId('team')
  const createdAt = now()
  db.exec('BEGIN')
  try {
    db.prepare('INSERT INTO teams (id, name, host_user_id, created_at) VALUES (?, ?, ?, ?)').run(
      teamId,
      name,
      req.user.id,
      createdAt,
    )
    db.prepare(
      'INSERT INTO team_members (team_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
    ).run(teamId, req.user.id, 'host', createdAt)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  const team = getTeamForMember(teamId, req.user.id)
  res.status(201).json({
    team: {
      id: team.id,
      name: team.name,
      hostUserId: team.host_user_id,
      createdAt: team.created_at,
      myRole: team.role,
      members: getTeamMembers(team.id),
    },
  })
})

app.post('/api/teams/:teamId/members', requireAuth, (req, res) => {
  const { teamId } = req.params
  const email = normalizeEmail(req.body?.email)
  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'Please enter a valid member email address.' })
    return
  }

  const team = getTeamForMember(teamId, req.user.id)
  if (!team) {
    res.status(404).json({ error: 'Team not found.' })
    return
  }
  if (team.role !== 'host') {
    res.status(403).json({ error: 'Only the host can add members.' })
    return
  }

  const user = db.prepare('SELECT id, email, created_at FROM users WHERE email = ?').get(email)
  if (!user) {
    res.status(404).json({ error: 'No account found for that email. Ask them to sign up first.' })
    return
  }

  const existing = db
    .prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?')
    .get(teamId, user.id)
  if (existing) {
    res.status(409).json({ error: 'That user is already a team member.' })
    return
  }

  db.prepare(
    'INSERT INTO team_members (team_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
  ).run(teamId, user.id, 'member', now())

  res.status(201).json({
    team: {
      id: team.id,
      name: team.name,
      hostUserId: team.host_user_id,
      createdAt: team.created_at,
      myRole: team.role,
      members: getTeamMembers(team.id),
    },
  })
})

app.delete('/api/teams/:teamId/members/:userId', requireAuth, (req, res) => {
  const { teamId, userId } = req.params
  const team = getTeamForMember(teamId, req.user.id)
  if (!team) {
    res.status(404).json({ error: 'Team not found.' })
    return
  }

  const isSelf = userId === req.user.id
  const isHost = team.role === 'host'
  if (!isHost && !isSelf) {
    res.status(403).json({ error: 'Only the host can remove other members.' })
    return
  }
  if (userId === team.host_user_id) {
    res.status(400).json({ error: 'The host cannot be removed from the team.' })
    return
  }

  db.prepare(
    `UPDATE tasks
     SET assigned_to_user_id = NULL, assigned_by_user_id = NULL, updated_at = ?
     WHERE team_id = ? AND (assigned_to_user_id = ? OR assigned_by_user_id = ?)`,
  ).run(now(), teamId, userId, userId)
  db.prepare('DELETE FROM team_members WHERE team_id = ? AND user_id = ?').run(teamId, userId)
  res.json({
    team: {
      id: team.id,
      name: team.name,
      hostUserId: team.host_user_id,
      createdAt: team.created_at,
      myRole: team.role,
      members: getTeamMembers(teamId),
    },
  })
})

// -------------------------
// Tasks
// -------------------------
app.get('/api/tasks', requireAuth, (req, res) => {
  const scope = String(req.query.scope || 'personal')
  const teamId = typeof req.query.teamId === 'string' ? req.query.teamId : null

  if (scope !== 'personal' && scope !== 'team') {
    res.status(400).json({ error: 'Invalid scope.' })
    return
  }

  if (scope === 'personal') {
    const rows = db
      .prepare(
        `SELECT t.*, u.name as owner_name, u.email as owner_email,
                a.name as assignee_name, a.email as assignee_email,
               b.name as assigner_name, b.email as assigner_email
         FROM tasks t
         JOIN users u ON u.id = t.owner_user_id
         LEFT JOIN users a ON a.id = t.assigned_to_user_id
       LEFT JOIN users b ON b.id = t.assigned_by_user_id
         WHERE t.scope = 'personal' AND t.owner_user_id = ?
         ORDER BY t.created_at DESC`,
      )
      .all(req.user.id)
    res.json({ tasks: rows.map(mapTaskRow) })
    return
  }

  if (!teamId) {
    res.status(400).json({ error: 'teamId is required for team tasks.' })
    return
  }

  const team = getTeamForMember(teamId, req.user.id)
  if (!team) {
    res.status(404).json({ error: 'Team not found.' })
    return
  }

  const rows = db
    .prepare(
      `SELECT t.*, u.name as owner_name, u.email as owner_email,
              a.name as assignee_name, a.email as assignee_email,
               b.name as assigner_name, b.email as assigner_email
       FROM tasks t
       JOIN users u ON u.id = t.owner_user_id
       LEFT JOIN users a ON a.id = t.assigned_to_user_id
       LEFT JOIN users b ON b.id = t.assigned_by_user_id
       WHERE t.scope = 'team' AND t.team_id = ?
       ORDER BY t.created_at DESC`,
    )
    .all(teamId)

  res.json({ tasks: rows.map(mapTaskRow) })
})

app.post('/api/tasks', requireAuth, (req, res) => {
  const scope = req.body?.scope === 'team' ? 'team' : 'personal'
  const teamId = typeof req.body?.teamId === 'string' ? req.body.teamId : null
  const parsed = sanitizeTaskPayload(req.body)
  if (parsed.error) {
    res.status(400).json({ error: parsed.error })
    return
  }

  const assignee = getAssigneeUpdate(req.body)
  if (assignee.error) {
    res.status(400).json({ error: assignee.error })
    return
  }

  if (scope === 'team') {
    if (!teamId) {
      res.status(400).json({ error: 'teamId is required for team tasks.' })
      return
    }
    const team = getTeamForMember(teamId, req.user.id)
    if (!team) {
      res.status(404).json({ error: 'Team not found.' })
      return
    }
    const assigneeError = validateAssignee(teamId, assignee.userId)
    if (assigneeError) {
      res.status(400).json({ error: assigneeError })
      return
    }
  } else if (assignee.userId) {
    res.status(400).json({ error: 'Only team tasks can be assigned to a member.' })
    return
  }

  const id = makeId('t')
  const createdAt = now()
  const updatedAt = createdAt
  db.prepare(
    `INSERT INTO tasks (id, scope, owner_user_id, team_id, assigned_to_user_id, assigned_by_user_id, title, completed, created_at, updated_at, due_at, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    scope,
    req.user.id,
    scope === 'team' ? teamId : null,
    assignee.userId,
    assignee.userId ? req.user.id : null,
    parsed.value.text,
    parsed.value.completed ? 1 : 0,
    createdAt,
    updatedAt,
    parsed.value.dueAt,
    parsed.value.detailsJson,
  )

  const row = db
    .prepare(
      `SELECT t.*, u.name as owner_name, u.email as owner_email,
              a.name as assignee_name, a.email as assignee_email,
               b.name as assigner_name, b.email as assigner_email
       FROM tasks t JOIN users u ON u.id = t.owner_user_id
       LEFT JOIN users a ON a.id = t.assigned_to_user_id
       LEFT JOIN users b ON b.id = t.assigned_by_user_id
       WHERE t.id = ?`,
    )
    .get(id)
  res.status(201).json({ task: mapTaskRow(row) })
})

app.patch('/api/tasks/:id', requireAuth, (req, res) => {
  const { id } = req.params
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
  if (!row) {
    res.status(404).json({ error: 'Task not found.' })
    return
  }
  if (!canAccessTask(req.user.id, row)) {
    res.status(403).json({ error: 'You do not have access to this task.' })
    return
  }

  const assignee = getAssigneeUpdate(req.body)
  if (assignee.error) {
    res.status(400).json({ error: assignee.error })
    return
  }
  if (assignee.provided && isAssignmentLocked(req.user.id, row)) {
    res.status(403).json({ error: 'Only the user who assigned this task can reassign or unassign it.' })
    return
  }
  let nextAssignedTo = row.assigned_to_user_id ?? null
  let nextAssignedBy = row.assigned_by_user_id ?? null
  if (assignee.provided) {
    if (row.scope === 'personal' && assignee.userId) {
      res.status(400).json({ error: 'Only team tasks can be assigned to a member.' })
      return
    }
    if (row.scope === 'team') {
      const assigneeError = validateAssignee(row.team_id, assignee.userId)
      if (assigneeError) {
        res.status(400).json({ error: assigneeError })
        return
      }
    }
    nextAssignedTo = assignee.userId
    nextAssignedBy = assignee.userId ? req.user.id : null
  }

  const nextText = typeof req.body?.text === 'string' ? req.body.text.trim() : row.title
  if (!nextText) {
    res.status(400).json({ error: 'Task text is required.' })
    return
  }
  if (nextText.length > 200) {
    res.status(400).json({ error: 'Task text is too long (max 200 characters).' })
    return
  }

  const nextCompleted = typeof req.body?.completed === 'boolean' ? req.body.completed : Boolean(row.completed)
  const nextDueAt = req.body?.dueAt === undefined
    ? row.due_at ?? null
    : (req.body.dueAt === null ? null : Number(req.body.dueAt))
  if (nextDueAt !== null && (!Number.isFinite(nextDueAt) || nextDueAt < 0)) {
    res.status(400).json({ error: 'Invalid due date.' })
    return
  }

  const currentDetails = parseDetailsJson(row.details_json)
  const nextDetails = {
    parts: req.body?.parts !== undefined ? req.body.parts : currentDetails.parts,
    notes: req.body?.notes !== undefined ? req.body.notes : currentDetails.notes,
  }

  db.prepare(
    `UPDATE tasks
     SET title = ?, completed = ?, due_at = ?, details_json = ?, assigned_to_user_id = ?, assigned_by_user_id = ?, updated_at = ?
     WHERE id = ?`,
  ).run(nextText, nextCompleted ? 1 : 0, nextDueAt, serializeDetails(nextDetails), nextAssignedTo, nextAssignedBy, now(), id)

  const updated = db
    .prepare(
      `SELECT t.*, u.name as owner_name, u.email as owner_email,
              a.name as assignee_name, a.email as assignee_email,
               b.name as assigner_name, b.email as assigner_email
       FROM tasks t JOIN users u ON u.id = t.owner_user_id
       LEFT JOIN users a ON a.id = t.assigned_to_user_id
       LEFT JOIN users b ON b.id = t.assigned_by_user_id
       WHERE t.id = ?`,
    )
    .get(id)
  res.json({ task: mapTaskRow(updated) })
})

app.delete('/api/tasks/:id', requireAuth, (req, res) => {
  const { id } = req.params
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
  if (!row) {
    res.status(404).json({ error: 'Task not found.' })
    return
  }
  if (!canAccessTask(req.user.id, row)) {
    res.status(403).json({ error: 'You do not have access to this task.' })
    return
  }
  if (isAssignmentLocked(req.user.id, row)) {
    res.status(403).json({ error: 'Only the user who assigned this task can delete it.' })
    return
  }
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
  res.status(204).end()
})

// -------------------------
// Static frontend (production)
// -------------------------
const distDir = path.resolve(__dirname, '..', 'dist')
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir))
  // SPA fallback (Express 5-safe). Avoid wildcard path patterns.
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next()
    res.sendFile(path.join(distDir, 'index.html'))
  })
}

app.use((err, _req, res, _next) => {
  console.error(err)
  res.status(500).json({ error: 'Internal server error.' })
})

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`)
})
