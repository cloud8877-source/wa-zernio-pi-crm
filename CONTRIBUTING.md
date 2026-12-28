# Contributing

Thanks for helping. Bug reports, clearer setup steps and small fixes are all welcome.

## Report a problem or suggest an idea

[Open an issue](https://github.com/cloud8877-source/wa-zernio-pi-crm/issues/new/choose). Issues are public, so remove API keys, passcodes, phone numbers and customer messages first. For security problems, follow [SECURITY.md](SECURITY.md) instead.

## Change the code

For anything bigger than a small fix, open an issue first so we can agree on the approach.

1. Fork the repo and follow [Try It on Your Computer](README.md#1-try-it-on-your-computer). You need no accounts or keys.
2. Create a branch and make one focused change.
3. Add a test for new behavior or a bug fix. Tests sit in `__tests__` folders beside the code.
4. Run the same checks as GitHub:

   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

5. Open a pull request and say what changes for the person using the app. Add a screenshot if a page looks different.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/routes` | Pages |
| `src/components` | Shared interface parts; `setup/` has the guided steps |
| `src/server/zernio` | Zernio client and incoming webhooks |
| `src/server/delivery` | Who gets a reply, and sending it once |
| `src/server/do` | The agent for each conversation |
| `src/server/kb` | Business Knowledge |
| `src/server/mcp` | MCP server for AI assistants |
| `src/db`, `drizzle` | Database tables and migrations |

If you change `src/db/schema.ts`, run `npm run db:generate` and commit the new migration. Do not edit a migration that has already been released.

## Rules that protect customers

Please keep these true in every change:

- A new install starts with replies **Off**.
- In **Test**, only listed phone numbers get a reply.
- **Live** needs the final review and its checks.
- When a person replies, the AI pauses in that chat.
- Test Replies never sends anything to WhatsApp.

By contributing, you agree that your work is released under the [MIT License](LICENSE). Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
