# How Shadow works: a guide to the whole project

This guide explains the backend in this repository, step by step, in easy language. You need JavaScript. You do not need to know databases, queues or this code.

**How to read it**

| If you want to... | Read |
|---|---|
| Understand the idea in 10 minutes | [Part 1](#part-1-big-picture) and [Part 2](#part-2-our-example) |
| See what happens when a user saves a meeting | [Flow 4](#flow-4-create-a-schedule) |
| See how the app joins a meeting at the right time | [Flow 5](#flow-5-the-timer) and [Flow 6](#flow-6-a-call-runs) |
| See how it controls the real Bridge website | [Flow 10](#flow-10-live-mode) |
| Change something safely | [Part 4](#part-4-nuances) first |
| Find one function | [Cheat sheet](#part-6-cheat-sheet) |

Every link like [`create` · schedule.service.js:192](../src/services/schedule.service.js#L192) opens the exact line in the code.

---

## Part 1. Big picture

### The problem it solves

**Bridge** is an office meeting website. You normally open a meeting link yourself and click Join.

Shadow does that for you. You tell it: "Join *Daily standup* every weekday from 10:00 to 10:30." At 10:00 a cloud assistant enters the meeting. At 10:30 it leaves and records what happened. Your laptop can be switched off.

### The whole system in one diagram

```
   Browser (your React app, a separate project)
      |                                   ^
      | requests                          | live updates
      v                                   |
 +-------------------------------------------+
 |  API  (server.js)                         |
 |  saves plans, answers requests            |
 +-------------------------------------------+
      |                                 |
      | saves and reads                 | small jobs (emails)
      v                                 v
 +---------------------+       +---------------------+
 |  PostgreSQL         |       |  Redis              |
 |  the truth          |       |  a waiting line     |
 +---------------------+       +---------------------+
      ^                                 |
      | "what is due now?"              | hands out jobs
      | saves results                   v
 +-------------------------------------------+
 |  Worker  (worker.js)                      |
 |  joins and leaves meetings on time        |
 +-------------------------------------------+
      |
      v
   Bridge:  simulation (pretend)  or  live (a real browser)
```

**The one sentence to remember:** the API writes the plan, the worker carries it out, and the database connects the two.

### Words you need first

| Word | Meaning |
|---|---|
| **API** | A program that waits for requests and sends back data. Your React app calls it with `fetch`. |
| **Worker** | A second program that does background work. Nobody calls it directly. |
| **Database** | A program that stores data safely on disk. Here it is **PostgreSQL**. |
| **Table, row, column** | A table is like an array of objects. One row is one object. One column is one key. |
| **Redis** | A very fast storage program. Here it is mainly a messenger between the two programs. |
| **Queue** | A waiting line of tasks. One program adds tasks, another takes them out. The library is **BullMQ**. |
| **Job** | One task in the queue, for example "start call 136549d9". |
| **Schedule** | The plan: "every weekday at 10:00". One row. |
| **Call** | One date of that plan: "Monday 4 January at 10:00". One row for each date. |

> Schedule and call are the two most important words in this code. One schedule has many calls.

### Why two programs?

A meeting lasts 30 minutes, but a request should finish in under a second. If the API joined meetings itself, a crash or a restart of the API would also end the meetings. So the slow work has its own program.

### The layers

Every request goes down through the same layers and comes back up:

```
request -> route -> middleware -> controller -> service -> repository -> database
                                                   |
                                          all decisions are here
```

| Layer | Its only job | Similar idea in React | Example |
|---|---|---|---|
| **Route** | Connects a URL to a function | React Router | [schedule.routes.js:14](../src/routes/schedule.routes.js#L14) |
| **Middleware** | A check that runs before your function | A protected route wrapper | [`requireAuth` · auth.middleware.js:3](../src/middlewares/auth.middleware.js#L3) |
| **Validator** | Describes the allowed input | A form schema | [schedule.validator.js:19](../src/validators/schedule.validator.js#L19) |
| **Controller** | Reads the request, calls a service, sends the answer | An event handler | [`create` · schedule.controller.js:12](../src/controllers/schedule.controller.js#L12) |
| **Service** | Makes the decisions (business rules) | A custom hook with the logic | [`create` · schedule.service.js:192](../src/services/schedule.service.js#L192) |
| **Repository** | Reads and writes the database, decides nothing | An `api.js` file, but for the database | [`create` · schedule.repository.js:8](../src/repositories/schedule.repository.js#L8) |

**Why so many?** When something is wrong, you know where to look. A wrong rule is in a service. A wrong query is in a repository.

The other folders:

| Folder | What is inside |
|---|---|
| `src/config` | Settings, and one shared connection for each outside system |
| `src/workers` | Tiny functions that receive a job and call a service |
| `src/utils` | Small helpers that know nothing about meetings |
| `prisma` | The description of all tables |
| `scripts` | Commands you run by hand |
| `tests` | Automatic checks of the behaviour |

### The tables

**Prisma** is the library that turns JavaScript calls into database queries. It reads the table descriptions from one file. When a table changes, a **migration** is added: a small saved step that updates the real database.

| Table | One row is... | Defined at |
|---|---|---|
| `users` | one account | [schema.prisma:11](../prisma/schema.prisma#L11) |
| `sessions` | one sign-in on one device | [schema.prisma:38](../prisma/schema.prisma#L38) |
| `auth_tokens` | one email link (confirm email, reset password) | [schema.prisma:56](../prisma/schema.prisma#L56) |
| `bridge_connections` | one connection to a Bridge account | [schema.prisma:79](../prisma/schema.prisma#L79) |
| `stored_secrets` | one encrypted Bridge login | [schema.prisma:99](../prisma/schema.prisma#L99) |
| `schedules` | one plan | [schema.prisma:126](../prisma/schema.prisma#L126) |
| `calls` | one date of a plan, with its result | [schema.prisma:187](../prisma/schema.prisma#L187) |
| `call_connections` | one period inside a meeting | [schema.prisma:242](../prisma/schema.prisma#L242) |
| `summaries` | one meeting summary | [schema.prisma:253](../prisma/schema.prisma#L253) |
| `notifications` | one message for the user | [schema.prisma:274](../prisma/schema.prisma#L274) |
| `audit_events` | one line of history: who did what | [schema.prisma:294](../prisma/schema.prisma#L294) |
| `simulation_states` | the demo settings of one user | [schema.prisma:311](../prisma/schema.prisma#L311) |
| `worker_heartbeats` | the last time the worker said "I am alive" | [schema.prisma:331](../prisma/schema.prisma#L331) |
| `deployment` | whether this database is for simulation or live | [schema.prisma:339](../prisma/schema.prisma#L339) |

```
users
  |-- sessions
  |-- bridge_connections ---> stored_secrets
  |-- schedules
         |-- calls
               |-- call_connections
               |-- summaries
```

### Simulation and live

One setting, `BRIDGE_MODE` in your `.env` file, chooses what "Bridge" means:

| Mode | What happens at 10:00 |
|---|---|
| `simulation` | Nothing real. The code pretends to join. You can move a demo clock forward. |
| `live` | The worker opens a real browser and enters the real meeting. |

The choice is made in one line: [bridge.service.js:12](../src/services/bridge.service.js#L12). All other code uses the `bridge` object and does not care which one it is. This is like passing a mock API client to a component.

> **Check your `.env`.** When this guide was written it said `BRIDGE_MODE=live`. The example below uses simulation, because it needs no real meeting. Flows 1 to 8 are almost the same in both modes (the biggest difference: live mode has no summaries). Flow 9 is simulation only, and Flow 10 is live only.

---

## Part 2. Our example

We follow **one meeting** through the whole guide. These values come from a real run of this code on a temporary test database. IDs are shortened after the first 8 characters.

| Thing | Value |
|---|---|
| User | "Test User", id `192cec66…` |
| Session | id `9f853993…` |
| Bridge login | the demo **token** `bridge-agent-demo` (a token is a secret text that works like a key) |
| Meeting | "Daily standup", Monday to Friday, 10:00 to 10:30, India time |
| First date | Monday 4 January 2027 |
| Link | `https://meet.example.test/m/daily-standup` |
| Schedule | id `d812d7c2…` |
| First call | id `136549d9…` |

**About times.** The database stores times in **UTC**, the world's standard clock without a local timezone. India is 5 hours 30 minutes ahead. So `2027-01-04T04:30:00.000Z` in the database means 10:00 in India. The `Z` means UTC.

**The life of one call.** The `status` column of a call moves like this:

```
NEEDS_LINK --> SCHEDULED --> JOINING --> IN_PROGRESS --> COMPLETED
                   |            |           |    ^
                   |            |           v    |
                   |            |        RECONNECTING --> FAILED
                   |            |
                   |            +--> WAITING_FOR_HOST --> IN_PROGRESS or FAILED
                   |            +--> FAILED
                   |
                   +--> SKIPPED or CANCELLED
```

Our call takes the straight road: `SCHEDULED`, `JOINING`, `IN_PROGRESS`, `COMPLETED`.

---

## Part 3. The flows

### Flow 1. Starting the programs

**Command:** `npm run start:all`, or `npm run dev` and `npm run worker:dev` in two terminals.

#### The API

| Order | Function | What it does, and why |
|---|---|---|
| 1 | [env.js:104](../src/config/env.js#L104) | Reads `.env` and checks every setting. A missing setting stops the app now, with a clear message, instead of causing a strange error later. |
| 2 | [`checkDatabase` · database.js:14](../src/config/database.js#L14) | Asks the database for its timezone. If it is not UTC the app refuses to start, because calls would begin at the wrong hour. |
| 3 | [`checkDatabaseMode` · deployment.service.js:6](../src/services/deployment.service.js#L6) | Compares the mode of the database with `BRIDGE_MODE`. Pretend meetings and real meetings must never mix in one database. |
| 4 | [app.js:18](../src/app.js#L18) | Builds the **Express** app. Express is the library that receives requests. |
| 5 | [`startRealtime` · realtime.js:10](../src/realtime.js#L10) | Adds **Socket.IO**, a library that keeps a connection open so the server can send messages to the browser. |

#### The worker

[worker.js:20](../worker.js#L20) is a plain object that connects a job name to a function:

| Job name | Runs | When |
|---|---|---|
| `call-step` | [`runCallStep` · call.worker.js:3](../src/workers/call.worker.js#L3) | when a call needs something |
| `auth-email` | [`sendAuthEmail` · auth-email.worker.js:3](../src/workers/auth-email.worker.js#L3) | when an email must be sent |
| `summary` | [`generateSummary` · summary.worker.js:3](../src/workers/summary.worker.js#L3) | after a call (simulation only) |
| `simulation` | [`runSimulationJob` · simulation.worker.js:3](../src/workers/simulation.worker.js#L3) | when the demo clock moves (simulation only) |

Two more functions run on timers inside the worker. They are not Redis jobs, because a hosted Redis counts every command:

| Timer | Runs | When |
|---|---|---|
| `tick` | [`runTick` · maintenance.worker.js:3](../src/workers/maintenance.worker.js#L3) | every 15 seconds |
| `maintenance` | [`runMaintenance` · maintenance.worker.js:9](../src/workers/maintenance.worker.js#L9) | every 10 minutes |

The worker can run 10 jobs at the same time ([limits.js:44](../src/config/limits.js#L44)).

> **If the worker is not running,** schedules are saved but nobody joins the meetings. Check this first if nothing happens at the start time.

---

### Flow 2. Sign up, sign in, and the guard on every request

#### Sign up: `POST /api/auth/register`

What goes in:

```json
{ "name": "Test User", "email": "user-19a06e48…@example.test", "password": "correct horse battery" }
```

**Step 1. The route** [auth.routes.js:13](../src/routes/auth.routes.js#L13)
- **What:** runs `validate`, then the controller.
- **Before it:** [`limitAuthAttempts` · rate-limit.middleware.js:19](../src/middlewares/rate-limit.middleware.js#L19) allows 20 failed attempts in 15 minutes from one address. This slows down password guessing.

**Step 2. `validate`** [validate.middleware.js:4](../src/middlewares/validate.middleware.js#L4)
- **What:** compares the body with [auth.validator.js:9](../src/validators/auth.validator.js#L9). Bad input gets **status** 400. (A status is the number in every answer: 2xx means it worked, 4xx means the request had a problem, 5xx means the server had a problem.) Good input goes into `req.validated`.
- **Why:** later code can trust the values. The library is **Zod**, which you may know from forms.
- **Example:** `timezone` is missing, so it becomes `Asia/Kolkata`.

**Step 3. `register` (controller)** [auth.controller.js:6](../src/controllers/auth.controller.js#L6)
- **What:** calls the service and sends status 201 ("created").
- **Why:** [`toUserResponse` · user.controller.js:3](../src/controllers/user.controller.js#L3) chooses which fields leave the server. The password hash is never one of them.

**Step 4. `register` (service)** [auth.service.js:28](../src/services/auth.service.js#L28)
- **What:** saves the user, asks for a confirmation email, and starts a session.
- **Why the order matters:** the user is saved first, so an email problem does not lose the account.

**Step 5. `hashPassword`** [password.js:8](../src/utils/password.js#L8)
- **What:** turns the password into a **hash**, a scrambled text that cannot be turned back.
- **Why:** if someone steals the database, they still do not have the passwords. A random **salt** (extra characters) makes two equal passwords look different.
- **Example:** `correct horse battery` is stored as `vjCg94rBaMOdf0SQ….NvqnI9/jBa35…` (salt, dot, hash).

**Step 6. `create` (repository)** [user.repository.js:28](../src/repositories/user.repository.js#L28)
- **What:** adds one row to `users` and one to `simulation_states`.
- **Why it can return `null`:** the database allows each email only once. The code turns that database error into `null`, and the service answers "An account with this email already exists."

**Step 7. `startSession`** [auth.service.js:18](../src/services/auth.service.js#L18)
- **What:** adds a row to `sessions` and creates a **JWT**, a small signed text that proves who you are.
- **Example:** this is what is inside our token:

```json
{ "sub": "192cec66…", "sid": "9f853993…", "exp": 1799039821, "iat": 1798435021 }
```

`sub` is the user, `sid` is the session, `exp` is when it ends (7 days). Anyone can read a JWT, but only the server can create a valid one, because only it knows `JWT_SECRET`.

If `REQUIRE_EMAIL_VERIFICATION=true`, step 7 is left out. The user must open the email link first.

#### Sign in: `POST /api/auth/login`

[`login` · auth.service.js:36](../src/services/auth.service.js#L36) finds the user, checks the password with [`verifyPassword` · password.js:14](../src/utils/password.js#L14) and starts a session.

One detail looks strange: for an unknown email it still checks a fake password ([auth.service.js:16](../src/services/auth.service.js#L16)). Without this, unknown emails would get a faster answer, and an attacker could find out which emails exist.

#### The guard: every other request

**`requireAuth`** [auth.middleware.js:3](../src/middlewares/auth.middleware.js#L3)
- **What:** reads the header `Authorization: Bearer <token>`, and puts the user into `req.user`.
- **Uses:** [`authenticate` · auth.service.js:50](../src/services/auth.service.js#L50), which checks the signature **and** looks for the session in the database.
- **Why both:** a JWT alone stays valid until it expires. With a session row, signing out works immediately.
- **Without a token:** `{ "error": "Please sign in again.", "code": "UNAUTHENTICATED" }` with status 401.

**`requireOwned`** [access.service.js:5](../src/services/access.service.js#L5)
- **What:** checks that a record belongs to the user.
- **Why 404 and not 403:** "not found" does not reveal that another user's record exists.

#### Emails, sign out and passwords

| Function | What it does, and why |
|---|---|
| [`queueEmail` · auth-email.service.js:27](../src/services/auth-email.service.js#L27) | Adds an `auth-email` job. Only the user ID goes into the queue, never the secret link. |
| [`sendEmail` · auth-email.service.js:29](../src/services/auth-email.service.js#L29) | Runs in the worker. Creates the link, saves only its hash, and sends the email. With `EMAIL_DRIVER=log` it sends nothing and prints the link in the worker's terminal (development only). |
| [`consume` · auth-token.repository.js:11](../src/repositories/auth-token.repository.js#L11) | Marks a link as used and returns the user, in one query. Two clicks at the same time cannot both work. |
| [`forgotPassword` · auth.service.js:83](../src/services/auth.service.js#L83) | Gives the same answer for known and unknown emails, so nobody can test which emails exist. |
| [`resetPassword` · auth.service.js:93](../src/services/auth.service.js#L93) | Saves the new password and ends every session. |
| [`logout` · auth.service.js:66](../src/services/auth.service.js#L66) | Marks the session as ended and closes its live connection. |
| [`changePassword` · user.service.js:9](../src/services/user.service.js#L9) | Needs the current password. Ends all other sessions but keeps this one. |

#### When something goes wrong

Services throw an [`AppError` · app-error.js:1](../src/utils/app-error.js#L1) with a status, a message and a code. Express catches it and calls [`errorHandler` · error.middleware.js:9](../src/middlewares/error.middleware.js#L9), which always sends the same shape: `{ "error": "...", "code": "..." }`. That is why you see no `try/catch` in the controllers.

---

### Flow 3. Connect Bridge

Shadow must be able to enter meetings as someone. So the user gives it a login for Bridge: `PUT /api/bridge/connection`.

What goes in: `{ "agentToken": "bridge-agent-demo" }`

```
check the token with Bridge --> encrypt and save it --> save the connection row
        | not accepted                                       | something failed
        v                                                    v
   error 422, nothing saved                        the new secret is deleted again
```

**Step 1. Route and controller** [bridge.routes.js:19](../src/routes/bridge.routes.js#L19) and [`saveConnection` · bridge.controller.js:16](../src/controllers/bridge.controller.js#L16)
- **What:** check the shape of the input and call the service.

**Step 2. `save`** [bridge-connection.service.js:60](../src/services/bridge-connection.service.js#L60)
- **What:** runs all the steps below. It is used for connect, reconnect and replace.

**Step 3. `test`** [bridge-connection.service.js:50](../src/services/bridge-connection.service.js#L50)
- **What:** calls `bridge.verifyCredentials`. In simulation: [`verifyCredentials` · bridge-simulation.service.js:15](../src/services/bridge-simulation.service.js#L15). In live mode: [`verifyCredentials` · bridge-live.service.js:27](../src/services/bridge-live.service.js#L27), which opens a browser and looks.
- **Why first:** a wrong login must never be saved.
- **Example:** the demo token is accepted and belongs to `AGENT1001`.

**Step 4. `save` (secret)** [secret.service.js:52](../src/services/secret.service.js#L52)
- **What:** **encrypts** the login and stores it. Encrypting means scrambling with a key, so that it can be turned back only with that key.
- **Why not a hash:** Shadow needs the original token later to join meetings. A hash cannot be turned back.
- **Example:** `VGVQ8vQA0/tAXQURp+bt…` is saved in `stored_secrets`. The key is `ENCRYPTION_KEY` in `.env`.
- **Uses:** [`encrypt` · encryption.js:5](../src/utils/encryption.js#L5).

**Step 5. `runChange`** [change.service.js:10](../src/services/change.service.js#L10)
- **What:** saves the connection row safely. [Flow 4](#flow-4-create-a-schedule) explains this function.
- **Example:** the new row in `bridge_connections`:

| Column | Value |
|---|---|
| `maskedIdentifier` | `AG***01` |
| `secretRef` | `database:f95131bd…` (where the secret is, not the secret) |
| `status` | `CONNECTED` |

**Step 6. The answer.** [`toConnectionView` · bridge-connection.service.js:30](../src/services/bridge-connection.service.js#L30) sends only the masked name and the status. The token never goes back to the browser.

**Disconnect** [`disconnect` · bridge-connection.service.js:119](../src/services/bridge-connection.service.js#L119): deletes the secret, ends a running call and pauses all schedules. Connecting again does **not** restart them. The user must press Resume, so nothing starts by surprise.

---

### Flow 4. Create a schedule

`POST /api/schedules`. This is the heart of the API.

What goes in:

```json
{
  "requestId": "bca3c7af…",
  "meetingName": "Daily standup",
  "meetingUrl": "https://meet.example.test/m/daily-standup",
  "type": "RECURRING",
  "startDate": "2027-01-04",
  "startTime": "10:00",
  "endTime": "10:30",
  "timezone": "Asia/Kolkata",
  "weekdays": [1, 2, 3, 4, 5],
  "summaryEnabled": true
}
```

The short version:

```
check input --> work out the dates --> check the link --> LOCK the user
   --> Bridge connected? --> overlaps? --> save 1 schedule + 31 calls --> UNLOCK
   --> tell the browser --> answer 201
```

#### Before the database

**Step 1. Route** [schedule.routes.js:14](../src/routes/schedule.routes.js#L14)
- **What:** `requireAuth`, then `validate`, then the controller.
- **Example:** [schedule.validator.js:19](../src/validators/schedule.validator.js#L19) fills in what is missing: `linkMode: "SAME_LINK"`, `microphone: false`, `camera: false`.

**Step 2. `create` (controller)** [schedule.controller.js:12](../src/controllers/schedule.controller.js#L12)
- **What:** calls the service. Sends 201 for a new schedule, or 200 if it already existed.

**Step 3. `create` (service)** [schedule.service.js:192](../src/services/schedule.service.js#L192)
- **What:** runs every step below.
- **First check:** has this `requestId` been used before? If yes, return the old schedule.
- **Why:** a double click or a bad network can send the form twice. The React app makes one ID when the form opens, so both requests give one schedule. This property is called **idempotent**: doing it twice has the same effect as doing it once.

**Step 4. `checkMedia`** [schedule.service.js:36](../src/services/schedule.service.js#L36)
- **What:** refuses microphone or camera.
- **Why:** a cloud browser cannot use your computer's devices.

**Step 5. `planNewRule`** [schedule.service.js:62](../src/services/schedule.service.js#L62)
- **What:** checks the rule and creates the list of dates. It uses four helpers:

| Helper | What it does | Our example |
|---|---|---|
| [`checkRule` · schedule.service.js:25](../src/services/schedule.service.js#L25) | The end must be after the start. A series needs at least one weekday. | fine |
| [`listRuleDates` · recurrence.js:4](../src/utils/recurrence.js#L4) | Goes day by day and keeps the chosen weekdays | 4, 5, 6, 7, 8, 11 January… |
| [`resolveCallTimes` · local-time.js:34](../src/utils/local-time.js#L34) | Turns "10:00 in India" into an exact moment | `2027-01-04T04:30:00.000Z` |
| [`listConflictDates` · schedule-planning.service.js:120](../src/services/schedule-planning.service.js#L120) | Looks 400 days ahead | 287 dates |

**Step 6. `protect`** [meeting-link.service.js:14](../src/services/meeting-link.service.js#L14)
- **What:** checks the link, encrypts it, and makes a masked version.
- **Why check:** only addresses in `BRIDGE_MEETING_LINKS` are allowed. Otherwise someone could make the worker's browser open any website, with a login inside it.
- **Why encrypt:** anyone with the link could enter the meeting.
- **Example:** saved as `cC226pFZ/s9m8sj6…`, shown as `meet.example.test/•••dup`.

#### Inside the lock

**Step 7. `runChange`** [change.service.js:10](../src/services/change.service.js#L10)
- **What:** runs your changes inside one **transaction**. A transaction is a group of database changes that all succeed or all fail. If the app crashes in the middle, nothing is half saved.
- **Also:** it collects messages for the browser and sends them only **after** everything is saved.
- **Why:** otherwise the browser could hear "new schedule!" about something that was then cancelled.

**Step 8. `withUserLock`** [transaction.repository.js:6](../src/repositories/transaction.repository.js#L6)
- **What:** **locks** the row of this user. A second change by the same user must wait. Other users are not affected.
- **Why:** imagine two overlapping schedules sent at the same moment. Both check "is the time free?", both see "yes", and both save. With the lock, the second one checks after the first is saved, and sees the overlap. This kind of bug is called a **race condition**.

**Step 9. `requireConnectedBridge`** [schedule.service.js:44](../src/services/schedule.service.js#L44)
- **What:** stops with 409 if Bridge is not connected.

**Step 10. `findConflict`** [schedule-planning.service.js:91](../src/services/schedule-planning.service.js#L91)
- **What:** looks for a meeting at the same time.

| Helper | What it does |
|---|---|
| [`listBusy` · call.repository.js:79](../src/repositories/call.repository.js#L79) | Loads saved calls in that period |
| [`listOpenSeries` · schedule.repository.js:40](../src/repositories/schedule.repository.js#L40) | Loads repeating schedules, because their later dates have no rows yet |
| [`canOverlap` · schedule-planning.service.js:83](../src/services/schedule-planning.service.js#L83) | Quickly drops schedules whose clock times never touch |
| [`firstOverlap` · schedule-planning.service.js:70](../src/services/schedule-planning.service.js#L70) | Walks through both sorted lists and finds the first overlap |

- **Note:** 10:00–10:30 and 10:30–11:00 are allowed together. Touching is not overlapping.
- **Example:** nothing found.

**Step 11. Save the schedule** [`create` · schedule.repository.js:8](../src/repositories/schedule.repository.js#L8)
- **Example:** one row in `schedules`. The important columns:

| Column | Value | Meaning |
|---|---|---|
| `status` | `SCHEDULED` | active |
| `weekdays` | `[1,2,3,4,5]` | 1 is Monday |
| `materializedThrough` | `2027-02-15` | call rows exist up to this date |
| `requestId` | `bca3c7af…` | stops duplicates |

**Step 12. Save the calls** [`buildCall` · schedule-planning.service.js:49](../src/services/schedule-planning.service.js#L49) and [`createMany` · call.repository.js:21](../src/repositories/call.repository.js#L21)
- **What:** makes one row for each date, but only for 42 days ([`rollingEnd` · schedule-planning.service.js:16](../src/services/schedule-planning.service.js#L16)). They are counted from today, or from the first date if that is later.
- **Why not all dates:** this series has no end. The worker adds more rows later ([Flow 5](#flow-5-the-timer)).
- **Why each call copies the name, time and link:** if you change the schedule next month, old calls must still show what really happened.
- **Example:** 31 rows, from 4 January to 15 February. The first one:

| Column | Value |
|---|---|
| `id` | `136549d9…` |
| `localDate` | `2027-01-04` |
| `startAt` | `2027-01-04T04:30:00.000Z` |
| `endAt` | `2027-01-04T05:00:00.000Z` |
| `status` | `SCHEDULED` |
| `summaryStatus` | `PENDING` |
| `joinedAt`, `leftAt` | `null` |

**Step 13. `afterCallsSaved`** [schedule.service.js:251](../src/services/schedule.service.js#L251)
- **What:** sends alerts that cannot wait, for example "this call is tomorrow and has no link".
- **Example:** nothing to say.

#### After saving

**Step 14. `publish`** [realtime.service.js:7](../src/services/realtime.service.js#L7)
- **What:** sends `schedule.updated` to the user's open browser tabs.

**Step 15. `toScheduleViews`** [schedule.service.js:87](../src/services/schedule.service.js#L87)
- **What:** builds the answer: a readable sentence, the next call and the allowed buttons.
- **Example (shortened):**

```json
{
  "id": "d812d7c2…",
  "description": "Every Monday to Friday, 10:00–10:30 AM IST, starting 4 January 2027",
  "maskedLink": "meet.example.test/•••dup",
  "status": "SCHEDULED",
  "nextCall": { "localDate": "2027-01-04", "status": "SCHEDULED", "allowedActions": ["EDIT", "SKIP"] },
  "allowedActions": ["EDIT", "PAUSE", "DUPLICATE", "DELETE", "DELETE_HISTORY"]
}
```

> **Tip for your React app:** use `allowedActions` to show or hide buttons. Then the rules stay in one place, the server.

**Preview** [`preview` · schedule.service.js:167](../src/services/schedule.service.js#L167) runs the same checks and saves nothing. The form can call it while the user types.

**Two kinds of series.** `linkMode` can also be `NEW_LINK_EACH_CALL`. Then only the first date gets the link. The other calls start as `NEEDS_LINK`, and the user adds each link later.

---

### Flow 5. The timer

Now the browser is closed. How does the worker know that it is 10:00?

**The idea:** every 15 seconds the worker asks the database "what is due in the next 20 seconds?", and puts each answer into the queue with an exact delay.

```
every 15 s
   tick --> planDueSteps --> database: "what is due?" --> queue (with a delay)
                                                         |
                                     at the exact time   v
                                 runCallStep --> runQueuedStep --> runStep
                                                                     |
                                            PRECHECK, START, RETRY, END or LINK_REMINDER
```

**Why not one long timer for each meeting?** A timer lives in memory. After a restart it is gone. The database remembers.

**Why not put the job into Redis when the schedule is created?** Then every edit would have to find and change old jobs. Here an edited call simply appears at its new time in the next question.

#### The five steps a call can need

[`pendingSteps` · call.repository.js:209](../src/repositories/call.repository.js#L209) is an **SQL** query. SQL is the language of databases. It finds:

| Step | When it is due | Only if the call is |
|---|---|---|
| `LINK_REMINDER` | 24 hours before the start | `NEEDS_LINK`, not reminded yet |
| `PRECHECK` | 10 minutes before the start | `SCHEDULED`, not checked yet |
| `START` | at the start | `SCHEDULED` or `NEEDS_LINK` |
| `RETRY` | at `nextRetryAt`: after a lost connection, or when Shadow comes back after a mention | `RECONNECTING` |
| `END` | at the end | joining, waiting, running or reconnecting |

#### The functions in order

**Step 1. `planDueSteps`** [maintenance.service.js:17](../src/services/maintenance.service.js#L17)
- **What:** says "I am alive", asks for due steps, and queues them.
- **Example:** five seconds before 10:00 the query really returned:

```json
{ "callId": "136549d9…", "type": "START", "dueAt": "2027-01-04T04:30:00.000Z", "delayMs": 4997 }
```

**Step 2. `listDueSteps`** [call.repository.js:238](../src/repositories/call.repository.js#L238)
- **What:** runs the query for all users, each on their own clock.

**Step 3. `enqueue`** [queue.service.js:5](../src/services/queue.service.js#L5)
- **What:** adds the job. If Redis is down it returns `false` and does not crash.
- **Why that is safe:** the database still knows the step is open, so the next tick finds it again.
- **Example:** the job is named `START-136549d9…-1799037000000`. BullMQ ignores a second job with the same name, so finding a step twice is harmless.

**Step 4. `runQueuedStep`** [call-execution.service.js:261](../src/services/call-execution.service.js#L261)
- **What:** receives the job. If it came a few milliseconds early, it waits.
- **Why:** a call must never start early.

**Step 5. `runStep`** [call-execution.service.js:197](../src/services/call-execution.service.js#L197)
- **What:** picks the function for the step type.

> **The safety rule:** a job is only a hint. Every step reads the call from the database again before it acts. An old, repeated or cancelled job changes nothing.

#### Other things the timer does

| Function | What it does, and why |
|---|---|
| [`resumeStaleJoins` · maintenance.service.js:49](../src/services/maintenance.service.js#L49) | Finds calls that have been "joining" for 2 minutes because the worker crashed, and tries again. |
| [`recoverLostSessions` · maintenance.service.js:55](../src/services/maintenance.service.js#L55) | Live only. Finds running calls whose worker disappeared. |
| [`runMaintenance` · maintenance.service.js:38](../src/services/maintenance.service.js#L38) | Every 10 minutes: adds new dates, restarts stuck summaries, deletes old sessions and links. |
| [`extendSeries` · schedule-planning.service.js:144](../src/services/schedule-planning.service.js#L144) | Adds the next call rows of an endless series. So our standup never runs out of dates. |

---

### Flow 6. A call runs

This is one meeting from beginning to end.

| Time in India | Step | `status` afterwards | What was saved |
|---|---|---|---|
| 09:50 | `PRECHECK` | `SCHEDULED` | `precheckedAt` |
| 10:00 | `START`, first part | `JOINING` | `joinAttempts: 1` |
| 10:00 | Bridge says "admitted" | `IN_PROGRESS` | `joinedAt: 04:30:00.010Z` |
| 10:30 | `END` | `COMPLETED` | `leftAt: 05:00:00.000Z`, `connectedSeconds: 1800` |

#### 09:50, the check before the call

**`precheck`** [call-execution.service.js:172](../src/services/call-execution.service.js#L172)
- **What:** checks that the Bridge login still works.
- **Why 10 minutes early:** if the login has expired, the user gets an alert and still has time to fix it.
- **Example:** the login works, so only `precheckedAt` is saved.

#### 10:00, the start

The start has **three parts**, and the order is important:

```
 part 1 (locked)          part 2 (NOT locked)        part 3 (locked)
 status = JOINING   -->   ask Bridge to enter   -->  save the result
 very fast                can take 90 seconds        very fast
```

**Why not lock during part 2?** While the lock is held, this user could not save anything. Nobody wants a frozen app for 90 seconds.

**Part 1. `start`** [call-execution.service.js:77](../src/services/call-execution.service.js#L77)
- **What:** reads the call again, looks for a reason not to start, and sets `JOINING`.
- **Uses:** [`findStartProblem` · call-execution.service.js:65](../src/services/call-execution.service.js#L65), which knows these reasons:

| Situation | Result |
|---|---|
| The schedule is paused | `SKIPPED` |
| No link | `SKIPPED`, "Missing link" |
| More than 5 minutes late | `SKIPPED`, "Start missed" |
| `EXECUTION_ENABLED=false` | `SKIPPED` |
| Bridge not connected, or the login has a problem | `FAILED` |
| Another call is still running | `FAILED` |

**Part 2. `requestJoin`** [call-execution.service.js:103](../src/services/call-execution.service.js#L103)
- **What:** decrypts the login and the link, and calls `bridge.join`.
- **In simulation:** [`join` · bridge-simulation.service.js:36](../src/services/bridge-simulation.service.js#L36) reads the demo settings and answers at once.
- **In live mode:** [`join` · bridge-live.service.js:108](../src/services/bridge-live.service.js#L108) opens a browser ([Flow 10](#flow-10-live-mode)).
- **Example:** the answer is `{ "state": "ADMITTED" }`.

**Part 3. `applyBridgeResult`** [call-execution.service.js:27](../src/services/call-execution.service.js#L27)
- **What:** turns the answer into a new status:

| Bridge says | New status |
|---|---|
| `ADMITTED` | `IN_PROGRESS` |
| `WAITING` | `WAITING_FOR_HOST` |
| `RETRY` | `RECONNECTING`, try again after 30 seconds, then after 60 |
| `FAILED` | `FAILED` with a reason |

- **Example:** a row in `call_connections` with `connectedAt: 04:30:00.010Z`, and `disconnectedAt: null` because the call is still running.

#### 10:30, the end

**`end`** [call-execution.service.js:157](../src/services/call-execution.service.js#L157) and **`endActive`** [call-execution.service.js:144](../src/services/call-execution.service.js#L144)
- **What:** leave the meeting and choose the result. If we were inside: `COMPLETED`. If we never got in: `FAILED`.

**`closeAttempt`** [call-outcome.service.js:92](../src/services/call-outcome.service.js#L92)
- **What:** closes the connection row, adds up the connected time, decides if a summary is possible, and saves everything.
- **Why adding up:** the assistant may have been disconnected for a while. That time must not count.
- **Example:** 10:00 to 10:30 is `1800` seconds.

**`notifyResult`** [call-outcome.service.js:39](../src/services/call-outcome.service.js#L39)
- **Example:** *"Daily standup" on 4 January 2027, 10:00–10:30 AM IST: Reached the scheduled end.*

**`finishScheduleIfDone`** [call-outcome.service.js:63](../src/services/call-outcome.service.js#L63)
- **What:** marks the schedule `FINISHED` when no dates are left.
- **Example:** our series has no end, so it stays `SCHEDULED`.

#### What if the connection drops?

On Tuesday 5 January we made the connection drop at 10:10 and let the second attempt work. These are the real results:

```
10:00:00  connected
10:10:00  connection drops        status RECONNECTING
10:10:30  attempt 1 fails
10:11:30  attempt 2 works         status IN_PROGRESS
10:30:00  end                     status COMPLETED

connected time = 1800 - 90 = 1710 seconds, in 2 rows of call_connections
```

- [`handleBridgeEvent` · call-execution.service.js:233](../src/services/call-execution.service.js#L233) receives every event during a call: admitted, denied, ended by the host, removed, connection lost. It also refuses events that do not fit the current status.
- [`retry` · call-execution.service.js:128](../src/services/call-execution.service.js#L128) makes one new attempt.
- After two failed attempts the call becomes `FAILED`, "Connection lost". The time before the drop is kept.
- If the host **denies or removes** the assistant, it never tries again. That is a decision by a person, not a technical problem.

---

### Flow 7. Summary, notifications and live updates

#### The summary

> **Important:** the summaries are **not real AI**. In simulation they are fixed sample texts. In live mode there are no summaries, because nothing reads what people say yet.

```
call ends --> summaryStatus PENDING --> job "summary" --> GENERATING --> READY
                                                               |
                                                               +--> FAILED (the user can retry)
```

| Function | What it does, and why |
|---|---|
| [`generate` · summary.service.js:98](../src/services/summary.service.js#L98) | Runs in the worker and manages the whole process. |
| [`claimSummary` · call.repository.js:277](../src/repositories/call.repository.js#L277) | Changes `PENDING` to `GENERATING` in one query. If two jobs try, only one wins. |
| [`summarize` · summary-simulation.service.js:49](../src/services/summary-simulation.service.js#L49) | Picks one of five sample texts by date. |
| [`saveReady` · summary.repository.js:21](../src/repositories/summary.repository.js#L21) | Saves the text and the status `READY` together. |
| [`isPartial` · summary.service.js:91](../src/services/summary.service.js#L91) | Marks a summary as partial if the assistant missed part of the meeting. |
| [`retry` · summary.service.js:57](../src/services/summary.service.js#L57) | Tries a failed summary again. It never joins the meeting again. |

**Our example:**

```json
{
  "status": "READY",
  "content": {
    "overview": "Daily standup, 4 January 2027: Support requests from the week were discussed and grouped by cause.",
    "actionItems": [{ "text": "Check the invoice date report", "owner": "Kabir", "dueDate": "Friday" }],
    "isPartial": false,
    "isSimulated": true
  }
}
```

A call gets no summary (`UNAVAILABLE`) if it was never joined, if there were no **captions** (a text of what people say), or if it was connected for less than 60 seconds. A summary problem never changes the result of the call.

#### Notifications

[`createOnce` · notification.repository.js:16](../src/repositories/notification.repository.js#L16) saves a message only once. Each one has a `dedupeKey`, for example `result:136549d9…`, and the database refuses the same key twice. So a repeated job cannot send you two alerts.

After our call there are two notifications: "Call completed" and "Summary ready".

#### Live updates

```
worker saves a change --> Redis --> API --> Socket.IO --> your open browser tab
```

- [realtime.js:9](../src/config/realtime.js#L9) sends messages through Redis, because the worker has no connection to the browser. Only the API has one.
- [`startRealtime` · realtime.js:10](../src/realtime.js#L10) puts each browser into a "room" with the user's ID. The server chooses the room, so nobody can listen to another user.
- A message contains only IDs and a status, such as `{ "callId": "136549d9…", "status": "IN_PROGRESS" }`. The React app then loads the details again.
- A missed message is not repeated. So the React app should reload its data after every reconnect.

---

### Flow 8. Changing things later

Everything here that saves something uses `runChange`, so it is locked and saved safely.

#### Change one date: `PATCH /api/calls/:id`

**`update`** [call.service.js:38](../src/services/call.service.js#L38)
- **What:** changes the link, time or summary setting of one call, and marks it as **overridden**. That means "this date has its own value".
- **Example:** we moved Wednesday 6 January to 15:00. Its `timeOverridden` became `true`. No other date changed.

#### Change this and all future dates: `PATCH /api/schedules/:id`

This is the hardest part of the code. The problem: we want 11:00 for all future calls, but Wednesday already has its own time.

**`planChange`** [schedule-change.service.js:57](../src/services/schedule-change.service.js#L57)
- **What:** works out every row to update, add or remove, and saves **nothing**.
- **Why separate:** the preview and the real edit use the same function. So the preview shows exactly what the edit would do at that moment.

| Step | Function | Our example |
|---|---|---|
| 1 | [`previewChange` · schedule-change.service.js:185](../src/services/schedule-change.service.js#L185) shows the plan | 29 calls would change, and Wednesday is listed as overridden |
| 2 | [`update` · schedule-change.service.js:203](../src/services/schedule-change.service.js#L203) without a choice | Error 409: *"1 call(s) have their own settings. Choose to keep or replace them."* |
| 3 | The same with `"overridePolicy": "KEEP"` | saved |

The real result:

| Date | Time | Why |
|---|---|---|
| 4 January | 10:00 | already over, never changed |
| 5 January | 10:00 | already over, never changed |
| 6 January | 15:00 | its own time was kept |
| 7 January | 11:00 | changed |
| 8 January | 11:00 | changed |

#### Other actions

| Action | Function | Good to know |
|---|---|---|
| Skip one date | [`skip` · call.service.js:98](../src/services/call.service.js#L98) | Only before it starts |
| Leave a running call | [`leave` · call.service.js:112](../src/services/call.service.js#L112) | The result is `COMPLETED`, or `CANCELLED` if we never got in |
| Pause | [`pause` · schedule-change.service.js:255](../src/services/schedule-change.service.js#L255) | A running call continues |
| Resume | [`resume` · schedule-change.service.js:269](../src/services/schedule-change.service.js#L269) | Missed dates become `SKIPPED`. Checks for overlaps again, because other meetings may have been added. |
| Delete a schedule | [`cancel` · schedule-change.service.js:300](../src/services/schedule-change.service.js#L300) | Sets `CANCELLED`. History stays, and a running call continues. |
| Delete history | [`removeHistory` · schedule-change.service.js:317](../src/services/schedule-change.service.js#L317) | Deletes past calls and their summaries |
| Copy | [`getDuplicate` · schedule.service.js:147](../src/services/schedule.service.js#L147) | Returns form values without date and link. Saves nothing. |

---

### Flow 9. The demo tools

**Simulation only.** In live mode [`requireSimulation` · simulation.middleware.js:5](../src/middlewares/simulation.middleware.js#L5) answers 404.

Nobody wants to wait until Monday to test a meeting. So every user has a **demo clock**: the real time plus a saved difference (`clockOffsetMs`).

**`now`** [clock.service.js:6](../src/services/clock.service.js#L6) is the function that all meeting code uses instead of `new Date()`. In live mode it returns the real time.

| Function | What it does, and why |
|---|---|
| [`advanceClock` · simulation.service.js:46](../src/services/simulation.service.js#L46) | Receives "go forward 60 minutes", at most 31 days. Starts a job and answers at once. |
| [`moveClock` · simulation-job.service.js:22](../src/services/simulation-job.service.js#L22) | Does not jump. It stops at every due step and runs it. So calls start and end at the right time, even if you skip a week. |
| [`updateSettings` · simulation.service.js:32](../src/services/simulation.service.js#L32) | Chooses what the pretend Bridge does: admit, deny, network error, expired login. |
| [`sendCallEvent` · simulation.service.js:59](../src/services/simulation.service.js#L59) | Makes something happen in a running call, for example "the host ends it". |
| [`reset` · simulation-job.service.js:41](../src/services/simulation-job.service.js#L41) | Deletes the demo data of one user. |
| [`seedDemo` · simulation-seed.service.js:18](../src/services/simulation-seed.service.js#L18) | Fills an account with sample meetings. It uses the real code, so the data is realistic. |

---

### Flow 10. Live mode

Here the worker controls a real browser. The tool is **Playwright**: it clicks and reads web pages from code. The browser is **Chromium**, the open version of Chrome. It is **headless**, which means it has no visible window.

| File | Knows about |
|---|---|
| `bridge-live.service.js` | sessions: open, watch and close browsers |
| `bridge-page.service.js` | the Bridge web page: what is visible, what to click |
| `config/browser.js` | a safe browser: no camera, no microphone, no other websites |

#### Entering

```
open browser --> right account? --> open the room --> muted? --> enter --> watch
```

**Step 1. `join`** [bridge-live.service.js:108](../src/services/bridge-live.service.js#L108)
- **What:** checks the limit (`BRIDGE_MAX_CALLS`, default 3), remembers the session, and gives up after 90 seconds.
- **Why a limit:** each call is a whole browser and needs a lot of memory.

**Step 2. `openBrowser`** [browser.js:34](../src/config/browser.js#L34)
- **What:** opens a new browser with the token already in `localStorage`, where the Bridge page expects it.
- **Why a new one each time:** users never share cookies, and closing it deletes everything.
- **Safety:** the page may only move inside the Bridge address, and the camera and microphone are refused.

**Step 3. `verifyAgent`** [bridge-page.service.js:133](../src/services/bridge-page.service.js#L133)
- **What:** opens the account page and reads which account is signed in.

**Step 4. Enter the room.** There are two ways, because Bridge has two designs:

| Bridge design | Functions |
|---|---|
| Has a Join button | [`openRoom` · bridge-page.service.js:188](../src/services/bridge-page.service.js#L188), then [`enterRoom` · bridge-page.service.js:202](../src/services/bridge-page.service.js#L202) |
| Enters as soon as the page opens (`entersOnOpen: true`) | [`enterByOpening` · bridge-page.service.js:219](../src/services/bridge-page.service.js#L219) |

**How does the code know what is on the page?** [`readStatus` · bridge-page.service.js:81](../src/services/bridge-page.service.js#L81) looks for elements with **CSS selectors**, for example `.joined` or `.mic-off`. They are in a JSON file, `BRIDGE_UI_FILE`. If Bridge changes its design, you update that file, not the code. See [BRIDGE_CHANGES.md](BRIDGE_CHANGES.md).

**Step 5. `findRoomProblem`** [bridge-page.service.js:153](../src/services/bridge-page.service.js#L153)
- **What:** checks the right room, the right account, the word "Agent" in the name, and that microphone and camera are off.
- **Why:** other people in the meeting must be able to see that this is an assistant.
- **Note:** `BRIDGE_REQUIRE_AGENT_NAME=false` switches off the check of the account and the name inside the room. Then nobody may notice that it is an assistant. The worker log shows `shownAs`, so check it there.

#### Watching

**`watch`** [bridge-live.service.js:252](../src/services/bridge-live.service.js#L252) runs every 2 seconds while calls are open:

| Function | What it does, and why |
|---|---|
| [`saveSignsOfLife` · bridge-live.service.js:229](../src/services/bridge-live.service.js#L229) | Saves "still connected" (`sessionSeenAt`). Also asks which calls are still active, and leaves the others. |
| [`checkRoom` · bridge-live.service.js:201](../src/services/bridge-live.service.js#L201) | Reads the page again. |
| [`judge` · bridge-live.service.js:176](../src/services/bridge-live.service.js#L176) | Decides what it means: fine, admitted, ended, removed, or unclear. |
| [`finish` · bridge-live.service.js:165](../src/services/bridge-live.service.js#L165) | Closes the browser and remembers the event. |
| [`deliver` · bridge-live.service.js:170](../src/services/bridge-live.service.js#L170) | Sends the event to `handleBridgeEvent`, again and again until it is saved. |

"Unclear" for more than 10 seconds counts as a lost connection.

#### How "Leave now" works

The browser belongs to the worker, but the button calls the API. They do not talk directly:

```
you click Leave --> API saves COMPLETED in the database
                        |
                        | within about 2 seconds
                        v
                    worker sees that the call is over --> closes the browser
```

#### If the worker stops

- **Normal stop** (Ctrl+C): [`shutdown` · bridge-live.service.js:151](../src/services/bridge-live.service.js#L151) leaves every room first and marks the calls for a new attempt.
- **Crash:** nobody saves `sessionSeenAt` any more. After 60 seconds a new worker notices and goes back into the meeting. The gap is not counted as connected time.

---

### Flow 11. Reading data

Pages that only show data use a short path without a lock:

| Request | Service | Good to know |
|---|---|---|
| `GET /api/dashboard` | [`get` · dashboard.service.js:15](../src/services/dashboard.service.js#L15) | Loads 10 things at the same time with `Promise.all` |
| `GET /api/schedules` | [`list` · schedule.service.js:132](../src/services/schedule.service.js#L132) | Search, filter, sort and pages |
| `GET /api/calls` | [`list` · call.service.js:20](../src/services/call.service.js#L20) | `scope` can be `upcoming`, `active` or `past` |
| `GET /api/calls/:id` | [`get` · call.service.js:26](../src/services/call.service.js#L26) | Also returns the connection periods and the history |
| `GET /api/calls/:id/link` | [`getLink` · call.service.js:32](../src/services/call.service.js#L32) | The only place that returns the full meeting link |
| `GET /api/summaries` | [`list` · summary.service.js:20](../src/services/summary.service.js#L20) | Filter by date and name |
| `GET /api/notifications` | [`list` · notification.service.js:4](../src/services/notification.service.js#L4) | Also returns the unread count |
| `GET /api/health/ready` | [`ready` · health.controller.js:10](../src/controllers/health.controller.js#L10) | Says 503 if Redis or the worker is down |

Calls go through [`toCallView` · call-view.service.js:59](../src/services/call-view.service.js#L59) before they are sent. It hides the encrypted link and turns codes into text, for example `SCHEDULED_END` into "Reached the scheduled end".

All URLs with examples are in [FRONTEND_API.md](FRONTEND_API.md).

---

## Part 4. Nuances

These are places where the code looks strange for a good reason. Read this before you change something.

### Time

| What you see | Why | What breaks if you change it |
|---|---|---|
| `clockService.now(userId)` instead of `new Date()` in meeting code | Every user has a demo clock | Simulation shows wrong results |
| Local date, local time **and** `startAt` are all saved | "10:00 in New York" is a different moment in summer and winter | Meetings move by one hour when the clocks change |
| `timeIssue: "NONEXISTENT"` in [`resolve` · local-time.js:22](../src/utils/local-time.js#L22) | On one spring night, clocks jump from 02:00 to 03:00. So 02:30 does not exist. | The call would start at a time the user never chose |
| The tick is every 15 s, but it looks 20 s ahead | The two periods overlap a little | With a smaller window, steps between two ticks start late |

### Doing things only once

| What you see | Why | What breaks if you change it |
|---|---|---|
| Every step reads the call again | A job may be old or repeated | Cancelled meetings would be joined |
| `WHERE status = …` inside the update, as in [`claimSummary` · call.repository.js:277](../src/repositories/call.repository.js#L277) | Checking and changing happen in one move | Two workers would do the same work |
| A database rule for one active call per user ([migration, line 351](../prisma/migrations/20261226000000_init/migration.sql#L351)) | A second safety net below the code | A bug could join two meetings at once |
| `requestId` and `dedupeKey` | Repeated requests and jobs are normal | Double schedules and double alerts |

### Saving

| What you see | Why | What breaks if you change it |
|---|---|---|
| Joining happens **outside** the lock | It can take 90 seconds | The user's app would freeze |
| If saving fails after joining, `requestJoin` leaves the room | The database is the truth | An assistant sits in a meeting and nobody knows |
| Messages go out after the transaction | It could still fail | The browser shows things that do not exist |
| `runChange` gives you `db`, and you must pass it on | Only queries with this `db` are inside the transaction | Forgetting it means the change is saved separately, or waits for its own lock |

### Secrets

| What you see | Why | What breaks if you change it |
|---|---|---|
| Passwords are hashed, links and tokens are encrypted | We compare passwords, but we need to use the tokens | – |
| `ENCRYPTION_KEY` must never be lost or changed | It is the only way to read saved links and logins | All saved links and Bridge logins become useless |
| Live mode logs only the **name** of a browser error | The message can contain a meeting link | Private links in the log files |

### Settings that surprise people

- `EXECUTION_ENABLED=false` does not wait. Calls that become due are marked `SKIPPED`.
- Changing `BRIDGE_MODE` needs a new, empty database. The app refuses to start otherwise.
- Changing `.env` needs a restart of **both** programs.
- All time limits are in one file: [limits.js:8](../src/config/limits.js#L8).

---

## Part 5. What is not built, and known limits

### Not built yet

| Missing | Details |
|---|---|
| Real AI summaries | Only sample texts in simulation, and none in live mode |
| Alerts when someone says your name | Needs approved captions of what people say |
| Mobile notifications | Only messages inside the app |
| The React app | It is not in this repository |
| Deleting an account or changing its email | There is no request for it |
| Blocking a user | The `disabledAt` column works, but you must set it by hand in the database |

### Not proven yet

- **Live mode with the real Bridge.** The README says it was tested only with a small stand-in website ([fake-bridge.js](../tests/fake-bridge.js)). All 77 automatic tests passed on 28 December 2026, but they use that stand-in too, and they run without a real Redis.
- **Google Secret Manager**, a Google service that stores secrets (`SECRET_STORE=gcp`), is written, but the README says it was never used with a real project.
- **Cloud deployment.** The README says it is not set up. But there is a `Dockerfile` and a `compose.yaml`. They are for **Docker**, a tool that packs a program with everything it needs to run on a server. So the README may be out of date here.

### Known limits

| Limit | What it means |
|---|---|
| Attempts are counted in the memory of each API program | A restart, or a second API program, starts counting again |
| All workers share one "I am alive" row | If one of two workers stops, the health check still says OK |
| Few live calls at once (`BRIDGE_MAX_CALLS`) | More calls wait for a retry, and can fail |
| Sign up ignores an email that could not be queued ([`register` · auth.service.js:28](../src/services/auth.service.js#L28)) | If Redis is down and email confirmation is required, the user gets no email and no error. They must ask for a new one. |
| `compose.yaml` does not pass on `BRIDGE_REQUIRE_AGENT_NAME` | On that server it is always `true` |
| In the Bridge design without a Join button, the end of a meeting looks like a removal | The history says "Removed by host" even if the host ended the meeting |
| Two functions are never used: [`updateIfStatus` · call.repository.js:26](../src/repositories/call.repository.js#L26) and [`recordMany` · audit.repository.js:5](../src/repositories/audit.repository.js#L5) | Harmless leftovers |

---

## Part 6. Cheat sheet

Every named function in `server.js`, `worker.js` and `src`. The file name opens the line. Use Ctrl+F to search.

| Function | File | Line | Purpose |
|---|---|---|---|
| `startRealtime` | [realtime.js](../src/realtime.js#L10) | 10 | Adds live updates to the API and puts each browser into its user's room |
| `requireAuth` | [middlewares/auth.middleware.js](../src/middlewares/auth.middleware.js#L3) | 3 | Blocks requests without a valid session and sets `req.user` |
| `requireSocketAuth` | [middlewares/auth.middleware.js](../src/middlewares/auth.middleware.js#L12) | 12 | The same check for a live connection |
| `notFound` | [middlewares/error.middleware.js](../src/middlewares/error.middleware.js#L4) | 4 | Answers 404 for unknown URLs |
| `errorHandler` | [middlewares/error.middleware.js](../src/middlewares/error.middleware.js#L9) | 9 | Turns every error into the same JSON shape |
| `createLimiter` | [middlewares/rate-limit.middleware.js](../src/middlewares/rate-limit.middleware.js#L7) | 7 | Builds a limiter with the shared settings |
| `limitAuthAttempts` | [middlewares/rate-limit.middleware.js](../src/middlewares/rate-limit.middleware.js#L19) | 19 | At most 20 failed sign-in attempts in 15 minutes |
| `limitEmailRequests` | [middlewares/rate-limit.middleware.js](../src/middlewares/rate-limit.middleware.js#L22) | 22 | At most 5 email requests in 15 minutes |
| `limitCredentialChecks` | [middlewares/rate-limit.middleware.js](../src/middlewares/rate-limit.middleware.js#L25) | 25 | At most 10 Bridge login checks in 15 minutes (live) |
| `requestLog` | [middlewares/request-log.middleware.js](../src/middlewares/request-log.middleware.js#L4) | 4 | Writes one log line for each request |
| `requireSimulation` | [middlewares/simulation.middleware.js](../src/middlewares/simulation.middleware.js#L5) | 5 | Answers 404 for demo tools in live mode |
| `validate` | [middlewares/validate.middleware.js](../src/middlewares/validate.middleware.js#L4) | 4 | Checks body, params or query against a schema |
| `toSessionResponse` | [controllers/auth.controller.js](../src/controllers/auth.controller.js#L4) | 4 | Chooses the fields of a sign-in answer |
| `register` | [controllers/auth.controller.js](../src/controllers/auth.controller.js#L6) | 6 | Sign up |
| `login` | [controllers/auth.controller.js](../src/controllers/auth.controller.js#L11) | 11 | Sign in |
| `logout` | [controllers/auth.controller.js](../src/controllers/auth.controller.js#L15) | 15 | Sign out |
| `verifyEmail` | [controllers/auth.controller.js](../src/controllers/auth.controller.js#L20) | 20 | Confirms an email address |
| `resendVerification` | [controllers/auth.controller.js](../src/controllers/auth.controller.js#L25) | 25 | Sends the confirmation email again |
| `forgotPassword` | [controllers/auth.controller.js](../src/controllers/auth.controller.js#L30) | 30 | Asks for a reset link |
| `resetPassword` | [controllers/auth.controller.js](../src/controllers/auth.controller.js#L35) | 35 | Sets a new password with a link |
| `getConfig` | [controllers/bridge.controller.js](../src/controllers/bridge.controller.js#L3) | 3 | Sends the Bridge settings for the frontend |
| `getConnection` | [controllers/bridge.controller.js](../src/controllers/bridge.controller.js#L7) | 7 | Sends the current connection |
| `testConnection` | [controllers/bridge.controller.js](../src/controllers/bridge.controller.js#L11) | 11 | Tests a login without saving |
| `saveConnection` | [controllers/bridge.controller.js](../src/controllers/bridge.controller.js#L16) | 16 | Tests and saves a login |
| `getImpact` | [controllers/bridge.controller.js](../src/controllers/bridge.controller.js#L20) | 20 | Sends what a disconnect would affect |
| `disconnect` | [controllers/bridge.controller.js](../src/controllers/bridge.controller.js#L24) | 24 | Removes the connection |
| `list` | [controllers/call.controller.js](../src/controllers/call.controller.js#L3) | 3 | Sends a list of calls |
| `get` | [controllers/call.controller.js](../src/controllers/call.controller.js#L7) | 7 | Sends one call |
| `getLink` | [controllers/call.controller.js](../src/controllers/call.controller.js#L11) | 11 | Sends the full meeting link, never cached |
| `update` | [controllers/call.controller.js](../src/controllers/call.controller.js#L16) | 16 | Changes one call |
| `skip` | [controllers/call.controller.js](../src/controllers/call.controller.js#L20) | 20 | Skips one call |
| `leave` | [controllers/call.controller.js](../src/controllers/call.controller.js#L24) | 24 | Leaves a running call |
| `remove` | [controllers/call.controller.js](../src/controllers/call.controller.js#L28) | 28 | Deletes a past call |
| `get` | [controllers/dashboard.controller.js](../src/controllers/dashboard.controller.js#L3) | 3 | Sends the dashboard data |
| `check` | [controllers/health.controller.js](../src/controllers/health.controller.js#L5) | 5 | Says "the API is running" |
| `ready` | [controllers/health.controller.js](../src/controllers/health.controller.js#L10) | 10 | Says whether Redis and the worker are fine too |
| `list` | [controllers/notification.controller.js](../src/controllers/notification.controller.js#L3) | 3 | Sends the notifications |
| `markRead` | [controllers/notification.controller.js](../src/controllers/notification.controller.js#L7) | 7 | Marks one as read |
| `markAllRead` | [controllers/notification.controller.js](../src/controllers/notification.controller.js#L11) | 11 | Marks all as read |
| `list` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L4) | 4 | Sends a list of schedules |
| `preview` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L8) | 8 | Sends the planned dates without saving |
| `create` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L12) | 12 | Creates a schedule (201, or 200 for a repeat) |
| `get` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L17) | 17 | Sends one schedule |
| `getDuplicate` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L21) | 21 | Sends form values for a copy |
| `previewChange` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L25) | 25 | Shows what an edit would change |
| `update` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L29) | 29 | Edits this and future calls |
| `pause` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L33) | 33 | Pauses a schedule |
| `resume` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L37) | 37 | Resumes a schedule |
| `cancel` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L41) | 41 | Deletes (cancels) a schedule |
| `removeHistory` | [controllers/schedule.controller.js](../src/controllers/schedule.controller.js#L45) | 45 | Deletes its past calls |
| `get` | [controllers/simulation.controller.js](../src/controllers/simulation.controller.js#L3) | 3 | Sends the demo clock and settings |
| `updateSettings` | [controllers/simulation.controller.js](../src/controllers/simulation.controller.js#L7) | 7 | Changes the demo settings |
| `advanceClock` | [controllers/simulation.controller.js](../src/controllers/simulation.controller.js#L11) | 11 | Moves the demo clock |
| `reset` | [controllers/simulation.controller.js](../src/controllers/simulation.controller.js#L15) | 15 | Resets the demo data |
| `sendCallEvent` | [controllers/simulation.controller.js](../src/controllers/simulation.controller.js#L19) | 19 | Makes something happen in a demo call |
| `list` | [controllers/summary.controller.js](../src/controllers/summary.controller.js#L3) | 3 | Sends a list of summaries |
| `get` | [controllers/summary.controller.js](../src/controllers/summary.controller.js#L7) | 7 | Sends one summary |
| `retry` | [controllers/summary.controller.js](../src/controllers/summary.controller.js#L11) | 11 | Tries a failed summary again |
| `remove` | [controllers/summary.controller.js](../src/controllers/summary.controller.js#L15) | 15 | Deletes a summary |
| `toUserResponse` | [controllers/user.controller.js](../src/controllers/user.controller.js#L3) | 3 | Chooses which user fields leave the server |
| `getMe` | [controllers/user.controller.js](../src/controllers/user.controller.js#L13) | 13 | Sends the signed-in user |
| `updateMe` | [controllers/user.controller.js](../src/controllers/user.controller.js#L17) | 17 | Changes the profile |
| `changePassword` | [controllers/user.controller.js](../src/controllers/user.controller.js#L21) | 21 | Changes the password |
| `requireOwned` | [services/access.service.js](../src/services/access.service.js#L5) | 5 | Answers 404 if the record belongs to someone else |
| `queueEmail` | [services/auth-email.service.js](../src/services/auth-email.service.js#L27) | 27 | Adds an email job to the queue |
| `sendEmail` | [services/auth-email.service.js](../src/services/auth-email.service.js#L29) | 29 | Creates the private link and sends the email (worker) |
| `unauthenticated` | [services/auth.service.js](../src/services/auth.service.js#L13) | 13 | Builds the "Please sign in again" error |
| `startSession` | [services/auth.service.js](../src/services/auth.service.js#L18) | 18 | Creates a session row and a JWT |
| `register` | [services/auth.service.js](../src/services/auth.service.js#L28) | 28 | Creates an account |
| `login` | [services/auth.service.js](../src/services/auth.service.js#L36) | 36 | Checks the password and starts a session |
| `authenticate` | [services/auth.service.js](../src/services/auth.service.js#L50) | 50 | Turns a token into a user, on every request |
| `logout` | [services/auth.service.js](../src/services/auth.service.js#L66) | 66 | Ends a session |
| `verifyEmail` | [services/auth.service.js](../src/services/auth.service.js#L71) | 71 | Uses a confirmation link |
| `resendVerification` | [services/auth.service.js](../src/services/auth.service.js#L78) | 78 | Queues a new confirmation email |
| `forgotPassword` | [services/auth.service.js](../src/services/auth.service.js#L83) | 83 | Queues a reset email |
| `queueOrFail` | [services/auth.service.js](../src/services/auth.service.js#L88) | 88 | Queues an email, or answers 503 |
| `resetPassword` | [services/auth.service.js](../src/services/auth.service.js#L93) | 93 | Uses a reset link and ends all sessions |
| `getConfig` | [services/bridge-connection.service.js](../src/services/bridge-connection.service.js#L17) | 17 | Collects the Bridge settings for the frontend |
| `toConnectionView` | [services/bridge-connection.service.js](../src/services/bridge-connection.service.js#L30) | 30 | Turns a connection row into a safe answer |
| `getCurrent` | [services/bridge-connection.service.js](../src/services/bridge-connection.service.js#L41) | 41 | Loads the user's connection |
| `test` | [services/bridge-connection.service.js](../src/services/bridge-connection.service.js#L50) | 50 | Checks a login and explains problems |
| `save` | [services/bridge-connection.service.js](../src/services/bridge-connection.service.js#L60) | 60 | Checks, encrypts and saves a login |
| `getImpact` | [services/bridge-connection.service.js](../src/services/bridge-connection.service.js#L100) | 100 | Counts what a disconnect would affect |
| `disconnect` | [services/bridge-connection.service.js](../src/services/bridge-connection.service.js#L119) | 119 | Deletes the secret, ends the call, pauses schedules |
| `verifyCredentials` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L27) | 27 | Checks a token in a real browser |
| `checkSession` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L47) | 47 | The same check before a call |
| `closeBrowser` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L51) | 51 | Leaves the room and closes the browser |
| `endSession` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L61) | 61 | Forgets a session and closes its browser |
| `enter` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L68) | 68 | Runs all steps to get into the room |
| `logEntry` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L99) | 99 | Logs how the assistant is shown, without names |
| `join` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L108) | 108 | Opens a session for a call |
| `reconnect` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L142) | 142 | Same as `join`: goes back to the room |
| `leave` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L146) | 146 | Leaves the room in the background |
| `shutdown` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L151) | 151 | Leaves all rooms before the worker stops |
| `finish` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L165) | 165 | Closes the browser and remembers the event |
| `deliver` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L170) | 170 | Reports the event until it is saved |
| `judge` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L176) | 176 | Decides what the page state means |
| `checkRoomOnce` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L191) | 191 | Stops two checks of one room at the same time |
| `checkRoom` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L201) | 201 | Reads the page and reacts to changes |
| `saveSignsOfLife` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L229) | 229 | Saves "still connected" and drops ended calls |
| `watch` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L252) | 252 | The loop that runs every 2 seconds |
| `hasCaptions` | [services/bridge-live.service.js](../src/services/bridge-live.service.js#L272) | 272 | Always `false`: no captions in live mode yet |
| `loadControls` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L31) | 31 | Reads and checks the CSS selector file |
| `trusted` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L43) | 43 | Is this address really Bridge? |
| `currentClaims` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L52) | 52 | Reads the content of a token, without trusting it |
| `isAgentToken` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L68) | 68 | Does the token look like an agent token? |
| `open` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L73) | 73 | Opens a Bridge page safely |
| `readStatus` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L81) | 81 | Reads account, room, name and media from the page |
| `waitForStatus` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L123) | 123 | Reads again until something is true, or time is up |
| `verifyAgent` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L133) | 133 | Reads which account is signed in |
| `isWrongName` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L149) | 149 | Does the name fail to say "Agent"? |
| `findRoomProblem` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L153) | 153 | Checks room, account, name and muted media |
| `isStillLoading` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L170) | 170 | Is something missing, but nothing wrong yet? |
| `turnMediaOff` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L180) | 180 | Clicks "mute" and "camera off" if needed |
| `openRoom` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L188) | 188 | Opens the page before the meeting and checks it |
| `enterRoom` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L202) | 202 | Clicks Join and waits for the result |
| `enterByOpening` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L219) | 219 | Enters a Bridge that has no Join button |
| `leaveRoom` | [services/bridge-page.service.js](../src/services/bridge-page.service.js#L249) | 249 | Clicks Leave |
| `verifyCredentials` | [services/bridge-simulation.service.js](../src/services/bridge-simulation.service.js#L15) | 15 | Accepts only the demo logins |
| `sessionProblem` | [services/bridge-simulation.service.js](../src/services/bridge-simulation.service.js#L27) | 27 | Finds a pretend login problem |
| `checkSession` | [services/bridge-simulation.service.js](../src/services/bridge-simulation.service.js#L31) | 31 | Pretend check before a call |
| `join` | [services/bridge-simulation.service.js](../src/services/bridge-simulation.service.js#L36) | 36 | Pretend join, based on the demo settings |
| `reconnect` | [services/bridge-simulation.service.js](../src/services/bridge-simulation.service.js#L49) | 49 | Pretend return to the room |
| `leave` | [services/bridge-simulation.service.js](../src/services/bridge-simulation.service.js#L56) | 56 | Does nothing: there is no real room |
| `shutdown` | [services/bridge-simulation.service.js](../src/services/bridge-simulation.service.js#L57) | 57 | Does nothing |
| `hasCaptions` | [services/bridge-simulation.service.js](../src/services/bridge-simulation.service.js#L59) | 59 | Reads the demo setting for captions |
| `readCredentials` | [services/call-execution.service.js](../src/services/call-execution.service.js#L17) | 17 | Decrypts the saved Bridge login |
| `flagConnection` | [services/call-execution.service.js](../src/services/call-execution.service.js#L22) | 22 | Marks the connection as "needs attention" |
| `applyBridgeResult` | [services/call-execution.service.js](../src/services/call-execution.service.js#L27) | 27 | Turns Bridge's answer into a new status |
| `saveBridgeResult` | [services/call-execution.service.js](../src/services/call-execution.service.js#L55) | 55 | Saves the answer if the call is still joining |
| `findStartProblem` | [services/call-execution.service.js](../src/services/call-execution.service.js#L65) | 65 | Finds a reason not to start |
| `start` | [services/call-execution.service.js](../src/services/call-execution.service.js#L77) | 77 | Claims a call and joins it |
| `requestJoin` | [services/call-execution.service.js](../src/services/call-execution.service.js#L103) | 103 | Asks Bridge to enter, outside the lock |
| `retry` | [services/call-execution.service.js](../src/services/call-execution.service.js#L128) | 128 | One new attempt after a problem |
| `endActive` | [services/call-execution.service.js](../src/services/call-execution.service.js#L144) | 144 | Leaves and chooses the final result |
| `end` | [services/call-execution.service.js](../src/services/call-execution.service.js#L157) | 157 | Ends a call at its planned time |
| `remindAboutLink` | [services/call-execution.service.js](../src/services/call-execution.service.js#L163) | 163 | Sends "add a link" 24 hours before |
| `precheck` | [services/call-execution.service.js](../src/services/call-execution.service.js#L172) | 172 | Checks the login 10 minutes before |
| `runStep` | [services/call-execution.service.js](../src/services/call-execution.service.js#L197) | 197 | Picks the function for a step type |
| `resumeJoin` | [services/call-execution.service.js](../src/services/call-execution.service.js#L211) | 211 | Continues a join after a crash |
| `handleBridgeEvent` | [services/call-execution.service.js](../src/services/call-execution.service.js#L233) | 233 | Handles everything that happens during a call |
| `sleep` | [services/call-execution.service.js](../src/services/call-execution.service.js#L257) | 257 | Waits some milliseconds |
| `runQueuedStep` | [services/call-execution.service.js](../src/services/call-execution.service.js#L261) | 261 | Receives a job and waits if it is early |
| `when` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L10) | 10 | Formats the date and time for messages |
| `isBridgeProblem` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L14) | 14 | Is this a problem only the user can fix? |
| `notifyBridgeProblem` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L16) | 16 | Sends "Reconnect Bridge" |
| `notifyLinkNeeded` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L28) | 28 | Sends "Add a meeting link" |
| `notifyResult` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L39) | 39 | Sends completed, failed or skipped |
| `finishScheduleIfDone` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L63) | 63 | Marks a schedule as finished |
| `closeUnheld` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L74) | 74 | Closes a call that was never joined |
| `closeAttempt` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L92) | 92 | Closes a call and adds up the connected time |
| `closeByUser` | [services/call-outcome.service.js](../src/services/call-outcome.service.js#L135) | 135 | Closes a call because the user wanted it |
| `reasonLabel` | [services/call-view.service.js](../src/services/call-view.service.js#L42) | 42 | Turns a reason code into readable text |
| `isEditable` | [services/call-view.service.js](../src/services/call-view.service.js#L44) | 44 | Can this call still be changed? |
| `allowedActions` | [services/call-view.service.js](../src/services/call-view.service.js#L48) | 48 | Lists the buttons the user may see |
| `toCallView` | [services/call-view.service.js](../src/services/call-view.service.js#L59) | 59 | Turns a call row into a safe answer |
| `getOwned` | [services/call.service.js](../src/services/call.service.js#L17) | 17 | Loads a call and checks the owner |
| `list` | [services/call.service.js](../src/services/call.service.js#L20) | 20 | Lists calls with filters |
| `get` | [services/call.service.js](../src/services/call.service.js#L26) | 26 | Loads one call with its history |
| `getLink` | [services/call.service.js](../src/services/call.service.js#L32) | 32 | Decrypts the meeting link for its owner |
| `update` | [services/call.service.js](../src/services/call.service.js#L38) | 38 | Changes one date only |
| `skip` | [services/call.service.js](../src/services/call.service.js#L98) | 98 | Skips one date |
| `leave` | [services/call.service.js](../src/services/call.service.js#L112) | 112 | Ends a running call now |
| `remove` | [services/call.service.js](../src/services/call.service.js#L125) | 125 | Deletes one past call |
| `removeScheduleIfEmpty` | [services/call.service.js](../src/services/call.service.js#L141) | 141 | Deletes a closed schedule without calls |
| `runChange` | [services/change.service.js](../src/services/change.service.js#L10) | 10 | Runs changes in one locked transaction, then sends messages |
| `now` | [services/clock.service.js](../src/services/clock.service.js#L6) | 6 | The user's current time (demo or real) |
| `set` | [services/clock.service.js](../src/services/clock.service.js#L12) | 12 | Sets the demo clock |
| `get` | [services/dashboard.service.js](../src/services/dashboard.service.js#L15) | 15 | Collects everything for the dashboard |
| `checkDatabaseMode` | [services/deployment.service.js](../src/services/deployment.service.js#L6) | 6 | Stops the app if simulation and live would mix |
| `planDueSteps` | [services/maintenance.service.js](../src/services/maintenance.service.js#L17) | 17 | Finds due steps and queues them, every 15 seconds |
| `runMaintenance` | [services/maintenance.service.js](../src/services/maintenance.service.js#L38) | 38 | Adds dates and cleans up, every 10 minutes |
| `resumeStaleJoins` | [services/maintenance.service.js](../src/services/maintenance.service.js#L49) | 49 | Continues joins that got stuck |
| `recoverLostSessions` | [services/maintenance.service.js](../src/services/maintenance.service.js#L55) | 55 | Finds live calls without a worker |
| `resumeSimulationJobs` | [services/maintenance.service.js](../src/services/maintenance.service.js#L62) | 62 | Continues demo jobs after a restart |
| `findCode` | [services/meeting-link.service.js](../src/services/meeting-link.service.js#L8) | 8 | Finds the meeting code in a link |
| `invalid` | [services/meeting-link.service.js](../src/services/meeting-link.service.js#L10) | 10 | Builds the "wrong link" error |
| `protect` | [services/meeting-link.service.js](../src/services/meeting-link.service.js#L14) | 14 | Checks, encrypts and masks a link |
| `reveal` | [services/meeting-link.service.js](../src/services/meeting-link.service.js#L27) | 27 | Decrypts a link |
| `list` | [services/notification.service.js](../src/services/notification.service.js#L4) | 4 | Lists notifications |
| `markRead` | [services/notification.service.js](../src/services/notification.service.js#L6) | 6 | Marks one as read and returns the unread count |
| `markAllRead` | [services/notification.service.js](../src/services/notification.service.js#L12) | 12 | Marks all as read |
| `enqueue` | [services/queue.service.js](../src/services/queue.service.js#L5) | 5 | Adds a job, or returns `false` if Redis is down |
| `userRoom` | [services/realtime.service.js](../src/services/realtime.service.js#L3) | 3 | Builds the room name of a user |
| `sessionRoom` | [services/realtime.service.js](../src/services/realtime.service.js#L4) | 4 | Builds the room name of a session |
| `publish` | [services/realtime.service.js](../src/services/realtime.service.js#L7) | 7 | Sends an event to a user's browsers |
| `disconnectSession` | [services/realtime.service.js](../src/services/realtime.service.js#L9) | 9 | Closes the live connection of one session |
| `disconnectUser` | [services/realtime.service.js](../src/services/realtime.service.js#L11) | 11 | Closes all live connections of a user |
| `getOwned` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L16) | 16 | Loads a schedule and checks the owner |
| `isOverridden` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L19) | 19 | Does this call have its own settings? |
| `requireEditable` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L23) | 23 | Refuses finished and cancelled schedules |
| `applyInput` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L30) | 30 | Builds the schedule as it will look afterwards |
| `planChange` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L57) | 57 | Works out every change without saving |
| `toChangeItem` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L172) | 172 | Builds one line of the preview |
| `previewChange` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L185) | 185 | Shows the plan |
| `update` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L203) | 203 | Saves the plan |
| `pause` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L255) | 255 | Pauses a schedule |
| `resume` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L269) | 269 | Skips missed dates and starts again |
| `cancel` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L300) | 300 | Cancels a schedule and its upcoming calls |
| `removeHistory` | [services/schedule-change.service.js](../src/services/schedule-change.service.js#L317) | 317 | Deletes past calls |
| `later` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L13) | 13 | Returns the later of two dates |
| `rollingEnd` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L16) | 16 | How far ahead call rows are created (42 days) |
| `listFutureDates` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L22) | 22 | Future dates with exact times |
| `isPlayable` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L34) | 34 | Does this local time exist? |
| `describeUpcoming` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L37) | 37 | Chooses the first status of a call |
| `buildCall` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L49) | 49 | Builds one call row |
| `inheritedLink` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L66) | 66 | The link a date gets from its schedule |
| `firstOverlap` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L70) | 70 | Finds the first overlap of two lists |
| `canOverlap` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L83) | 83 | Quick check: can these times ever touch? |
| `findConflict` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L91) | 91 | Finds a meeting at the same time |
| `conflictError` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L111) | 111 | Builds the "This overlaps with…" error |
| `listConflictDates` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L120) | 120 | Dates up to 400 days ahead, for overlap checks |
| `notifyTimeReview` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L132) | 132 | Sends "Check a meeting time" |
| `extendSeries` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L144) | 144 | Adds the next call rows of a series |
| `extendSeriesOfUser` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L167) | 167 | The same for all series of one user |
| `extendAllSeries` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L172) | 172 | The same for all users |
| `extendById` | [services/schedule-planning.service.js](../src/services/schedule-planning.service.js#L177) | 177 | Extends one series in a locked transaction |
| `describeRule` | [services/schedule.service.js](../src/services/schedule.service.js#L18) | 18 | Builds "Every Monday to Friday, 10:00…" |
| `checkRule` | [services/schedule.service.js](../src/services/schedule.service.js#L25) | 25 | Checks times, weekdays and the last date |
| `checkMedia` | [services/schedule.service.js](../src/services/schedule.service.js#L36) | 36 | Refuses microphone and camera |
| `requireConnectedBridge` | [services/schedule.service.js](../src/services/schedule.service.js#L44) | 44 | Refuses if Bridge is not connected |
| `toRule` | [services/schedule.service.js](../src/services/schedule.service.js#L51) | 51 | Cleans the repeat rule |
| `planNewRule` | [services/schedule.service.js](../src/services/schedule.service.js#L62) | 62 | Checks a new rule and lists its dates |
| `toScheduleViews` | [services/schedule.service.js](../src/services/schedule.service.js#L87) | 87 | Turns schedule rows into answers |
| `toScheduleView` | [services/schedule.service.js](../src/services/schedule.service.js#L130) | 130 | The same for one schedule |
| `list` | [services/schedule.service.js](../src/services/schedule.service.js#L132) | 132 | Lists schedules |
| `get` | [services/schedule.service.js](../src/services/schedule.service.js#L137) | 137 | Loads one schedule |
| `getDuplicate` | [services/schedule.service.js](../src/services/schedule.service.js#L147) | 147 | Form values for a copy |
| `preview` | [services/schedule.service.js](../src/services/schedule.service.js#L167) | 167 | Shows the dates and overlaps, saves nothing |
| `create` | [services/schedule.service.js](../src/services/schedule.service.js#L192) | 192 | Creates a schedule and its calls |
| `afterCallsSaved` | [services/schedule.service.js](../src/services/schedule.service.js#L251) | 251 | Sends urgent alerts after saving |
| `locate` | [services/secret.service.js](../src/services/secret.service.js#L47) | 47 | Finds the store for a secret reference |
| `save` | [services/secret.service.js](../src/services/secret.service.js#L52) | 52 | Encrypts and stores a secret |
| `read` | [services/secret.service.js](../src/services/secret.service.js#L56) | 56 | Loads and decrypts a secret |
| `remove` | [services/secret.service.js](../src/services/secret.service.js#L61) | 61 | Deletes a secret |
| `moveClock` | [services/simulation-job.service.js](../src/services/simulation-job.service.js#L22) | 22 | Moves the demo clock step by step |
| `reset` | [services/simulation-job.service.js](../src/services/simulation-job.service.js#L41) | 41 | Deletes the demo data of one user |
| `run` | [services/simulation-job.service.js](../src/services/simulation-job.service.js#L65) | 65 | Runs a demo job (worker) |
| `queueJob` | [services/simulation-job.service.js](../src/services/simulation-job.service.js#L86) | 86 | Queues a demo job |
| `listInterrupted` | [services/simulation-job.service.js](../src/services/simulation-job.service.js#L89) | 89 | Finds demo jobs that were interrupted |
| `link` | [services/simulation-seed.service.js](../src/services/simulation-seed.service.js#L14) | 14 | Builds a sample meeting link |
| `seedDemo` | [services/simulation-seed.service.js](../src/services/simulation-seed.service.js#L18) | 18 | Fills an account with sample data |
| `toView` | [services/simulation.service.js](../src/services/simulation.service.js#L13) | 13 | Builds the answer with clock and settings |
| `get` | [services/simulation.service.js](../src/services/simulation.service.js#L30) | 30 | Loads the demo state |
| `updateSettings` | [services/simulation.service.js](../src/services/simulation.service.js#L32) | 32 | Saves demo settings |
| `startJob` | [services/simulation.service.js](../src/services/simulation.service.js#L35) | 35 | Starts a demo job if none is running |
| `advanceClock` | [services/simulation.service.js](../src/services/simulation.service.js#L46) | 46 | Checks the target time and starts the job |
| `reset` | [services/simulation.service.js](../src/services/simulation.service.js#L56) | 56 | Starts a reset job |
| `sendCallEvent` | [services/simulation.service.js](../src/services/simulation.service.js#L59) | 59 | Sends a pretend event to a call |
| `summarize` | [services/summary-simulation.service.js](../src/services/summary-simulation.service.js#L49) | 49 | Picks a sample summary text |
| `list` | [services/summary.service.js](../src/services/summary.service.js#L20) | 20 | Lists summaries |
| `getOwnedCall` | [services/summary.service.js](../src/services/summary.service.js#L22) | 22 | Loads a call and checks the owner |
| `get` | [services/summary.service.js](../src/services/summary.service.js#L25) | 25 | Loads one summary |
| `retry` | [services/summary.service.js](../src/services/summary.service.js#L57) | 57 | Sets a failed summary back to pending |
| `remove` | [services/summary.service.js](../src/services/summary.service.js#L68) | 68 | Deletes a summary |
| `notifyOwner` | [services/summary.service.js](../src/services/summary.service.js#L77) | 77 | Sends a summary notification |
| `nameAndDate` | [services/summary.service.js](../src/services/summary.service.js#L88) | 88 | Formats the meeting name and date |
| `isPartial` | [services/summary.service.js](../src/services/summary.service.js#L91) | 91 | Did the assistant miss part of the call? |
| `generate` | [services/summary.service.js](../src/services/summary.service.js#L98) | 98 | Creates a summary (worker) |
| `updateProfile` | [services/user.service.js](../src/services/user.service.js#L7) | 7 | Changes name, timezone or alerts |
| `changePassword` | [services/user.service.js](../src/services/user.service.js#L9) | 9 | Changes the password, ends other sessions |
| `reportAlive` | [services/worker-health.service.js](../src/services/worker-health.service.js#L4) | 4 | Saves "the worker is alive" |
| `getStatus` | [services/worker-health.service.js](../src/services/worker-health.service.js#L7) | 7 | OK if the worker was seen in the last 90 seconds |
| `record` | [repositories/audit.repository.js](../src/repositories/audit.repository.js#L3) | 3 | Saves one line of history |
| `recordMany` | [repositories/audit.repository.js](../src/repositories/audit.repository.js#L5) | 5 | Saves several lines (never used) |
| `listForCall` | [repositories/audit.repository.js](../src/repositories/audit.repository.js#L7) | 7 | Loads the history of one call |
| `deleteAllForUser` | [repositories/audit.repository.js](../src/repositories/audit.repository.js#L14) | 14 | Deletes the history of a user |
| `replace` | [repositories/auth-token.repository.js](../src/repositories/auth-token.repository.js#L4) | 4 | Saves a new link and deletes the old one |
| `consume` | [repositories/auth-token.repository.js](../src/repositories/auth-token.repository.js#L11) | 11 | Uses a link once |
| `deleteExpired` | [repositories/auth-token.repository.js](../src/repositories/auth-token.repository.js#L20) | 20 | Deletes old links |
| `findCurrent` | [repositories/bridge-connection.repository.js](../src/repositories/bridge-connection.repository.js#L14) | 14 | Loads the active connection |
| `create` | [repositories/bridge-connection.repository.js](../src/repositories/bridge-connection.repository.js#L17) | 17 | Adds a connection |
| `update` | [repositories/bridge-connection.repository.js](../src/repositories/bridge-connection.repository.js#L19) | 19 | Changes a connection |
| `deleteAllForUser` | [repositories/bridge-connection.repository.js](../src/repositories/bridge-connection.repository.js#L22) | 22 | Deletes all connections of a user |
| `findById` | [repositories/call.repository.js](../src/repositories/call.repository.js#L8) | 8 | Loads one call |
| `findWithSchedule` | [repositories/call.repository.js](../src/repositories/call.repository.js#L10) | 10 | Loads a call with its schedule |
| `findDetail` | [repositories/call.repository.js](../src/repositories/call.repository.js#L13) | 13 | Loads a call with its connection periods |
| `createMany` | [repositories/call.repository.js](../src/repositories/call.repository.js#L21) | 21 | Adds many calls, skips dates that exist |
| `update` | [repositories/call.repository.js](../src/repositories/call.repository.js#L23) | 23 | Changes one call |
| `updateIfStatus` | [repositories/call.repository.js](../src/repositories/call.repository.js#L26) | 26 | Changes a call only in a given status (never used) |
| `updateSettings` | [repositories/call.repository.js](../src/repositories/call.repository.js#L32) | 32 | Changes many calls with one query |
| `deleteByIds` | [repositories/call.repository.js](../src/repositories/call.repository.js#L58) | 58 | Deletes calls |
| `listFromDate` | [repositories/call.repository.js](../src/repositories/call.repository.js#L60) | 60 | Calls of a schedule from a date on |
| `listUpcomingForSchedule` | [repositories/call.repository.js](../src/repositories/call.repository.js#L63) | 63 | Future calls of a schedule |
| `countUnfinished` | [repositories/call.repository.js](../src/repositories/call.repository.js#L69) | 69 | Counts calls that are not over |
| `findActiveForUser` | [repositories/call.repository.js](../src/repositories/call.repository.js#L72) | 72 | Finds the running call of a user |
| `findActiveForSchedule` | [repositories/call.repository.js](../src/repositories/call.repository.js#L75) | 75 | Finds the running call of a schedule |
| `listBusy` | [repositories/call.repository.js](../src/repositories/call.repository.js#L79) | 79 | Calls that take up time in a period |
| `cancelUpcoming` | [repositories/call.repository.js](../src/repositories/call.repository.js#L105) | 105 | Cancels all future calls of a schedule |
| `skipMissed` | [repositories/call.repository.js](../src/repositories/call.repository.js#L112) | 112 | Skips calls missed during a pause |
| `closeSummariesOfUnheldCalls` | [repositories/call.repository.js](../src/repositories/call.repository.js#L119) | 119 | No summary for calls that did not happen |
| `summarizeUpcoming` | [repositories/call.repository.js](../src/repositories/call.repository.js#L126) | 126 | Next call and missing links for many schedules |
| `list` | [repositories/call.repository.js](../src/repositories/call.repository.js#L145) | 145 | Lists calls with filters and pages |
| `countForUser` | [repositories/call.repository.js](../src/repositories/call.repository.js#L173) | 173 | Counts calls of a user |
| `listBetween` | [repositories/call.repository.js](../src/repositories/call.repository.js#L175) | 175 | Calls between two moments |
| `openConnection` | [repositories/call.repository.js](../src/repositories/call.repository.js#L183) | 183 | Starts a connection period |
| `closeConnections` | [repositories/call.repository.js](../src/repositories/call.repository.js#L186) | 186 | Ends the open connection period |
| `listConnections` | [repositories/call.repository.js](../src/repositories/call.repository.js#L189) | 189 | Loads the connection periods |
| `deleteHistory` | [repositories/call.repository.js](../src/repositories/call.repository.js#L195) | 195 | Deletes finished calls |
| `countForSchedule` | [repositories/call.repository.js](../src/repositories/call.repository.js#L200) | 200 | Counts all calls of a schedule |
| `pendingSteps` | [repositories/call.repository.js](../src/repositories/call.repository.js#L209) | 209 | The SQL for every step a call may need |
| `findNextStep` | [repositories/call.repository.js](../src/repositories/call.repository.js#L228) | 228 | The next step of one user (demo clock) |
| `listDueSteps` | [repositories/call.repository.js](../src/repositories/call.repository.js#L238) | 238 | All steps due soon (worker) |
| `claimStaleJoins` | [repositories/call.repository.js](../src/repositories/call.repository.js#L251) | 251 | Takes over joins that got stuck |
| `touchSessions` | [repositories/call.repository.js](../src/repositories/call.repository.js#L261) | 261 | Saves "still connected" for live calls |
| `listLostSessions` | [repositories/call.repository.js](../src/repositories/call.repository.js#L270) | 270 | Live calls without a sign of life |
| `claimSummary` | [repositories/call.repository.js](../src/repositories/call.repository.js#L277) | 277 | Takes a summary job, only one can win |
| `setSummaryStatus` | [repositories/call.repository.js](../src/repositories/call.repository.js#L285) | 285 | Changes the summary status safely |
| `listPendingSummaries` | [repositories/call.repository.js](../src/repositories/call.repository.js#L293) | 293 | Summaries that are waiting |
| `resetStaleSummaries` | [repositories/call.repository.js](../src/repositories/call.repository.js#L299) | 299 | Restarts summaries that got stuck |
| `find` | [repositories/deployment.repository.js](../src/repositories/deployment.repository.js#L5) | 5 | Loads the mode of this database |
| `save` | [repositories/deployment.repository.js](../src/repositories/deployment.repository.js#L7) | 7 | Saves the mode of this database |
| `createOnce` | [repositories/notification.repository.js](../src/repositories/notification.repository.js#L16) | 16 | Saves a notification only once |
| `list` | [repositories/notification.repository.js](../src/repositories/notification.repository.js#L21) | 21 | Lists notifications with the unread count |
| `countUnread` | [repositories/notification.repository.js](../src/repositories/notification.repository.js#L37) | 37 | Counts unread notifications |
| `findById` | [repositories/notification.repository.js](../src/repositories/notification.repository.js#L39) | 39 | Loads one notification |
| `markRead` | [repositories/notification.repository.js](../src/repositories/notification.repository.js#L41) | 41 | Marks one as read |
| `markAllRead` | [repositories/notification.repository.js](../src/repositories/notification.repository.js#L44) | 44 | Marks all as read |
| `deleteAllForUser` | [repositories/notification.repository.js](../src/repositories/notification.repository.js#L47) | 47 | Deletes all notifications of a user |
| `findById` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L3) | 3 | Loads one schedule |
| `findByRequestId` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L5) | 5 | Finds a repeated request |
| `create` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L8) | 8 | Adds a schedule |
| `update` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L10) | 10 | Changes a schedule |
| `remove` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L12) | 12 | Deletes a schedule |
| `list` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L16) | 16 | Lists schedules with filters and pages |
| `countByStatus` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L34) | 34 | Counts schedules by status |
| `listOpenSeries` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L40) | 40 | Loads active repeating schedules |
| `listNeedingCalls` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L51) | 51 | Series that need new call rows soon |
| `pauseAllScheduled` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L61) | 61 | Pauses all schedules of a user |
| `deleteAllForUser` | [repositories/schedule.repository.js](../src/repositories/schedule.repository.js#L68) | 68 | Deletes all schedules of a user |
| `create` | [repositories/session.repository.js](../src/repositories/session.repository.js#L3) | 3 | Adds a session |
| `findActive` | [repositories/session.repository.js](../src/repositories/session.repository.js#L6) | 6 | Loads a session that is still valid |
| `revoke` | [repositories/session.repository.js](../src/repositories/session.repository.js#L12) | 12 | Ends a session |
| `deleteExpired` | [repositories/session.repository.js](../src/repositories/session.repository.js#L15) | 15 | Deletes old sessions |
| `find` | [repositories/simulation.repository.js](../src/repositories/simulation.repository.js#L3) | 3 | Loads the demo state |
| `update` | [repositories/simulation.repository.js](../src/repositories/simulation.repository.js#L5) | 5 | Changes the demo state |
| `claimJob` | [repositories/simulation.repository.js](../src/repositories/simulation.repository.js#L8) | 8 | Starts a demo job if none is running |
| `listRunningJobs` | [repositories/simulation.repository.js](../src/repositories/simulation.repository.js#L16) | 16 | Demo jobs that are running |
| `create` | [repositories/stored-secret.repository.js](../src/repositories/stored-secret.repository.js#L3) | 3 | Saves encrypted text |
| `findById` | [repositories/stored-secret.repository.js](../src/repositories/stored-secret.repository.js#L5) | 5 | Loads encrypted text |
| `remove` | [repositories/stored-secret.repository.js](../src/repositories/stored-secret.repository.js#L7) | 7 | Deletes it |
| `findByCallId` | [repositories/summary.repository.js](../src/repositories/summary.repository.js#L17) | 17 | Loads the summary of a call |
| `saveReady` | [repositories/summary.repository.js](../src/repositories/summary.repository.js#L21) | 21 | Saves the text and the status together |
| `removeForCall` | [repositories/summary.repository.js](../src/repositories/summary.repository.js#L32) | 32 | Deletes a summary and updates the call |
| `list` | [repositories/summary.repository.js](../src/repositories/summary.repository.js#L42) | 42 | Lists summaries with filters and pages |
| `withUserLock` | [repositories/transaction.repository.js](../src/repositories/transaction.repository.js#L6) | 6 | Runs work in a transaction and locks the user |
| `findById` | [repositories/user.repository.js](../src/repositories/user.repository.js#L15) | 15 | Loads a user without the password hash |
| `findByEmail` | [repositories/user.repository.js](../src/repositories/user.repository.js#L17) | 17 | The same by email |
| `findCredentialsByEmail` | [repositories/user.repository.js](../src/repositories/user.repository.js#L19) | 19 | Loads a user with the hash, for sign-in |
| `findCredentialsById` | [repositories/user.repository.js](../src/repositories/user.repository.js#L22) | 22 | Loads the hash, for a password change |
| `existsAny` | [repositories/user.repository.js](../src/repositories/user.repository.js#L25) | 25 | Is there any user in this database? |
| `create` | [repositories/user.repository.js](../src/repositories/user.repository.js#L28) | 28 | Adds a user, or returns `null` if the email exists |
| `update` | [repositories/user.repository.js](../src/repositories/user.repository.js#L40) | 40 | Changes a user |
| `changePassword` | [repositories/user.repository.js](../src/repositories/user.repository.js#L43) | 43 | Saves the new hash and ends sessions |
| `save` | [repositories/worker-heartbeat.repository.js](../src/repositories/worker-heartbeat.repository.js#L5) | 5 | Saves the time of the last sign of life |
| `find` | [repositories/worker-heartbeat.repository.js](../src/repositories/worker-heartbeat.repository.js#L8) | 8 | Loads it |
| `sendAuthEmail` | [workers/auth-email.worker.js](../src/workers/auth-email.worker.js#L3) | 3 | Job: send an email |
| `runCallStep` | [workers/call.worker.js](../src/workers/call.worker.js#L3) | 3 | Job: run one step of a call |
| `runTick` | [workers/maintenance.worker.js](../src/workers/maintenance.worker.js#L3) | 3 | Job: plan due steps and repair stuck calls |
| `runMaintenance` | [workers/maintenance.worker.js](../src/workers/maintenance.worker.js#L9) | 9 | Job: the 10-minute clean-up |
| `runSimulationJob` | [workers/simulation.worker.js](../src/workers/simulation.worker.js#L3) | 3 | Job: move the demo clock or reset |
| `generateSummary` | [workers/summary.worker.js](../src/workers/summary.worker.js#L3) | 3 | Job: create a summary |
| `listOf` | [validators/common.validator.js](../src/validators/common.validator.js#L22) | 22 | Allows a list such as `FAILED,SKIPPED` in a URL |
| `keepMediaOff` | [config/browser.js](../src/config/browser.js#L5) | 5 | Keeps microphone and camera off in Bridge's settings |
| `provideSilentMicrophone` | [config/browser.js](../src/config/browser.js#L22) | 22 | Gives Bridge a fake, silent microphone |
| `openBrowser` | [config/browser.js](../src/config/browser.js#L34) | 34 | Opens a safe, separate browser |
| `checkDatabase` | [config/database.js](../src/config/database.js#L14) | 14 | Stops the app if the database is not in UTC |
| `write` | [config/logger.js](../src/config/logger.js#L3) | 3 | Writes one log line as JSON |
| `queueConnected` | [config/queue.js](../src/config/queue.js#L11) | 11 | Is Redis connected? |
| `open` | [config/queue.js](../src/config/queue.js#L14) | 14 | Creates the queue object |
| `getQueue` | [config/queue.js](../src/config/queue.js#L32) | 32 | Returns the queue, or fails at once |
| `waitForQueue` | [config/queue.js](../src/config/queue.js#L42) | 42 | Waits for Redis (worker) |
| `create` | [config/redis.js](../src/config/redis.js#L7) | 7 | Opens a Redis connection |
| `producerConnection` | [config/redis.js](../src/config/redis.js#L24) | 24 | A connection that fails fast (API) |
| `createBlockingConnection` | [config/redis.js](../src/config/redis.js#L28) | 28 | A connection that waits (worker) |
| `closeRedis` | [config/redis.js](../src/config/redis.js#L30) | 30 | Closes all connections |
| `getSecretManager` | [config/secret-manager.js](../src/config/secret-manager.js#L6) | 6 | Loads Google's library only when needed |
| `AppError` | [utils/app-error.js](../src/utils/app-error.js#L1) | 1 | Error with a status, a message and a code |
| `encrypt` | [utils/encryption.js](../src/utils/encryption.js#L5) | 5 | Scrambles text with a key |
| `decrypt` | [utils/encryption.js](../src/utils/encryption.js#L12) | 12 | Turns it back |
| `withoutEndSlash` | [utils/link-pattern.js](../src/utils/link-pattern.js#L8) | 8 | Removes the last `/` |
| `parseLinkPattern` | [utils/link-pattern.js](../src/utils/link-pattern.js#L11) | 11 | Reads a pattern such as `…/m/{code}` |
| `findMeetingCode` | [utils/link-pattern.js](../src/utils/link-pattern.js#L29) | 29 | Finds the code in a link |
| `fillLinkPattern` | [utils/link-pattern.js](../src/utils/link-pattern.js#L44) | 44 | Puts a code into a pattern |
| `isTimezone` | [utils/local-time.js](../src/utils/local-time.js#L5) | 5 | Is this a real timezone name? |
| `localDateOf` | [utils/local-time.js](../src/utils/local-time.js#L14) | 14 | The local date of a moment |
| `addDays` | [utils/local-time.js](../src/utils/local-time.js#L16) | 16 | Adds days to a date |
| `weekdayOf` | [utils/local-time.js](../src/utils/local-time.js#L19) | 19 | Weekday from 1 (Monday) to 7 |
| `resolve` | [utils/local-time.js](../src/utils/local-time.js#L22) | 22 | Local time to exact moment, with clock changes |
| `resolveCallTimes` | [utils/local-time.js](../src/utils/local-time.js#L34) | 34 | The same for start and end |
| `formatDate` | [utils/local-time.js](../src/utils/local-time.js#L44) | 44 | "4 January 2027" |
| `formatTimeRange` | [utils/local-time.js](../src/utils/local-time.js#L47) | 47 | "10:00–10:30 AM IST" |
| `describeWeekdays` | [utils/local-time.js](../src/utils/local-time.js#L57) | 57 | "Monday to Friday" |
| `maskIdentifier` | [utils/mask.js](../src/utils/mask.js#L2) | 2 | `EMP1001` becomes `EM***01` |
| `maskLink` | [utils/mask.js](../src/utils/mask.js#L10) | 10 | Shows only the end of a meeting code |
| `hashPassword` | [utils/password.js](../src/utils/password.js#L8) | 8 | Password to hash |
| `verifyPassword` | [utils/password.js](../src/utils/password.js#L14) | 14 | Does this password match the hash? |
| `listRuleDates` | [utils/recurrence.js](../src/utils/recurrence.js#L4) | 4 | Lists the dates of a repeat rule |
| `createToken` | [utils/token.js](../src/utils/token.js#L3) | 3 | Makes a random secret text |
| `hashToken` | [utils/token.js](../src/utils/token.js#L4) | 4 | Hashes that text |
| `within` | [utils/within.js](../src/utils/within.js#L2) | 2 | Fails if something takes too long |

### Commands in the `scripts` folder

| File | Command | Purpose |
|---|---|---|
| [start-all.js](../scripts/start-all.js) | `npm run start:all` | Runs the API and the worker, and restarts them after a crash |
| [run-tests.js](../scripts/run-tests.js) | `npm test` | Runs all tests with a temporary database |
| [seed-demo.js](../scripts/seed-demo.js) | `npm run db:seed` | Creates a demo account (simulation only) |
| [check-bridge.js](../scripts/check-bridge.js) | `npm run bridge:check` | Opens Bridge so that you can look at it by hand |
| [check-live.js](../scripts/check-live.js) | `npm run bridge:preview`, `npm run bridge:check-live` | Tests a real room: only look, or really enter for 30 seconds |
| [init-deployment.js](../scripts/init-deployment.js) | `node scripts/init-deployment.js` | Creates the secret settings for a server |
| [worker-health.js](../scripts/worker-health.js) | used by Docker | Tells Docker whether the worker is alive |
