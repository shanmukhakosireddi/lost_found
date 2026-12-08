# Deploying to Vercel

The app is three Vercel projects from this one repository. Deploy them in this order, because each needs the
previous one's URL. Enter every value in the Vercel dashboard (Project, Settings, Environment Variables).
Never commit secrets.

Before you start: in MongoDB Atlas, Network Access, allow `0.0.0.0/0`. Vercel has no fixed IP addresses, so the
database is protected by its password and TLS instead.

For each project: Vercel dashboard, Add New, Project, import this GitHub repository, then set the Root Directory.
Leave Build and Install settings on their defaults.

## 1. AI service (Root Directory: `ai-service`)

| Variable | Value |
|---|---|
| `INTERNAL_TOKEN` | A long random secret. The API project gets the same value. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | From Cloudflare (Workers AI embeddings). |
| `CLOUDINARY_CLOUD_NAME` | Same as the API project. |
| `OPENROUTER_API_KEY`, `VERIFY_MODEL` | OpenRouter key and the model id (a model that supports structured outputs). |
| `OPENROUTER_ZDR` | Optional, `true` or `false`. |

Check: open `https://<ai-project>.vercel.app/health`. It should answer `{"status":"ok","service":"ai-service"}`.

## 2. API (Root Directory: `server`)

| Variable | Value |
|---|---|
| `MONGODB_URI` | Atlas connection string. |
| `JWT_SECRET` | At least 32 random characters. |
| `INTERNAL_TOKEN` | Same value as the AI project. |
| `AI_SERVICE_URL` | The AI project's URL, for example `https://<ai-project>.vercel.app` (no trailing slash). |
| `CLIENT_ORIGIN` | The client project's URL (set after step 3, then redeploy this project). |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | From Cloudinary. |

Check: `https://<api-project>.vercel.app/health` should answer `{"status":"ok","service":"server"}`.

## 3. Client (Root Directory: `client`, Framework: Vite)

| Variable | Value |
|---|---|
| `VITE_API_URL` | The API project's URL (no trailing slash). |
| `VITE_REALTIME` | `off` (serverless functions cannot hold sockets open, so chat polls every 5 seconds). |

`VITE_` variables are baked in at build time, so redeploy the client after changing them. Then put the client's
URL into the API project's `CLIENT_ORIGIN` and redeploy the API.

## 4. Create the accounts (run on your own computer)

The system admin is created with a script that uses the production database:

1. Put the production `MONGODB_URI`, `SYSTEM_ADMIN_EMAIL` and `SYSTEM_ADMIN_PASSWORD` in `server/.env`.
2. In `server/`: `npm run seed:system-admin`.
3. Sign in at the client URL. The system admin creates venues and admins from the app (`/system`).

## Good to know

- If the API or AI project answers 401 with a Vercel login page, turn off Deployment Protection (Settings,
  Deployment Protection) for that project's production deployment.
- Photo uploads are limited to 4 MB (Vercel rejects request bodies over 4.5 MB). The app shrinks photos first.
- Rate limits count per function instance, so they are looser than on a single server.
- Free (Hobby) functions run for at most 300 seconds. The functions here are set to 120.
- Chat messages arrive within about 5 seconds instead of instantly.
- Not tested on Vercel itself until deployed: the AI service on the Python runtime and the full flow online.
