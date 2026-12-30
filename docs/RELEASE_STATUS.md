# Release status

## Confirmed

- The user confirmed on 28 December 2026 that Bridge displays the agent with its name. This is an operator observation, not a new automated real-room test.
- This repository contains the backend for authentication, Bridge connections, scheduling, recurring occurrences, call lifecycle/history, in-app notifications and simulated summaries.
- Live browser execution, muted media, reconnection and departure have automated coverage against a local Bridge stand-in. Real Bridge and cloud checks are separate.
- Docker images and Compose configuration, isolated test databases, deployment preflight and CI definitions are included. See [deployment](DEPLOYMENT.md).

## Verification on 28 December 2026

- All 77 existing regression tests passed; all four added deployment tests passed separately.
- ESLint, Compose configuration validation and the local live-configuration Chromium preflight passed.
- The Windows test cleanup hang was fixed using PostgreSQL's `pg_ctl`; the targeted test run exited successfully and removed its temporary cluster.
- Container build/start was not executed because the local Docker engine is unavailable. CI tests and publishes `shadow-be-01` to Docker Hub on successful pushes, with AMD64/ARM64 support. Migrations are built locally on the deployment host. Workflow YAML and Compose registry image selection were checked locally; the remote workflow has not run here. Configure `DOCKER_USERNAME` and `DOCKER_PASSWORD` in GitHub Actions secrets first.

## Requires integration details or external access

| Item | Required input / verification |
| --- | --- |
| Real summaries | Bridge transcript/caption interface, processing permission, approved AI provider and retention policy. Live summaries remain visibly unavailable. |
| Name alerts | Built with a keyword model on the server and tested with synthetic voices and a stand-in Bridge. Still open: a check in a real Bridge meeting with real voices, and permission of the organization to listen; mobile delivery provider and credentials for mobile alerts. In-app operational notifications already exist. |
| Cloud rollout | Target host/account, API and frontend domains, SMTP settings, and a scheduled-call test with the scheduling computer off. |
| Frontend | The separate React repository or deployed frontend; this checkout contains backend code only. Mobile UI acceptance cannot be verified here. |
| Google Secret Manager | Google project and runtime identity if selected. The encrypted database secret store is already available. |

Do not mark a source integration or real deployment complete from simulation results. The agent-name confirmation resolves that specific observation; it does not supply captions, hosting or notification services.
