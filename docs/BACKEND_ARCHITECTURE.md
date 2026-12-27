# Project architecture

This is a Node.js Express backend (ES modules) with a strict layered structure. Follow it for every feature.
`<resource>` stands for any business entity in this project.

## Request flow

```
Request
  -> server.js      starts the app
  -> app.js         app setup
  -> middlewares    run on every request, or guard a route
  -> routes         URL, guards, validation
  -> controllers    read req, call the service, send res
  -> services       business rules
  -> repositories   database queries
  -> Database
```

Imports only go downward: routes -> controllers -> services -> repositories.
Never skip a layer or import upward. A service may call another service, but never in a circle.

## Folder structure

```
project-root/
  server.js            starts listening; nothing else
  worker.js            background worker entry file (only if needed)
  src/
    app.js             builds the Express app; exported for server.js and tests
    routes/            <resource>.routes.js
    controllers/       <resource>.controller.js
    services/          <resource>.service.js
    repositories/      <resource>.repository.js
    validators/        <resource>.validator.js    request body, params and query schemas
    middlewares/       auth.middleware.js, validate.middleware.js, error.middleware.js
    config/            env.js (settings) and one shared client per external system
    workers/           <resource>.worker.js       job handlers
    utils/             small helpers with no business logic
  prisma/ or migrations/   database schema and migrations (depends on the chosen tool)
  scripts/             one-off commands run by hand
  tests/
  docs/
  .env                 secrets, never committed
  .env.example         variable names only
```

- Create a folder only when something needs it.
- One resource has one file per layer. If a service grows too large, split it by responsibility: `<resource>-<responsibility>.service.js`.
- Use named exports. Import controllers and services as a namespace: `import * as <resource>Service from ...`.

## What each layer does

| Layer           | Does                                                                                                                            | Must not                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `server.js`     | Imports the app, listens on the port from config                                                                                | Register routes or contain logic            |
| `app.js`        | Adds global middleware (CORS, JSON body), mounts each router under its path, adds the 404 handler and the error middleware last | Contain endpoints or business logic         |
| `middlewares/`  | Auth guards, validation, error handling, request logging                                                                        | Contain feature logic                       |
| `routes/`       | Path, method, guards, validation middleware, then one controller function                                                       | Contain logic or try/catch                  |
| `controllers/`  | Read `req`, call services, send `res` (status, JSON, file or stream)                                                            | Query the database or decide business rules |
| `services/`     | Business rules, access checks, calls to external systems, errors                                                                | Touch `req` or `res`, or write queries      |
| `repositories/` | All reads and writes, transactions; returns data or null                                                                        | Decide business rules or send HTTP errors   |
| `validators/`   | Check input types, required fields and lengths                                                                                  | Query the database                          |
| `config/`       | Read the environment once, create shared clients                                                                                | Contain business logic                      |
| `workers/`      | Receive a job, call a service, record success or failure                                                                        | Hold the business logic itself              |
| `utils/`        | Pure helpers used in several places                                                                                             | Know about any resource                     |

## Where code goes

- URL, method, guard -> route
- "Is this field the right type or length?" -> validator
- "Is this allowed? Does it already exist? What happens next?" -> service
- A query -> repository
- "Who is calling?" -> auth middleware
- A connection or environment value -> config
- Slow work -> worker

## Rules

### Validation

- A `validate(schema)` middleware checks `req.body`, `req.params` or `req.query` against a validator schema and answers 400 on failure.
- Validators check the shape of the input. Services check business rules.
- Controllers send only the fields the client may see. Never send passwords or secrets.

### Errors

- Keep one application error class in `utils/`, holding a status, a message and an optional code.
- Services throw it. Controllers do not catch it.
- Express 5 passes errors from async handlers to the error middleware by itself, so there is no try/catch in routes or controllers.
- `error.middleware.js` is registered last in `app.js` and gives every error the same JSON shape: `{ "error": message, "code"?: code }`.
- Expected errors return their own message. Unexpected errors are logged in full and return a generic 500.
- Services translate database errors into clear ones: duplicate -> 409, missing -> 404.

### Authentication and access

- `requireAuth` verifies the token and loads the user on every request through a service, so a disabled account is blocked at once. It sets `req.user`.
- Role guards such as `requireAdmin` run after `requireAuth`.
- Use `router.use(...)` when every route in the file needs a guard, otherwise put the guard on the single route.
- Record access: one shared access service answers "may this user see this record?". Never repeat that logic elsewhere.
- Pass the full `req.user` object to access checks, not only its ID.
- Return 404, not 403, for a record the user may not see, so its existence stays hidden.
- List and search queries filter by the records the user may access.

### Database

- Only repositories touch the database.
- A write across several tables is one repository function in one transaction.
- Select only the fields that are needed.
- Change tables only through migrations. Never edit a migration that has already been applied.

### Configuration

- Only `config/env.js` reads `process.env`. It checks that required variables exist and stops the app at startup if one is missing.
- Never hardcode secrets, URLs, limits or model names inside feature code.
- Create each external client once in `config/` and reuse it.

### Async

- Use `async`/`await` everywhere. Never use sync file or crypto calls inside a request.
- Run independent awaits together with `Promise.all`.
- Send CPU-heavy or slow work to a worker. Long work inside a request blocks every other user.

### Background jobs

1. The service validates, saves the record as "processing" and queues a small job (IDs, not full data).
2. The API answers 202 immediately.
3. `worker.js`, running as its own process, calls a service to do the work.
4. The record becomes "completed" or "failed". It must never stay "processing" after an error.

### Streaming responses (Server-Sent Events)

- Finish all validation and access checks before writing the stream headers, because the status code cannot change afterwards.
- Send later failures as an error event inside the stream.
- Stop the work and clean up when the client closes the connection (`res.on("close")`).

## Adding a feature

1. Database model and migration, if tables change
2. Validator
3. Repository
4. Service
5. Controller
6. Routes
7. Mount the router in `app.js`
8. Tests, mainly for the service

Before writing code, read an existing resource and copy its style.

## First-time setup

Ask the user which database, ORM and auth method to use before installing them. Then:

1. Run `npm init -y`, and set `"type": "module"` in `package.json`.
2. Install the core packages: `express` (version 5), `cors`, `dotenv`, `zod`. Install `nodemon` as a dev dependency.
3. Add scripts: `dev` (nodemon server.js), `start` (node server.js) and, if there are jobs, `worker` (node worker.js).
4. Create `.gitignore` with `node_modules`, `.env` and generated files.
5. Create the folder structure above, then `src/config/env.js`, the error class, `error.middleware.js`, `validate.middleware.js`, `app.js` and `server.js`.
6. Add one example resource, `health`, through every layer it needs (route and controller only), mounted at `/api/health`.
7. Run `npm run dev`, call `/api/health`, and confirm it answers.
8. Install the chosen database and auth packages, then add `requireAuth`.
