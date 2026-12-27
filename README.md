# WhatsApp AI Auto-Reply & CRM (`wa-zernio-pi-crm`)

**Your own WhatsApp AI auto-reply, running on your own Cloudflare account.**

Open-source WhatsApp Business inbox, CRM pipeline, knowledge base, and safe reply sandbox built on **Cloudflare Workers**, **Zernio**, and the **Pi SDK**.

1. [Try it on your computer](#1-try-it-on-your-computer): no accounts or keys needed.
2. [Deploy to Cloudflare](#2-deploy-to-cloudflare).
3. [Connect WhatsApp and go live](#3-connect-whatsapp-and-go-live): **Off**, then **Test**, then **Live**.

> **A new install starts in Live mode.** Set it to **Off** and save before you connect any key or webhook. Step 3 covers this.

---

## What It Costs

The software is free under the MIT License. The services it runs on are not all free, and each provider bills you directly:

| Service | Cost | Notes |
| --- | --- | --- |
| **Cloudflare** | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) | The Workers Paid plan has a $5 USD monthly minimum. Usage above the included amounts costs extra. The app uses Workers, D1, R2, KV, Vectorize, Queues, Durable Objects, Workflows, and Workers AI. |
| **Zernio** | [Zernio pricing](https://zernio.com/pricing) | Connects your WhatsApp Business number and delivers messages. |
| **AI provider** | Pay per use | Bring your own OpenCode Go, Anthropic, OpenAI, or Google Gemini key. Cloudflare Workers AI is the built-in fallback and is billed by Cloudflare. |
| **Meta WhatsApp Business Platform** | [Official Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) | Meta's rates depend on message type and country, and they change. Check this page before you go live. |

---

## 1. Try It on Your Computer

You need [Node.js](https://nodejs.org/) 22.19 or later and Git.

```bash
git clone https://github.com/cloud8877-source/wa-zernio-pi-crm.git
cd wa-zernio-pi-crm
npm ci --ignore-scripts
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Open the URL that `npm run dev` prints and sign in with the `ADMIN_PASSCODE` from your `.dev.vars` file. The example file sets it to `change-me`.

Without AI keys, the app uses D1 keyword search and simulated Test Replies. To try real providers, replace the placeholder values in `.dev.vars`. Never commit that file.

<details>
<summary>More local commands</summary>

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Generates the `Env` types, then runs TypeScript. |
| `npm test` | Runs the unit tests. |
| `npm run build` | Builds to `.cloudflare/output/`. |
| `npm run preview` | Serves the last build. It reads only `ADMIN_PASSCODE` and `PUBLIC_APP_URL` from `.dev.vars`; use `npm run dev` to test provider keys. |
| `CF_REMOTE_BINDINGS=true npm run dev` | Uses the real Workers AI, which needs `npx cf auth login` and is billed. D1, R2, KV, and Queues stay local. |

If a command fails with `EMFILE: too many open files, watch` on Linux, put `CHOKIDAR_USEPOLLING=true` in front of it.

</details>

---

## 2. Deploy to Cloudflare

These steps use [`cf`](https://developers.cloudflare.com/cf/), Cloudflare's CLI, which `npm ci` already installed. Add `--dry-run` to a create or deploy command to check it without changing anything.

### Sign in and create the resources

```bash
npx cf auth login
npx cf d1 create --name wa-crm-db
npx cf kv namespaces create --title wa-crm-cache
npx cf r2 buckets create --name wa-crm-media
npx cf vectorize create --name wa-crm-kb --index-config-dimensions 1024 --index-config-metric cosine
npx cf queues create --queue-name wa-inbound
npx cf queues create --queue-name wa-inbound-dlq
npx cf queues create --queue-name kb-ingest
```

In `cloudflare.config.ts`, replace the two placeholder IDs:

- `DB.id`: the `uuid` printed by `cf d1 create`.
- `CACHE_KV.id`: the `id` printed by `cf kv namespaces create`.

If you also use the local demo, run this again. Local data is stored per database ID, so the new ID starts with an empty local database. Your earlier demo data stays under the previous ID.

```bash
npm run db:migrate:local
```

### Create the live database tables

```bash
npm run db:migrate:remote
```

### Set the two required secrets

Create a file named `.env.deploy.json` in the project folder. Git ignores it.

```json
{
  "ADMIN_PASSCODE": "a long, unique passcode",
  "PUBLIC_APP_URL": "https://wa-zernio-pi-crm.your-subdomain.workers.dev"
}
```

- **`ADMIN_PASSCODE`** signs you in and encrypts the settings you save. Store it in a password manager. If you change it later, saved keys and the MCP token become unreadable and you must enter them again.
- **`PUBLIC_APP_URL`** is the exact `https://` address of your app. Your `workers.dev` subdomain is shown in the Cloudflare dashboard under **Workers & Pages**.

Both must be there from the first upload. If both are missing, the app assumes it is running locally and accepts a publicly known development passcode.

### Deploy

```bash
npm run deploy -- --secrets-file .env.deploy.json --dry-run
npm run deploy -- --secrets-file .env.deploy.json
```

The first command only checks the build. It does not verify that the required secrets are set, so check `.env.deploy.json` yourself. The second one publishes the app. Then delete `.env.deploy.json`. Later updates need only `npm run deploy`, which keeps the secrets already set.

---

## 3. Connect WhatsApp and Go Live

Follow this order, including when an AI assistant helps you:

1. **Turn replies off.** Sign in, open **`/settings?tab=behavior`**, choose **Off**, and click **Save Auto-Reply Settings**. Do this before you add any key or webhook.
2. **Connect your accounts.** In **`/settings`**, save your Zernio API key, choose your WhatsApp number, connect the webhook, and add your AI provider key.
3. **Add your business facts.** In **`/kb`**, start from a template, replace the sample details with your own, and check the answers with **Test What Your AI Knows**.
4. **Try replies safely.** Chat with the AI in **`/playground`**. Nothing is sent to WhatsApp.
5. **Switch to Test.** In **`/settings?tab=behavior`**, choose **Test Mode** to show the test list. Add your own number in full international format, such as `+60123456789`, and save. Message your business number from that phone and check the replies.
6. **Switch to Live** only when you are happy with the test replies. The AI then answers real customers. Do not select **Live** before then, even without saving: **Save Model Routing** also saves whichever mode is selected.

### Optional: Let an AI Assistant Help (MCP)

An AI assistant can guide you through steps 2 to 5. Its MCP client must support remote servers with a custom `Authorization: Bearer` header. Claude Code, Codex, and Cursor can do this; some chat apps only accept other sign-in methods.

1. Finish step 1 above first, so replies are **Off**.
2. Open **`/setup`** and generate your MCP token. It is shown once. Use this token, not your admin passcode.
3. Copy the settings for your client from the same page. The server address is `https://<your-app>/mcp`.
4. Paste this prompt:

```text
Use my WhatsApp CRM MCP server. Call get_setup_status first and confirm that operatingMode is off before connecting anything. I will enter all API keys myself in /settings, so never ask me to paste one here. Then walk me through connecting my Zernio WhatsApp number and adding my business FAQ in plain English. Test replies with try_whatsapp_reply, then use test mode with my own phone number. Do not switch to live until I explicitly say yes.
```

Keep the token private: anyone who has it can read your chats and change your settings. You can replace it on `/setup`. Enter your Zernio and AI provider keys in **`/settings`** yourself. Never paste keys into a chat.

<details>
<summary>All 14 MCP tools</summary>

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

</details>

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

## Security Highlights

- HttpOnly HMAC-SHA256 admin session cookies (`src/server/auth.ts`).
- Workspace API keys saved in `/settings` or via MCP are encrypted at rest with AES-256-GCM (`src/server/settings-crypto.ts`) and never returned unmasked.
- Inbound Zernio webhooks (`POST /api/webhooks/zernio`) enforce a 1 MB size cap, verify `X-Zernio-Signature`, and deduplicate event IDs.
- `/mcp` requires an `Authorization: Bearer` header holding the token generated on `/setup` (the admin passcode also works, so guard it the same way) and restricts browser origins cleanly.
- Private media proxy (`GET /api/media/*`) requires an authenticated admin session and blocks path traversal.
- Test Replies (`/playground`) and `try_whatsapp_reply` run inside isolated sandbox Durable Objects so they never message real customers or edit live CRM records.
- The encryption key for saved settings comes from `ADMIN_PASSCODE`. Changing the passcode makes every saved key and the MCP token unreadable, and you must enter or generate them again.

---

## Upgrading a Copy That Used Wrangler

Copy your D1 and KV IDs from your old `wrangler.jsonc` into `cloudflare.config.ts`, then sign in with `npx cf auth login`, because `cf` does not reuse a Wrangler login. `PUBLIC_APP_URL` must now be a secret, so if you had set it as a plain variable, pass both required values with `--secrets-file` on your next deploy. Use your current `ADMIN_PASSCODE`. Local test data in `.wrangler/` is not carried over.

---

## License

Released under the [MIT License](./LICENSE).
