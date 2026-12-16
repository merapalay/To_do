# To-Do Step

A simple, calm to-do app with real accounts, private personal tasks, and shared team workspaces. Built with React + TypeScript + Vite on the front end and a small Node/Express + SQLite API on the back end.

## Features

- **Real authentication** — sign up, sign in, sign out. Passwords are hashed with `scrypt`; sessions use an HttpOnly cookie.
- **Personal tasks** — private to your account.
- **Team workspaces** — create a team, host adds members by email, switch between teams from the sidebar.
- **Shared team tasks** — every team member can view and work on team tasks.
- **Assignment** — assign a team task to any member of that team.
- **Assignment lock** — after assignment, only the person who assigned the task can reassign, unassign, or delete it. Everyone can still complete it and edit deadlines, parts, and notes.
- **Task details** — deadlines with date and time, overdue highlighting, parts/subtasks with a progress bar, progress notes, and completed-task details.
- **Filters** — All, Pending, Overdue, Completed.
- **Light / dark mode** — toggle in the header; your choice is remembered in `localStorage`.

## Requirements

- Node.js 22+ (uses the built-in `node:sqlite` module)
- npm

## Getting started

```bash
npm install
npm run dev
```

- App: http://localhost:5173
- API: http://localhost:3001 (Vite proxies `/api` to it)

`npm run dev` runs both the API (with `--watch`) and the Vite dev server.

For a production-style local run:

```bash
npm run build
npm start
```

Then open http://localhost:3001 — the built `dist/` folder is served by Express alongside the API.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Run API + Vite dev server together |
| `npm run dev:server` | API only, with auto-restart on file changes |
| `npm run dev:client` | Vite only |
| `npm run build` | Type-check (`tsc --noEmit`) and build to `dist/` |
| `npm start` | Serve the built app and API on port 3001 |
| `npm run preview` | Preview the Vite build |

## How accounts and teams work

1. Sign up with your **name**, email, and password.
2. Create a team. You become its **host**.
3. Add members by their email address. They must have signed up first. There is no email invite flow.
4. Select a team in the sidebar to work in that workspace. "My Tasks" always shows only your private tasks.

Hosts can remove other members; members can leave a team themselves. Removing a member also unassigns and unlocks any tasks they assigned or were assigned in that team.

### Assignment rules

| Action | Unassigned team task | Assigned team task |
| --- | --- | --- |
| View | Any team member | Any team member |
| Complete / incomplete | Any team member | Any team member |
| Edit title, deadline, parts, notes | Any team member | Any team member |
| Assign / reassign / unassign | Any team member | **Only the assigner** |
| Delete | Any team member | **Only the assigner** |

Even the team host cannot override the assignment lock. Unassigning a task removes the lock.

## Project structure

```
src/
  App.tsx       UI, state, handlers, auth screens, theme toggle
  api.ts        typed fetch helpers for the API
  types.ts      shared TypeScript types
  index.css     styles, including the light/dark themes
  main.tsx      React entry point
server/
  index.js      Express app, routes, access checks, assignment rules
  auth.js       password hashing and session helpers
  db.js         SQLite schema and migrations
  data/app.db   local database (created automatically, gitignored)
```

The theme is applied as `data-theme="dark"` on `<html>` and stored under the `todo-step-theme` localStorage key. With no saved choice, the system `prefers-color-scheme` setting is used.

## API overview

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/auth/signup` | Create account |
| POST | `/api/auth/login` | Sign in |
| POST | `/api/auth/logout` | Sign out |
| GET | `/api/auth/me` | Current user |
| GET | `/api/teams` | My teams and members |
| POST | `/api/teams` | Create a team |
| POST | `/api/teams/:id/members` | Add member by email (host only) |
| DELETE | `/api/teams/:id/members/:userId` | Remove member / leave team |
| GET | `/api/tasks?scope=personal\|team&teamId=...` | List tasks |
| POST | `/api/tasks` | Create a task |
| PATCH | `/api/tasks/:id` | Update a task |
| DELETE | `/api/tasks/:id` | Delete a task |

All task and team routes require an authenticated session. Team membership and assignment targets are validated on the server.

## Notes

- The SQLite file lives at `server/data/app.db` and is ignored by git. Delete it to start with an empty local database.
- `node:sqlite` is experimental in some Node versions; a warning on startup is expected.
- No third-party login, password reset, or email invites are implemented.
- `HANDOFF.md` contains a detailed development record and continuation notes.
