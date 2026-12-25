# WhatsApp AI Auto-Reply & CRM (`wa-zernio-pi-crm`)

**Your own WhatsApp AI auto-reply — set it up with your AI assistant in minutes.**

Open-source WhatsApp Business inbox, CRM pipeline, knowledge base, and safe reply sandbox built on **Cloudflare Workers**, **Zernio**, and the **Pi SDK**. Connect your favorite AI assistant (Claude, ChatGPT, Claude Code, or Codex) once and let it finish setup for you in plain English.

---

## 1-Line Copy-Paste Setup Prompt

Once your app is deployed and you have generated an MCP token on `/setup`, paste this into **Claude**, **ChatGPT**, **Claude Code**, or **Codex**:

```text
Connect to my WhatsApp CRM MCP server at https://crm.example.com/mcp with my Bearer token, call get_setup_status, and walk me through connecting my Zernio WhatsApp number, AI key, and business FAQ in plain English before turning live replies on.
```

*(Replace `https://crm.example.com/mcp` with your own app URL.)*

---

## No Coding Needed — Two Easy Ways to Set Up

### Option A: AI-Guided Setup via MCP (`/setup`)

1. Open **`/setup`** inside your workspace and click to generate your personal **MCP access token**.
2. Connect your AI assistant to `https://<your-app>/mcp` using `Authorization: Bearer <your-token>`.
3. Ask your AI assistant to call `get_setup_status`. It will check what is ready, guide you step by step, connect your WhatsApp number, add your FAQ, and test replies safely before going live.

All **14 `/mcp` tools** exposed by this server:

| Tool | Purpose |
| --- | --- |
| `get_setup_status` | Shows what is configured, webhook health, and the next steps in plain English. |
| `configure_credentials` | Saves encrypted API keys (Zernio, OpenCode Go, Anthropic, OpenAI, Gemini) and your public URL. Returns masked previews only. |
| `list_whatsapp_numbers` | Lists the WhatsApp numbers available in your Zernio account. |
| `connect_whatsapp_number` | Selects the default WhatsApp number and automatically connects its Zernio webhook (creates a signing secret if missing). |
| `update_concierge_settings` | Updates instructions, AI model, wait delay, handover message, quiet hours, test phone numbers, and `off` / `test` / `live` mode (`live` requires `confirmLive: true`). |
| `try_whatsapp_reply` | Previews how the AI answers a sample customer message in a safe sandbox with zero live sends. |
| `list_kb_documents` | Lists every Business Knowledge document and its indexing status. |
| `get_kb_document` | Reads one document's full text and every searchable passage chunk. |
| `upsert_kb_document` | Adds a new Business Knowledge document or updates an existing one in place. |
| `delete_kb_document` | Permanently deletes a document and all of its searchable passages. |
| `search_kb` | Runs the same AI/keyword search the concierge uses to find answers. |
| `list_conversations` | Lists recent WhatsApp chats with customer names, phones, status, and 24-hour window alerts. |
| `get_conversation` | Loads one chat, its contact record, and recent messages (with optional `resumeAi: true` to hand back to the AI). |
| `manage_crm_deal` | Lists, creates, or updates CRM contacts and deals (`list`, `upsert_contact`, `create_deal`, `move_stage`). |

### Option B: In-App Visual Setup (`/settings` & `/kb`)

Prefer clicking through a friendly dashboard yourself?

1. Open **`/settings`** to enter your Zernio API key, choose your WhatsApp number, verify your webhook, pick your AI provider/model, and choose **Off**, **Test** (replies only to your own test numbers), or **Live**.
2. Open **`/kb`** (**Business Knowledge**) and click one of the 4 one-click small-business starter templates (*Business Profile & Hours*, *Services & Prices*, *How to Book or Pay*, *Refunds & Handover Rules*). Replace the sample details (e.g. *Sunny Dental Clinic* or *Harbor Bakery*) with your own, save, and test questions right inside **Test What Your AI Knows**.
3. Open **`/playground`** (**Test Replies**) to chat with your AI inside a realistic WhatsApp phone preview before replying to real customers.

---

## Pages Inside the App

- **`/` (Home)** — Setup Readiness tracker (`X of 5 setup steps done`), key metrics, active AI mode (`Off` / `Test` / `Live`), and recent WhatsApp chats.
- **`/setup` (Quick Setup)** — AI-guided MCP onboarding and bearer token generator.
- **`/inbox` (WhatsApp Chats)** — Live customer chats, status filters (`All`, `Open`, `Needs a Person`, `Resolved`), AI pause/resume toggle, manual human replies, approved templates, and **Fork into Playground**.
- **`/crm/contacts`** — Searchable customer directory, lead scores, tags, and 24-hour reply window status.
- **`/crm/deals`** — 5-stage visual pipeline (`New`, `Qualified`, `Proposal`, `Won`, `Lost`) with currency totals and accessible move controls.
- **`/kb` (Business Knowledge)** — Starter templates, full View / Edit / Delete library, and live **Test What Your AI Knows** search.
- **`/playground` (Test Replies)** — Safe WhatsApp phone preview with interactive buttons/lists, reply speed inspector, and `[SANDBOX]` CRM change preview.
- **`/settings`** — Encrypted credentials hub, webhook checker, AI instructions, operating mode (`Off` / `Test` / `Live`), test phone list, and handover message.

---

## Vendor Cost Overview

This app runs on your own accounts — there is no middleman markup:

| Service | Typical Cost | Notes |
| --- | --- | --- |
| **Cloudflare Workers Paid Plan** | ~$5 / month base | Includes generous allowances for Workers, D1 database, R2 storage, KV, Vectorize search, Queues, Durable Objects, and Workflows. |
| **Zernio** | Per Zernio pricing | Connects your WhatsApp Business API number and handles inbound/outbound webhooks. |
| **AI Provider** | Pay-per-use | Bring your own key for OpenCode Go, Anthropic, OpenAI, or Google Gemini — or use Cloudflare Workers AI (`@cf/zai-org/glm-4.7-flash`) as a built-in fallback. |
| **Meta WhatsApp Business Platform** | First **1,000 service replies / month free** | Meta gives each WhatsApp Business Account 1,000 free customer-initiated service conversations/replies per month within the 24-hour window; outbound marketing/utility templates outside 24 hours are billed by Meta rates. |

---

## Deploy to Cloudflare

### 1. Clone and install dependencies locally

```bash
git clone https://github.com/cloud8877-source/wa-zernio-pi-crm.git
cd wa-zernio-pi-crm
npm install --ignore-scripts
```

### 2. Provision Cloudflare resources

Create your resources once, then replace the placeholder IDs in `wrangler.jsonc`:

```bash
npx wrangler d1 create wa-crm-db
npx wrangler r2 bucket create wa-crm-media
npx wrangler kv namespace create CACHE_KV
npx wrangler vectorize create wa-crm-kb --dimensions=1024 --metric=cosine
npx wrangler queues create wa-inbound
npx wrangler queues create wa-inbound-dlq
npx wrangler queues create kb-ingest
```

Apply database migrations:

```bash
npx wrangler d1 migrations apply wa-crm-db --remote
```

### 3. Configure production secrets & `PUBLIC_APP_URL`

Set your secrets with Wrangler (you can also update API keys later inside `/settings`, encrypted with AES-256-GCM):

```bash
npx wrangler secret put ADMIN_PASSCODE
npx wrangler secret put ZERNIO_API_KEY
npx wrangler secret put ZERNIO_WEBHOOK_SECRET
npx wrangler secret put OPENCODE_API_KEY
# Optional additional providers & dedicated MCP token:
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put MCP_TOKEN
```

> **Security requirement (`PUBLIC_APP_URL`)**: Set `PUBLIC_APP_URL` to your exact production `https://` origin (for example `https://crm.example.com`) in Cloudflare Workers vars or secrets. When `PUBLIC_APP_URL` is non-local, `ADMIN_PASSCODE` **fails closed** (missing/empty passcodes deny all logins) and session cookies are marked `Secure`.

### 4. Build and deploy

```bash
npm run deploy
```

---

## Local Development

Copy `.dev.vars.example` to `.dev.vars` (never commit `.dev.vars`). On `localhost` / `127.0.0.1`, if `ADMIN_PASSCODE` is unset, the local dev fallback passcode is `dev-passcode`. Without live provider keys, the app runs smoothly offline using local D1 keyword search and simulated Test Replies.

```bash
cp .dev.vars.example .dev.vars
npm install --ignore-scripts
npm run cf-typegen
npm run db:migrate:local
npm run typecheck
npm test
npm run build
npm run dev
```

To bind local `vite dev` to remote Cloudflare resources (Workers AI, Vectorize, R2, D1):

```bash
CF_REMOTE_BINDINGS=true npm run dev
```

---

## Security Highlights

- HttpOnly HMAC-SHA256 admin session cookies (`src/server/auth.ts`).
- Workspace API keys saved in `/settings` or via MCP are encrypted at rest with AES-256-GCM (`src/server/settings-crypto.ts`) and never returned unmasked.
- Inbound Zernio webhooks (`POST /api/webhooks/zernio`) enforce a 1 MB size cap, verify `X-Zernio-Signature`, and deduplicate event IDs.
- `/mcp` requires `Authorization: Bearer <MCP_TOKEN or ADMIN_PASSCODE>` and restricts browser origins cleanly.
- Private media proxy (`GET /api/media/*`) requires an authenticated admin session and blocks path traversal.
- Test Replies (`/playground`) and `try_whatsapp_reply` run inside isolated sandbox Durable Objects so they never message real customers or edit live CRM records.

---

## License

Released under the [MIT License](./LICENSE).
