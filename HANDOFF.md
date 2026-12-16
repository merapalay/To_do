# To-Do Step — Project Handoff

This file records everything built so far so work can continue in a fresh session.

**Location:** `C:\Users\merap\OneDrive\Desktop\td\TO-DO_STEP`
**Last updated:** 2026-12-16

---

## 1. What the app is

A React to-do app with real email/password authentication, private personal tasks, and collaborative team tasks.

- Sign up / sign in / sign out with hashed passwords and an HttpOnly session cookie.
- Personal tasks are private to the signed-in user.
- Team tasks are visible to every member of a team.
- Tasks support: add, complete/incomplete, delete, filters (All / Pending / Overdue / Completed), date+time deadlines, overdue highlighting, parts/subtasks with progress, progress notes, and expanded details.
- Teams: created by a signed-in host, host adds members by email (members must already have an account), multiple teams per user, sidebar navigation between “My Tasks” and team workspaces.
- Signup requires a **name**; that name is shown in the account bar, team members list, task owner/assignee badges, details, and footer. Existing accounts without a name fall back to their email.
- Team-task assignment: any member can assign an unassigned task to any member of that team. Once assigned, a **narrow lock** applies (see §6).
- Light/dark theme toggle in the header, persisted in `localStorage` (see §7).

---

## 2. Quick start

```bash
cd C:\Users\merap\OneDrive\Desktop\td\TO-DO_STEP
npm run dev
```

- Vite dev server: http://localhost:5173
- API: http://localhost:3001 (Vite proxies `/api` → `http://localhost:3001`)
- `npm run dev` runs both server and client via `concurrently`.

Production-style:

```bash
npm run build     # tsc --noEmit && vite build
npm start         # node server/index.js (serves dist/ + API on :3001)
```

Open http://localhost:3001 after `npm start`.

---

## 3. Stack and file map

- Frontend: React 18 + Vite 5 + TypeScript
- Backend: Node + Express 5, SQLite via `node:sqlite` `DatabaseSync`, cookie-parser
- No external auth provider; no JWT library. Sessions are stored in SQLite with a hashed token in an HttpOnly cookie.

```
README.md                  user-facing setup, features, rules, API overview
HANDOFF.md                 this continuation record
package.json               scripts: dev, dev:server, dev:client, build, start, preview
vite.config.ts             /api proxy to http://localhost:3001
index.html
src/
  main.tsx                 React entry
  App.tsx                  all UI state, handlers, auth screens, sidebar, task list/details
  api.ts                   typed fetch wrappers for every API route
  types.ts                 User, TeamMember, Team, Todo, TodoPart, TodoNote, Filter, TaskScope
  index.css                all styling (calm green/neutral palette)
server/
  index.js                 Express app + all routes + auth/session helpers + validation
  auth.js                  scrypt password hashing, session token creation/lookup, cookie helpers
  db.js                    schema, PRAGMAs, and lightweight migrations
  data/app.db              local SQLite DB (gitignored; created automatically)
dist/                      production build output (generated)
public/                    static assets
To_Do_List_DataSet.csv     dataset file that was present in the project (not currently used by the app)
```

`.gitignore` excludes `node_modules`, `dist`, and `server/data`.

---

## 4. Data model (SQLite)

Tables in `server/db.js`:

- **users**: `id`, `name`, `email` (unique), `password_hash`, `created_at`
- **sessions**: `id`, `user_id` → users (`ON DELETE CASCADE`), `token_hash` (unique), `created_at`, `expires_at`
- **teams**: `id`, `name`, `host_user_id` → users, `created_at`
- **team_members**: `team_id` → teams, `user_id` → users, `role` (`host` | `member`), `created_at`; PK `(team_id, user_id)`
- **tasks**:
  - `id`, `scope` (`personal` | `team`), `owner_user_id` → users
  - `team_id` → teams (null for personal)
  - `assigned_to_user_id` → users (`ON DELETE SET NULL`)
  - `assigned_by_user_id` → users (`ON DELETE SET NULL`) — **the lock owner**
  - `title`, `completed`, `created_at`, `updated_at`, `due_at`
  - `details_json` — stores `{ parts: TodoPart[], notes: TodoNote[] }`

Indexes: sessions user/expires, team_members user, tasks owner/scope, tasks team/scope, tasks assigned_to, tasks assigned_by.

### Migrations (auto-run at startup in `server/db.js`)

- Adds `users.name` if missing.
- Adds `tasks.assigned_to_user_id` if missing.
- Adds `tasks.assigned_by_user_id` if missing.
- Backfills `assigned_by_user_id = owner_user_id` for already-assigned tasks missing an assigner.
- Creates the assignment indexes.

**Important:** the indexes for `assigned_to_user_id` / `assigned_by_user_id` are created *after* the migration blocks, outside the initial `db.exec` schema string. Do not move them into the schema block — on an old DB the columns don't exist yet and startup will fail with `no such column: assigned_to_user_id`.

---

## 5. API routes

All in `server/index.js`, mounted before static `dist` serving.

Auth (no auth required):

- `POST /api/auth/signup` — `{ name, email, password }` → `{ user }`; sets session cookie. Name is required.
- `POST /api/auth/login` — `{ email, password }` → `{ user }`; sets session cookie.
- `POST /api/auth/logout` — clears session.
- `GET /api/auth/me` — `{ user }` or 401.

Teams (require auth):

- `GET /api/teams` — `{ teams }`, each with `myRole` and `members`.
- `POST /api/teams` — `{ name }` → `{ team }`; creator becomes host.
- `POST /api/teams/:teamId/members` — `{ email }` → `{ team }`; **host only**, user must exist.
- `DELETE /api/teams/:teamId/members/:userId` → `{ team }`; host can remove others, members can leave. Also **unassigns and unlocks** every task where that user is the assignee *or* the assigner.

Tasks (require auth):

- `GET /api/tasks?scope=personal` or `?scope=team&teamId=...` → `{ tasks }`
- `POST /api/tasks` — `{ scope, teamId?, text, dueAt, assignedToUserId?, parts, notes, completed }` → `{ task }`
- `PATCH /api/tasks/:id` — any subset of `{ text, completed, dueAt, parts, notes, assignedToUserId }` → `{ task }`
- `DELETE /api/tasks/:id` → 204

`mapTaskRow` joins `users` three times so responses include `ownerName/ownerEmail`, `assignedToName/assignedToEmail`, and `assignedByName/assignedByEmail`. These map to the `Todo` type in `src/types.ts`.

Validation rules:

- Task text required, max 200 chars.
- Due date must be a finite non-negative number or null.
- `assignedToUserId` must be `null`/`''` or a string id.
- Team tasks: assignee must be a member of that team (`400 The selected user is not a member of this team.`).
- Personal tasks cannot be assigned (`400 Only team tasks can be assigned to a member.`).
- Access is checked server-side: personal tasks only for owner; team tasks only for team members.

---

## 6. Assignment lock — CURRENT BEHAVIOR (most recent change)

This is the latest requirement and supersedes the earlier full lock.

Once a team task has `assigned_to_user_id` set, the user in `assigned_by_user_id` is the **lock owner**.

**Restricted to the lock owner only:**

- Reassigning the task (changing `assignedToUserId` to another member)
- Unassigning it (`assignedToUserId: null`)
- Deleting the task

**Allowed for every team member, even while assigned:**

- Complete / incomplete
- Edit title
- Set / change / clear deadline
- Add / toggle / delete parts
- Add / delete progress notes

Server implementation in `server/index.js`:

```js
function isAssignmentLocked(userId, taskRow) {
  if (!taskRow || !taskRow.assigned_to_user_id) return false
  const lockOwner = taskRow.assigned_by_user_id || taskRow.owner_user_id
  return lockOwner !== userId
}
```

- In `PATCH /api/tasks/:id`: general edits are allowed for any member; the lock is only checked when the payload contains `assignedToUserId`:
  `403 Only the user who assigned this task can reassign or unassign it.`
- In `DELETE /api/tasks/:id`: lock is always checked:
  `403 Only the user who assigned this task can delete it.`
- On task creation with an assignee, `assigned_by_user_id` is set to the creating user.
- On every assignment change, `assigned_by_user_id` is reset to the user making that change.
- On unassignment, both `assigned_to_user_id` and `assigned_by_user_id` are cleared, so the task becomes fully open again.

Frontend implementation in `src/App.tsx`:

- `isAssignmentLockedForUser(task, userId)` mirrors the server rule.
- `patchTask` throws locally only when the payload includes `assignedToUserId` and the user is not the lock owner.
- `handleDelete` and “Clear completed” skip/deny tasks locked by another user.
- Checkbox, deadline controls, parts, and notes are enabled for everyone.
- Assignee dropdown and delete button are disabled for non-lock-owners.
- Badge text: `Assignment locked by <name>` / `Assignment locked by you`, with a tooltip explaining only reassign/unassign/delete are restricted.
- Details note: `Only <name> can reassign, unassign, or delete this task while it is assigned.`
- Add-form hint and team-panel subtitle were updated to match.

CSS: `.lock-badge`, `.locked-note`, `.task-item.is-assignment-locked` (disabled styling applies only to the assignee select and delete button).

Earlier iterations (superseded): a full edit lock was implemented first, then narrowed on request to reassignment + deletion only. Do not re-add broad `disabled` flags to complete/deadline/parts/notes.

---

## 7. Frontend behavior notes (`src/App.tsx`)

- Auth gate: shows sign-in/sign-up screens until `/api/auth/me` succeeds.
- `activeWorkspace` is `{ type: 'personal' }` or `{ type: 'team', teamId }`; changing it resets task UI state and reloads tasks.
- Sidebar lists “My Tasks” plus one entry per team.
- Team panel: host sees add-member-by-email form; everyone sees member list with host badges; members can leave, host can remove others.
- Filters: All / Pending / Overdue / Completed; overdue computed from `dueAt < now && !completed`.
- Task details (expand toggle) has three columns: Deadline, Progress, Assigned to (team only), plus a lower row for Parts and Progress notes.
- localStorage is **not** used for auth or tasks anymore — everything is API-backed.
- `displayName` / `hasDisplayName` handle the name-or-email fallback.

### Theme toggle (added after the first push)

- `Theme = 'light' | 'dark'`; key `todo-step-theme` in `localStorage`.
- `getInitialTheme()` reads the saved value, otherwise uses `window.matchMedia('(prefers-color-scheme: dark)')`.
- State `theme` in `App.tsx`; an effect writes `document.documentElement.dataset.theme` and persists the value.
- Header has `.header-actions` containing the `.btn-theme` button (sun icon in dark mode, moon in light mode, with `aria-pressed`) and the account bar.
- The button is available on the auth screens too, since it sits outside the `currentUser` condition.
- CSS: light variables remain in `:root`; `[data-theme='dark']` at the very end of `src/index.css` overrides the variables plus hardcoded backgrounds, borders, and text colors for all components. Keep dark overrides at the end of the file so they win the cascade.

---

## 8. Known constraints / not implemented

- No Google OAuth or any third-party login.
- No email invite flow. The host adds an existing account by email; the user must sign up first.
- No password reset / email verification.
- Passwords are hashed with Node `scrypt` in `server/auth.js`; min length appears to be enforced in signup validation.
- Sessions are DB-backed; cookie is HttpOnly. There is no CSRF token beyond same-origin cookie usage.
- `node:sqlite` `DatabaseSync` has **no `.transaction()` method**. Team creation uses explicit `BEGIN / COMMIT / ROLLBACK` statements instead.
- The local DB `server/data/app.db` contains test accounts/teams/tasks created during smoke tests. Delete it for a clean slate (it is gitignored and regenerated on startup).
- Git repo initialized on `main`, remote `origin = https://github.com/merapalay/To_do.git`. Commit `3ee55a7` ("Add React to-do app with auth, teams, tasks, and assignment locks") was the initial push. Commit `56050ef` ("Add light/dark theme toggle and README") followed. The working tree is clean and in sync with `origin/main`.

---

## 9. Verification already performed

Passed:

- `node --check server/index.js`
- `node --check server/db.js`
- `node --check server/auth.js`
- `npm run build` (`tsc --noEmit && vite build`)

API smoke tests (temporary accounts, server started with `node server/index.js`):

Earlier assignment test:

- assignee visible to other members
- member reassignment, unassignment, non-member rejection, member removal unassigns

Latest narrowed-lock test:

- `assigneeCanEditOtherFields=True`
- `otherMemberCanEdit=True` (a plain edit by a non-assigner is accepted; the `False` label in the test output meant the rejection branch was NOT taken)
- `assigneeReassignBlocked=True`
- `assigneeUnassignBlocked=True`
- `assigneeDeleteBlocked=True`
- `otherMemberDeleteBlocked=True`
- `assignerCanReassign=True`
- `newAssigneeReassignBlocked=True`
- `assignerCanUnassign=True`
- `unlockedCanEdit=True`
- `unassignedTaskCanBeAssignedByAnyone=True`

---

## 10. Useful smoke-test recipe

Start the server in the background, then use `Invoke-RestMethod` with `-SessionVariable` per user. Example flow:

1. Sign up A, B, C (password `secret123`).
2. A creates a team; A adds B and C by email.
3. A creates a team task with `assignedToUserId = B`.
4. B patches `{ text, completed, dueAt, parts, notes }` → should succeed.
5. B patches `{ assignedToUserId: C }` → should be 403 `reassign or unassign`.
6. B deletes → should be 403 `can delete it`.
7. A patches `{ assignedToUserId: C }` → should succeed; `assignedByUserId` stays A.
8. C patches `{ assignedToUserId: A }` → should be 403.
9. A patches `{ assignedToUserId: null }` → should succeed and clear both assignment fields.
10. Any member can now edit/assign/delete again.

Temporary output logs were written under `C:\Users\merap\AppData\Local\Temp\opencode\` (e.g. `narrow2-err.log`).

---

## 11. Where to continue

Suggested next tasks, if any:

- Run the app in a browser (`npm run dev`) and visually confirm the narrowed lock states.
- Add a server-side regression test script committed to the repo (currently smoke tests are ad-hoc PowerShell commands).
- Consider whether the host should have any override (currently they do not — the assigner rule is absolute).
- Add email invite flow / password reset only if explicitly requested.
- Consider clearing `server/data/app.db` before handing the app to a real user.

Key files to read first in a new session: `HANDOFF.md`, `server/index.js` (routes + `isAssignmentLocked`), `server/db.js` (schema/migrations), `src/App.tsx` (UI + handlers), `src/types.ts`, `src/api.ts`, `src/index.css`.
