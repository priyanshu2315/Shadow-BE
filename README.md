# Shadow

Backend for scheduling Bridge meetings that a cloud assistant attends, with one result and one optional summary per call.

**Simulation** is the default for the API and worker. **Live** uses a dedicated Bridge agent token in a temporary Chromium browser. The user has confirmed that Bridge displays the agent name. See [Live mode](#live-mode) and [release status](docs/RELEASE_STATUS.md) for the remaining integration checks.

- What it does: [docs/PRODUCT.md](docs/PRODUCT.md) (working name there: MeetPilot)
- How it works, in simple words: [docs/how-shadow-works.md](docs/how-shadow-works.md)
- How the code is organised: [docs/BACKEND_ARCHITECTURE.md](docs/BACKEND_ARCHITECTURE.md)
- For the frontend: [docs/FRONTEND_API.md](docs/FRONTEND_API.md)
- [Bridge browser setup and test procedure](docs/BRIDGE_CHANGES.md)
- [Cloud deployment and operations](docs/DEPLOYMENT.md)

## Setup

You need Node.js 22.12 or newer, a PostgreSQL URL and a Redis URL.

1. `npm install`, then `npx playwright install chromium` (on a Linux server: `npx playwright install --with-deps chromium`). The tests and the live mode need this browser.
2. Copy `.env.example` to `.env` and fill in the four required values.
3. `npm run db:generate`
4. `npm run db:deploy` creates the tables.
5. Start both programs, each in its own terminal:
   - `npm run dev` – the API on http://localhost:4000
   - `npm run worker:dev` – joins calls, sends emails, writes summaries
6. Open http://localhost:4000/api/health. It answers `{"data":{"status":"ok"}}`.

Or start both in one terminal with `npm run start:all`. It restarts a program that stops, but not after code changes.

Without the worker, schedules are saved but nothing happens at the start time.

Optional demo account: `npm run db:seed -- demo@example.com a-password`

## Commands

| Command | Purpose |
|---|---|
| `npm test` | All tests, on a temporary PostgreSQL. Your database and Redis are not used |
| `npm test -- tests/auth.test.js` | One test file |
| `npm run lint` | Code checks |
| `npm run deploy:check -- --browser` | Validate configuration and launch Chromium without joining a meeting |
| `npm run deploy:init` | Generate unique server secrets in `.env.server` without replacing existing values |
| `npm run bridge:check` | Opens the Bridge beta for a look by hand, see [Manual Bridge check](#manual-bridge-check) |
| `npm run bridge:preview` | Opens the real Bridge account and test room with an agent token. Does not click Join |
| `npm run bridge:check-live` | Requests entry to the real test room as an agent and leaves after 30 seconds of admission |
| `npm run db:migrate` | Create a migration after changing `prisma/schema.prisma` |
| `npm run start:all` | The API and the worker in one terminal |
| `npm start`, `npm run worker` | Production versions of the two programs |

## Simulated Bridge agent

With a signed-in Shadow account, send `{"agentToken":"bridge-agent-demo"}` to `POST /api/bridge/connection/test` and then `PUT /api/bridge/connection`. The simulator accepts only this synthetic token. The original password demo remains available. [Frontend API details](docs/FRONTEND_API.md#5-bridge)

To exercise manual reconnection, set `loginState` to `EXPIRED` in simulation and advance to the next meeting. Restore `VALID` and save the demo token again to reconnect. No real token, refresh request or guest admission is needed.

## Manual Bridge check

Run `npx playwright install chromium` once, then `npm run bridge:check`. This standalone check opens a temporary Chromium window on the Bridge beta homepage. It needs no running API, worker or database.

1. Select **Sign in** on the homepage. Enter your test account credentials and email OTP only in Bridge.
2. Open an approved test room link in the same tab. Stop before pressing **Join**. If you see a guest prompt, do not request admission.
3. Check whether the page shows the employee identity, how the assistant will be disclosed, and whether the microphone and camera are off. The terminal reports recognized controls only. A Join button alone cannot confirm identity, admission or media state.
4. Close the window to discard the temporary session. It also closes after ten minutes. The check does not export cookies or take screenshots.

The check expects sign-in on `https://bridge-beta.vayuz.com` in a single tab. If another sign-in site or a popup is required, confirm the approved login flow before continuing.

## Photo avatars (testing)

Open `/photo-studio/` on the API server to capture or upload 5–7 photos, save named galleries such as Office and Home, preview playback, and choose a gallery when creating a schedule. Live calls send the gallery as the agent's video with a persistent Agent label and an Agent card between loops. Run the new database migration and restart the API and worker first. [Setup, API and test details](docs/PHOTO_AVATAR.md).

## Name alerts

When somebody says the name of a user in a live call, Shadow leaves the call, tells the user in the app, as a desktop alert and by email, and joins again after the time set in the schedule. It also emails the result when a call is over. The emails need `EMAIL_DRIVER=smtp`, and their links use `FRONTEND_URL`. A link signs the user in for 24 hours without a password, so whoever has the email can open the account; changing the password ends all links. Use HTTPS. A small speech model on the server compares the meeting sound with the names from the user's settings. No audio is saved or leaves the server. The call page, the alert and the email say which name matched and how it was heard.

- Install the model once with `npm run models:install -- name-spotter` (17.6 MB download, 5 MB on disk). The Docker image already contains it.
- Try a name on your own recording (WAV, mono, 16 bit, 16,000 Hz): `npm run mentions:check -- recording.wav "Priyanshu"`.
- The model knows English. If it misses a name, add a second spelling as it sounds in English. The rules are in [name-sounds.js](src/utils/name-sounds.js).
- Make sure that your organization allows listening in its meetings before you use it.

## Call text

In every live call Shadow writes down what is said and shows it on the call page. The AI summaries are written from it. Two speech models on the server do the work: NVIDIA Parakeet writes English, and TinyASR by Telegram writes Hindi, also mixed with English words. A sentence goes to Parakeet only when it is clearly English, because TinyASR also writes English words. The sound itself is never saved and never leaves the server; the text is stored in PostgreSQL and is deleted together with its call.

- Install the models with `npm run models:install -- transcriber` (482 MB download, 660 MB on disk) and `npm run models:install -- hindi` (38 MB download, 50 MB on disk). The Docker image already contains them. Without the first one everything else works and no text is written; without the second one everything is written as English.
- Bridge sends the sound of every participant separately, so the text says who is speaking, with the name shown in Bridge. People who share one microphone appear as one person. If a call has text but no names, look at `speakersWithName` in the line "Stopped listening" of the worker log, and see `speakerSource` in [Bridge setup](docs/BRIDGE_CHANGES.md).
- The worker needs about 950 MB more memory from its first call on. Speech takes about 0.4 seconds of one core per second. Two calls share one queue, so their text can arrive later but is not lost, unless more than 5 minutes are waiting.
- Words can be written wrong, above all in noise, in very short sentences and when Hindi and English are mixed. While Shadow is out of the call after a mention, nothing is written.
- The people in the meeting must know that it is written down. Make sure that your organization allows it.

## AI summaries

After a live call with "Generate AI summary" on, the worker sends the text of the call to [Groq](https://console.groq.com) and saves the summary. It sends only the text with the names of the people who spoke, and the names from the name alerts: no sound, email address, link or meeting name.

- Create a key at <https://console.groq.com/keys> and set `GROQ_API_KEY` for the API **and** the worker. With `compose.yaml` that is one line in `.env.server`: `SHADOW_GROQ_API_KEY` ([steps](docs/DEPLOYMENT.md#ai-summaries)). Never commit it. Test it with `npm run summary:check`, which sends a short invented meeting. Without a key, or without the model of the call text, the switch is disabled and says what is missing.
- A call that ended without a summary can still get one: **Create summary** on its page uses the saved text.
- `GROQ_TOKENS_PER_MINUTE` (default 8000) is the limit of your plan, input and output together. A text that does not fit into one request is summarised in parts, about one request per minute. The topics and the points of each person are kept from every part, so a longer call gets a longer summary; the overview, decisions and tasks are combined at the end. An hour of talking takes about 6 to 10 minutes.
- When the limit of the day is reached, the summary fails and the user can try again later. All users share the limits of the key.
- Switch on Zero Data Retention in the Data Controls of Groq, and make sure that your organization allows sending the text of its meetings.

## Hosted database and Redis

- The app stops at startup if the database timezone is not UTC, because call times would be wrong.
- If the provider offers a pooled and a direct URL, use the pooled one for `DATABASE_URL` and the direct one for `DIRECT_DATABASE_URL`.
- "self-signed certificate" error: add `sslmode=require&uselibpqcompat=true` to the database URL.
- Redis must keep its keys: set the eviction policy to `noeviction`. Hosted plans count every command. An idle worker asks Redis about once every two minutes (`queueWaitMs` and `stalledJobsEveryMs` in [limits.js](src/config/limits.js)); its 15-second timer reads only PostgreSQL. When a free plan has used up its monthly commands, no calls are joined until the limit resets or `REDIS_URL` points to another server.

## How calls run

PostgreSQL decides what happens and when; Redis only delivers jobs. Every 15 seconds the worker looks up the steps that are due and queues each one for its exact time. Every step checks the saved call again, so edited, paused, cancelled or repeated jobs do nothing. After an outage the next check finds everything that is still open; calls more than five minutes late are skipped, never replayed.

Every user has a demo clock (`simulation_states.clockOffsetMs`). Meeting logic uses `clockService.now(userId)`; sessions and email links use real time.

## Live mode

At the start time the worker opens a separate browser with the saved agent token under `authToken` in the configured Bridge origin's local storage. It checks the room, visible agent identity and selected media before joining and throughout the meeting. Media stays off by default; selecting a photo gallery enables only the generated avatar video.

To switch it on:

1. Follow the [browser setup guide](docs/BRIDGE_CHANGES.md) to preview the account and configure `BRIDGE_UI_FILE` for the client's existing website.
2. Run `npm run bridge:check-live` with an approved test room while a second account watches the participant label.
3. Create a new, empty database and put it into `DATABASE_URL` and `DIRECT_DATABASE_URL`. Run `npm run db:deploy`. The app refuses to mix simulated and live data in one database.
4. Set `BRIDGE_MODE=live` and restart both programs. Users register and connect Bridge again.

Good to know:

- Live mode accepts only a dedicated agent JWT. Employee passwords, personal tokens and guest fallback are disabled.
- The API also needs Chromium to verify the agent before saving the token.
- Each call is a running browser. `BRIDGE_MAX_CALLS` limits them per worker; measure memory on your server before raising it.
- To stop all new calls, set `EXECUTION_ENABLED=false` and restart the worker. "Leave now" ends a running call within a few seconds.
- If the worker stops or crashes, the next one returns to the call after about a minute. The gap is not counted as connected.
- An interruption that Bridge repairs within ten seconds is not recorded as a gap.
- Error messages of the browser can contain meeting links, so only their names are logged.

## Choices where the documents leave room

- JavaScript, not TypeScript: the architecture document uses `.js` files, and PRODUCT.md gives it priority for tooling.
- Own accounts with JWT instead of Supabase Auth. Each token belongs to a saved session, so signing out works at once.
- A repeated local time (autumn clock change) uses its first occurrence. A local time that does not exist (spring) is skipped and the user is asked to choose another.
- A user removed by the host, or a lost connection, counts as `FAILED`, but the connected time and a partial summary are kept.
- While a schedule is paused, its passing dates are recorded as skipped.

## What is not built

- **Cloud execution verification.** The user has confirmed the real Bridge agent name; automated live-mode tests use a stand-in website (`tests/fake-bridge.js`). Scheduled execution on a cloud host still needs the test in PRODUCT.md section 11.
- **Mobile notifications.** They need a delivery channel.
- **Provisioned cloud host.** Docker, Compose, preflight checks and a [deployment runbook](docs/DEPLOYMENT.md) are included. A target host, domains and production SMTP settings still need to be supplied.
- **Google Secret Manager** (`SECRET_STORE=gcp`) is written but was never run against a real Google project.
