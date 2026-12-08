# Lost & Found Detective — Build Plan

## Context
Greenfield repo (only `CLAUDE.md` exists). `CLAUDE.md` fixes the stack: React + Vite + Tailwind PWA, Node/Express API, Python/FastAPI AI service, MongoDB Atlas, Cloudinary, Socket.IO, OpenRouter, Cloudflare Workers AI embeddings.

Hard constraints: public repo, exactly ONE branch, whole repo (including history) under 10 MB, cloud-deployable, no secrets committed.

Work is incremental: one feature at a time, explain and get approval before each major feature, and test everything.

## Repo layout (single repo, 3 folders)
- `client/` — React + Vite + Tailwind PWA
- `server/` — Express API (auth, RBAC, venues, reports, claims, chat)
- `ai-service/` — FastAPI (embeddings, scoring, verification)
- `.env.example` per service, plus `.gitignore` (node_modules, .env, venv, dist)

## Phases (each ends with tests + your approval)
0. **Scaffold:** 3 services, env examples, health endpoints, lint/test setup, repo-size check script.
1. **Auth + RBAC:** register/login (JWT), roles User/Admin, venue-scoped admin middleware, tests for every denial path.
2. **Venues + locations:** hierarchy venue > area > floor/zone > coords/landmark; admin CRUD; seed one demo venue.
3. **Lost/found reports:** Cloudinary image upload, validation, missing-field tolerance, my-reports view.
4. **AI matching:** filter by category/venue/status -> image + text embeddings -> normalized, calibrated signals -> deterministic weighted score (image and location highest) + timestamp factor -> ranked list. Never LLM-generated scores.
5. **Claims + ownership verification:** finder's private details stored server-side only; predefined + LLM-generated questions; max 3 adaptive rounds; outcomes verified / inconclusive / rejected.
6. **Admin dashboard:** inconclusive-claim review, suspicious reports, audit log.
7. **Real-time chat:** Socket.IO gated by claim state; handover + recovery confirmation.
8. **PWA polish + deployment:** editorial UI pass, deploy, end-to-end tests.

## Verification
Per phase: unit/integration tests (Jest/Supertest, pytest, Vitest), lint + `vite build`, auth/role tests on any access change, repo-size check (`git count-objects -vH`) before each commit.

## Decisions (confirmed)
- **Scope:** full plan, no rush, approval at each phase.
- **Image embeddings:** verify current docs first (EmbeddingGemma is likely text-only), then recommend before Phase 4.
- **Hosting:** Vercel (client) + Render (Node API, FastAPI). Mind free-tier cold starts.
- **Auth:** email + password JWT; admins seeded by script and assigned to one venue.

## Accounts / keys needed from you
- MongoDB Atlas connection string (free M0)
- Cloudinary cloud name, API key, API secret
- OpenRouter API key
- Cloudflare account ID + Workers AI API token
- Admin seed email/password (you choose); JWT secret (I generate)
- Public GitHub repo URL; Vercel and Render accounts (final phase)

All go in local `.env` files only, never committed.

## Still to ask later
Demo venue name/areas, item categories list, product name/branding, whether chat history is kept.
