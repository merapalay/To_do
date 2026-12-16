import crypto from 'node:crypto'
import { db } from './db.js'

const SESSION_COOKIE = 'todo_session'
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14 // 14 days

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase()
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex')
  return `scrypt$${salt}$${hash}`
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, salt, hash] = String(stored || '').split('$')
    if (scheme !== 'scrypt' || !salt || !hash) return false
    const actual = Buffer.from(hash, 'hex')
    const expected = crypto.scryptSync(String(password), salt, 64)
    if (actual.length !== expected.length) return false
    return crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export function createSession(userId) {
  const id = crypto.randomUUID()
  const token = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashToken(token)
  const now = Date.now()
  const expiresAt = now + SESSION_TTL_MS
  db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, userId, tokenHash, now, expiresAt)
  return { token, expiresAt }
}

export function clearSessionByToken(token) {
  if (!token) return
  const tokenHash = hashToken(token)
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
}

export function getSessionCookieName() {
  return SESSION_COOKIE
}

export function getCookieOptions(expiresAt) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: new Date(expiresAt),
  }
}

export function getClearCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  }
}

export function getUserFromRequest(req) {
  const token = req.cookies?.[SESSION_COOKIE]
  if (!token) return null
  const tokenHash = hashToken(token)
  const row = db
    .prepare(
      `SELECT s.id as session_id, s.expires_at, u.id as user_id, u.name, u.email, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash)

  if (!row) return null
  if (Number(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id)
    return null
  }
  return {
    id: row.user_id,
    name: row.name || '',
    email: row.email,
    createdAt: row.created_at,
  }
}

export function requireAuth(req, res, next) {
  const user = getUserFromRequest(req)
  if (!user) {
    res.status(401).json({ error: 'Not authenticated' })
    return
  }
  req.user = user
  next()
}

export function publicUser(user) {
  return {
    id: user.id,
    name: user.name || '',
    email: user.email,
    createdAt: user.created_at ?? user.createdAt,
  }
}
