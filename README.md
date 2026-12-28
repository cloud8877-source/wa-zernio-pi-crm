# WhatsApp AI Auto-Reply & CRM (`wa-zernio-pi-crm`)

[![CI](https://github.com/cloud8877-source/wa-zernio-pi-crm/actions/workflows/ci.yml/badge.svg)](https://github.com/cloud8877-source/wa-zernio-pi-crm/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/cloud8877-source/wa-zernio-pi-crm)](https://github.com/cloud8877-source/wa-zernio-pi-crm/releases)
[![MIT License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Your own WhatsApp AI auto-reply, running on your own Cloudflare account.**

Open-source WhatsApp Business inbox, CRM pipeline, knowledge base, and safe reply sandbox built on **Cloudflare Workers**, **Zernio**, and the **Pi SDK**.

1. [Try it on your computer](#1-try-it-on-your-computer): no accounts or keys needed.
2. [Deploy to Cloudflare](#2-deploy-to-cloudflare).
3. [Connect WhatsApp and go live](#3-connect-whatsapp-and-go-live): **Off**, then **Test**, then **Live**.

**Not technical?** [Let your AI set it up](#let-your-ai-set-it-up): copy one prompt and paste it.

A new install starts with AI replies **Off**. Only the final review in guided setup turns on **Live**.

![Guided setup in the app](docs/demo.png)

[Watch the short demo](docs/demo.mp4)

---

## Let Your AI Set It Up

**Easiest: [Claude Desktop](https://claude.com/download), with no terminal.** You need a paid Claude plan for this part.

1. Open Claude Desktop and choose the **Code** tab.
2. Choose **Local**, then **Open folder…**, and pick a new, empty folder.
3. Paste the prompt below and send it. Read each request before you approve it.

Claude Code, Codex and Cursor work too. A normal chat can't do this, because it can't run commands on your computer.

You need a [Cloudflare account](https://dash.cloudflare.com/sign-up). Read [What It Costs](#what-it-costs) first. The AI asks before it creates anything.

```text
Help me put this app on my own Cloudflare account:
https://github.com/cloud8877-source/wa-zernio-pi-crm

I may not be technical. Use plain words, do one step at a time, and tell me exactly what to click when you need me.

Rules:
- Follow the README in that repo. Use its commands and don't guess missing values.
- Before you create or deploy anything, tell me which Cloudflare account you will use, what you will create and what may cost money. Then wait for my yes.
- Never delete, overwrite or reuse anything already in my Cloudflare account. If a name is taken, stop and ask me.
- Never ask me to paste a password or API key into this chat, and never show one here.
- Never turn on Live replies.
- If a step fails, stop, show me the error with any secrets removed, and explain it.

Steps:
1. Check that I have Git and Node.js 22.19 or later. If not, help me install them from their official websites.
2. Clone the repo, read README.md, and run: npm ci --ignore-scripts
3. Run: npx cf auth login. I will sign in using my browser. Then run npx cf auth whoami to confirm the account. If I have more than one, ask me which to use.
4. After my yes, create the resources listed under "Deploy to Cloudflare". Put the new D1 and KV IDs in cloudflare.config.ts, then run: npm run db:migrate:remote
5. Ask me for my workers.dev subdomain. It is in the Cloudflare dashboard under Workers & Pages.
6. Create .env.deploy.json as the README shows. Generate a long random ADMIN_PASSCODE straight into the file without showing it here. Tell me where the file is, and wait until I have saved the passcode in my password manager.
7. Run the deploy command with --dry-run first. If it passes, run the real deploy.
8. Open the app's address and check that the sign-in page loads. Ask me to sign in and confirm it says "AI replies: Off".
9. When I confirm I can sign in, delete .env.deploy.json.
10. Give me the app's address and send me to its Setup page. I will add my business facts, AI key and WhatsApp number there myself.
```

When it finishes, replies are still **Off**. Continue with [Connect WhatsApp and go live](#3-connect-whatsapp-and-go-live). Prefer to do it by hand? Follow [Deploy to Cloudflare](#2-deploy-to-cloudflare).

---

## What It Costs

The software is free under the MIT License. The services it runs on are not all free, and each provider bills you directly:

| Service | Cost | Notes |
| --- | --- | --- |
| **Cloudflare** | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) | The Workers Paid plan has a $5 USD monthly minimum. Usage above the included amounts costs extra. The app uses Workers, D1, R2, KV, Vectorize, Queues, Durable Objects, Workflows, and Workers AI. |
| **Zernio** | [Zernio pricing](https://zernio.com/pricing) | Connects your WhatsApp Business number and delivers messages. |
| **AI provider** | Pay per use | Bring your own OpenCode Go, Anthropic, OpenAI, or Google Gemini key. Cloudflare Workers AI needs no extra key and is billed by Cloudflare. Test replies from a real model can cost money too. |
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

Open the URL that `npm run dev` prints and sign in with the `ADMIN_PASSCODE` from your `.dev.vars` file. The example file sets it to `change-me`, which is for your own computer only. Choose a different one before you deploy.

Click **Try a demo** to see a scripted sample chat. It uses no AI model. Without AI keys, the app uses D1 keyword search, and answers in Test Replies are labelled **Simulated**. WhatsApp cannot reach a copy on your computer, so deploy the app before you connect a real number. To try real providers, replace the placeholder values in `.dev.vars`. Never commit that file.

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

Both must be there from the first upload. If either one is missing, the app refuses every sign-in, on your computer too. There is no built-in passcode.

### Deploy

```bash
npm run deploy -- --secrets-file .env.deploy.json --dry-run
npm run deploy -- --secrets-file .env.deploy.json
```

The first command only checks the build. It does not verify that the required secrets are set, so check `.env.deploy.json` yourself. The second one publishes the app. Then delete `.env.deploy.json`. Later updates need only `npm run deploy`, which keeps the secrets already set.

---

## 3. Connect WhatsApp and Go Live

Sign in and open **`/setup`**. Guided setup has six steps, and you can stop and come back at any time.

1. **Try a demo.** See a scripted sample chat. This step is optional.
2. **Add your business facts.** Answer questions about your hours, services and prices, booking and policies. Check the text before you save it.
3. **Choose your AI.** Pick a provider, save its key, and get a test answer. The label under the answer says whether your selected model wrote it. A simulated answer means your model is not working yet.
4. **Connect WhatsApp.** In Zernio, create an API key with read and write permission and the **Accounts**, **Messages** and **Webhooks** areas on. Save the key, choose your number, and connect it. Replies stay **Off**, and new messages still arrive in Chats.
5. **Test on your phone.** Add your own number with `+` and the country code, such as `+60 12-345 6789`, and turn on **Test**. Only exact matches on the list get a reply. Ask a question from your facts, then ask for a person. A real reply from your selected model is what verifies your AI. If you later change the model, its key, or the connection, test again.
6. **Review and go live.** Check the number, the last test and anything still missing, then confirm. The app blocks Live until Zernio confirms the connection and your selected model has answered a real test message. The AI now answers every customer who messages that number.

Use **Pause** at the top of any page to turn off every AI reply. Changing the AI model never changes who gets replies.

### If something does not work

| Problem | What to check |
| --- | --- |
| A test answer says **Simulated** | No key is set up for the selected AI provider. Workers AI needs the deployed app. |
| A test answer says **AI model failed** | Check the key, your balance with the provider, and the selected model. |
| No WhatsApp message arrives | In step 4, check **Connection verified** and **Last message received**. |
| A message arrives but gets no reply | Check the status at the top of the page. In Test, the sender must be on your list. If a person replied in that chat, the AI is paused there. |
| Customers get two replies | Turn off greeting and away messages in the WhatsApp Business app. |

### Limits to know about

- The AI can make mistakes. Check its replies, and watch Chats for **Needs a Person**.
- WhatsApp allows normal replies for 24 hours after the customer's last message. After that, you need an approved template.

### Optional: Let an AI Assistant Help (MCP)

You can finish setup without one. An assistant can help you write your business facts, preview replies, and set up Test mode. **Claude Desktop** is the easiest choice and needs no terminal. Custom connectors work on every Claude plan, and the free plan allows one.

1. Put the app online first. Claude can't reach a copy on your computer.
2. In the app, open **`/settings?tab=security`**, choose what the assistant may do, and create a token. It is shown once.
3. Open [Claude's connectors page](https://claude.ai/customize/connectors) and click **Add**, then **Add custom connector**.
4. Paste your server address, `https://<your-app>/mcp`. If it asks for a name, enter `whatsapp-ai-reply`. Click **Continue**.
5. Under **Sign-in method**, choose **API key** and paste the token. Under **Send as**, choose **Authorization: Bearer**. Click **Add**.
6. In a new Claude Desktop chat, click **+**, open **Connectors** and turn it on. Then paste the message from the app's **Connect your assistant** section.

If you replace the token later, remove the connector in Claude and add it again. On a Team or Enterprise plan, an owner adds the connector.

**Claude Code, Codex, Cursor or another client:** the same page in the app has settings to copy. The client must support remote servers with a custom `Authorization: Bearer` header.

| Access | What it allows |
| --- | --- |
| **Setup only** (default) | See setup status, read business facts and add new ones, preview replies, list your numbers, and change settings while replies are Off or in Test. |
| **Full access** | Everything above, plus reading customer chats, changing CRM records, saving keys, connecting a number, and editing or deleting business facts. It can go Live only after the same checks as the app: a verified connection, a real test reply from the selected model, and `confirmLive: true`. |

Keep the token private. You can replace or remove it on the same page. Enter API keys and connect your number in the app yourself, and never paste a key into a chat.

<details>
<summary>All 14 MCP tools</summary>

Tools marked **Full** need Full access.

| Tool | Purpose |
| --- | --- |
| `get_setup_status` | Shows what is configured, webhook health, and the next steps in plain English. |
| `configure_credentials` | **Full.** Saves encrypted API keys (Zernio, OpenCode Go, Anthropic, OpenAI, Gemini) and your public URL. Returns masked previews only. |
| `list_whatsapp_numbers` | Lists the WhatsApp numbers available in your Zernio account. |
| `connect_whatsapp_number` | **Full.** Selects the default WhatsApp number and automatically connects its Zernio webhook (creates a signing secret if missing). |
| `update_concierge_settings` | Updates instructions, AI model, wait delay, handover message, quiet hours, test phone numbers, and `off` / `test` / `live` mode (`live` needs Full access, `confirmLive: true`, and every live check to pass). |
| `try_whatsapp_reply` | Previews how the AI answers a sample customer message in a safe sandbox with zero live sends. |
| `list_kb_documents` | Lists every Business Knowledge document and its indexing status. |
| `get_kb_document` | Reads one document's full text and every searchable passage chunk. |
| `upsert_kb_document` | Adds a new Business Knowledge document. With Full access, it can also update an existing one in place. |
| `delete_kb_document` | **Full.** Permanently deletes a document and all of its searchable passages. |
| `search_kb` | Runs the same AI/keyword search the concierge uses to find answers. |
| `list_conversations` | **Full.** Lists recent WhatsApp chats with customer names, phones, status, and 24-hour window alerts. |
| `get_conversation` | **Full.** Loads one chat, its contact record, and recent messages (with optional `resumeAi: true` to hand back to the AI). |
| `manage_crm_deal` | **Full.** Lists, creates, or updates CRM contacts and deals (`list`, `upsert_contact`, `create_deal`, `move_stage`). |

</details>

---

## Pages Inside the App

- **`/` (Home)** — Two ways to start (**Try a demo** or **Connect my number**), the current reply status, your next setup step, key metrics, and recent WhatsApp chats.
- **`/setup` (Setup)** — The six guided steps, costs, and the final review before going Live.
- **`/inbox` (WhatsApp Chats)** — Live customer chats, status filters (`All`, `Open`, `Needs a Person`, `Resolved`), AI pause/resume per chat, manual human replies, approved templates, and **Fork into Playground**.
- **`/crm/contacts`** — Searchable customer directory, lead scores, tags, and 24-hour reply window status.
- **`/crm/deals`** — 5-stage visual pipeline (`New`, `Qualified`, `Proposal`, `Won`, `Lost`) with currency totals and accessible move controls.
- **`/kb` (Business Knowledge)** — Guided questions, starter templates, full View / Edit / Delete library, and live **Test What Your AI Knows** search.
- **`/playground` (Test Replies)** — Safe WhatsApp phone preview that labels who wrote each answer, with interactive buttons/lists, reply speed inspector, and `[SANDBOX]` CRM change preview.
- **`/settings`** — Encrypted credentials hub, webhook checker, AI instructions, `Off` and `Test` modes, test phone list, handover message, and assistant access.

---

## Security Highlights

- HttpOnly HMAC-SHA256 admin session cookies (`src/server/auth.ts`).
- Workspace API keys saved in `/settings` or via MCP are encrypted at rest with AES-256-GCM (`src/server/settings-crypto.ts`) and never returned unmasked.
- Inbound Zernio webhooks (`POST /api/webhooks/zernio`) enforce a 1 MB size cap, verify `X-Zernio-Signature`, and deduplicate event IDs.
- `/mcp` requires an `Authorization: Bearer` header holding a token created in `/settings?tab=security`, and restricts browser origins. New tokens get **Setup only** access unless you choose **Full access**.
- Private media proxy (`GET /api/media/*`) requires an authenticated admin session and blocks path traversal.
- Test Replies (`/playground`) and `try_whatsapp_reply` run inside isolated sandbox Durable Objects so they never message real customers or edit live CRM records.
- The encryption key for saved settings comes from `ADMIN_PASSCODE`. Changing the passcode makes every saved key and the MCP token unreadable, and you must enter or generate them again.

---

## Upgrading

Read the [changelog](CHANGELOG.md) first, then run this in your project folder:

```bash
git pull
npm ci --ignore-scripts
npm run db:migrate:remote
npm run deploy
```

### Assistant tokens

Tokens created before access levels were added no longer work. Create a new one in **`/settings?tab=security`** and update your assistant's settings.

### Sign-in settings

`ADMIN_PASSCODE` and `PUBLIC_APP_URL` must both be set, and the old development passcode no longer works. For local use, copy `.dev.vars.example` to `.dev.vars`.

### Reply mode

Your saved reply mode does not change. If replies are paused, turning on Live again needs the final review and its checks.

### A copy that used Wrangler

Copy your D1 and KV IDs from your old `wrangler.jsonc` into `cloudflare.config.ts`, then sign in with `npx cf auth login`, because `cf` does not reuse a Wrangler login. `PUBLIC_APP_URL` must now be a secret, so if you had set it as a plain variable, pass both required values with `--secrets-file` on your next deploy. Use your current `ADMIN_PASSCODE`. Local test data in `.wrangler/` is not carried over.

---

## Help and Contributing

- **Something is not working, or you have an idea?** [Open an issue](https://github.com/cloud8877-source/wa-zernio-pi-crm/issues/new/choose). Leave out keys, phone numbers and customer messages.
- **Want to change the code?** Read [CONTRIBUTING.md](CONTRIBUTING.md).
- **Found a security problem?** Report it privately. See [SECURITY.md](SECURITY.md).

---

## License

Released under the [MIT License](LICENSE). Made by [Ozvyo Labs](https://ozvyo.com).

This is an independent project. It is not made or endorsed by WhatsApp, Meta, Zernio or Cloudflare.
