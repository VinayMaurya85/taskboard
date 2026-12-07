# SyncBoard — Real-Time Collaborative Task Board (MERN Stack)

A full-stack, real-time, offline-capable collaborative Kanban task board built with **JavaScript (ESM)** on the **MERN Stack** (**MongoDB Atlas / Mongoose**, **Express.js**, **React.js + Vite**, **Node.js + `ws`**).

```text
vinayProject/
├── backend/     # Express.js + Mongoose + ws + Vercel serverless entrypoint (api/index.js)
├── frontend/    # React.js + Vite + Tailwind + @dnd-kit + IndexedDB (Surge SPA 200.html ready)
└── README.md
```

---

## Core Architecture & Features

### 1. Accounts, Workspaces & Server-Enforced RBAC
- Email/password sign up, login, and logout (`bcryptjs` password hashing + JWT auth).
- Workspace creation, email-targeted invites, and expiring shareable invite links (`/invite/:token`).
- 4 workspace roles enforced on both **HTTP APIs** and **every WebSocket message**:
  - `OWNER` & `ADMIN`: Manage workspace members, roles, and invites.
  - `MEMBER`: Create, rename, archive, restore, delete, and edit boards, lists, and cards.
  - `VIEWER`: Strictly read-only (`403` on REST and WebSocket mutation attempts).
- Cross-workspace isolation and **immediate live access revocation**: removing a member pushes `workspace.accessRevoked` over WebSocket and cuts off their board access without requiring a page refresh.

### 2. Custom Real-Time Sync Engine (`ws` + Per-Board Mutex + Fractional Indexing)
- **Sub-second Live Sync:** Every mutation (`list.*`, `card.*`, `checklist.*`, `comment.*`, `label.*`, `board.undo`) runs through a unified mutation engine serialized per `boardId` (`backend/src/sync/boardMutex.js`), increments a monotonic `Board.seq`, and broadcasts `{ seq, eventType, data }` to all subscribed sockets.
- **Deterministic Card & List Ordering:** Arbitrary-precision base-62 lexicographical fractional indexing (`backend/src/shared/fractionalIndex.js` & `frontend/src/shared/fractionalIndex.js`) guarantees identical card order across every user screen even under simultaneous drags.
- **Granular Field-Level Merging & Conflict Handling:** Separate card fields (`title`, `description`, `dueDate`, `assignees`, `labels`, `checklist`, `comments`) update independently so concurrent edits to different fields never overwrite each other. Same-field conflicts check `fieldVersions` and return an authoritative `CONFLICT` payload surfaced via UI conflict banners.
- **Live Presence & Card Editing Indicators:** Tracks active board viewers and displays live `"<User> editing..."` indicators on cards.

### 3. Offline Mode & Reconnection Sync (`IndexedDB`)
- Uses IndexedDB (`frontend/src/sync/offlineDb.js`) to cache board snapshots and queue offline mutations (`offlineOutbox`).
- Clearly displays 4 connection states (`Online`, `Reconnecting`, `Offline`, `Syncing`) plus queued mutation count.
- Automatically remaps offline `tempId`s (`list.create` / `card.create`) to real MongoDB IDs on reconnect, catches up missed `seq` events, and displays clear alerts when offline edits conflict with server state.

### 4. Activity History, Safe Undo, Search/Filters & Notifications
- Board activity timeline and per-card history (`ActivityLog`).
- Safe **Undo** (`board.undo`): reverts a user's last action on the board only if no other user modified that same item afterwards (`409 UNDO_CONFLICT` otherwise).
- Full-board text search + filters by **Assignee**, **Label**, and **Due Date** (`Overdue`, `Due this week`, `No due date`).
- In-app notifications (`NotificationBell`) for card assignment, `@name` comment mentions, and cards due within 24 hours.

---

## Demo Workspace & Test Accounts (Optional Seed)

If you want to generate sample accounts and a sample board in MongoDB for evaluation, run `npm run seed` inside `backend/`:

| Role | Email | Password |
| :--- | :--- | :--- |
| `OWNER` | `owner@demo.com` | `Password123!` |
| `ADMIN` | `admin@demo.com` | `Password123!` |
| `MEMBER` | `member@demo.com` | `Password123!` |
| `VIEWER` | `viewer@demo.com` | `Password123!` |

*(Otherwise, simply open the app and sign up with real accounts — all application data is stored dynamically in MongoDB with zero hardcoded frontend data).*

---

## Local Development Setup

### 1. Backend (`backend/`)
```bash
cd backend
npm install
# Configure backend/.env (copy from .env.example and set MONGODB_URI + JWT_SECRET)
npm run seed
npm run dev
```
Backend runs on `http://localhost:4000` (health check: `http://localhost:4000/api/health`).

### 2. Frontend (`frontend/`)
Open a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Frontend runs on `http://localhost:5173` (Vite proxies `/api` and `/ws` to `http://localhost:4000`).

---

## Automated Tests & 50-User Load Test

Run from `backend/`:
```bash
cd backend
npm test
npm run load-test
```

Automated test coverage:
- `backend/tests/fractionalIndex.test.js` (7 tests)
- `backend/tests/permissions.test.js` (RBAC across all 4 roles on REST + WS, expired invites, cross-workspace isolation, and live member revocation)
- `backend/tests/collaboration.test.js` (simultaneous edits on same card, simultaneous moves in same list, offline replay + conflict resolution, safe undo, `@mention` notifications)

Load test results (`50` concurrent WebSocket clients executing `250` concurrent mutations on the same board):
```text
=== 50-USER CONCURRENT LOAD TEST RESULTS ===
Concurrent WebSocket users : 50
Total mutations executed   : 250
Succeeded / Errors         : 250 / 0
Elapsed time               : 807 ms
Throughput                 : 309.8 mutations/sec
Final board seq            : 250
Total cards on board       : 50
Total comments on board    : 50
Clients with identical DB state: 50/50
PASS: All 50 clients converged to 100% identical board state & card order.
```

---

## AI Tools Disclosure

- AI coding assistance (Antigravity / Gemini) was used to design the system architecture, scaffold the backend/frontend modules, and author the Vitest and 50-user load test suites.
- All syncing logic (fractional indexing, per-board serialization mutex, field-level conflict versioning, IndexedDB offline outbox, and WebSocket room/revocation management) was custom-designed for this repository and verified through automated tests and the 50-user concurrency benchmark.
