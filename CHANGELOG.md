# Changelog

Changes that matter to people using the app. Versions follow [Semantic Versioning](https://semver.org/). Before 1.0, a minor version may need setup changes; see [Upgrading](README.md#upgrading).

## Unreleased

- Assistant access now starts with Claude Desktop, which needs no terminal.
- The README has a prompt that lets an AI put the app on Cloudflare for you.
- WhatsApp Chats and an open chat show new messages within a few seconds, without a refresh. A chat opens at its newest message.
- A chat with more than 250 messages now shows the newest ones. It used to show the oldest.
- The AI offers tap buttons or a list whenever there is a clear next step. A long answer is sent in full first, with the buttons below it.

## 0.1.0 - 2026-12-28

First tagged release.

- WhatsApp inbox, customer records, sales pipeline and business knowledge on your own Cloudflare account.
- Guided six-step setup, with a demo that needs no account or key.
- AI replies start **Off**. **Test** answers only the phone numbers you list. **Live** needs a verified connection, a real test reply and your confirmation.
- The AI pauses in a chat when a person replies.
- Test Replies shows whether your AI model or a simulation wrote each answer.
- Advice on which Zernio access to allow.
- MCP server with **Setup only** and **Full access** tokens.
- Updated `drizzle-orm` to 0.45.4, which fixes [GHSA-gpj5-g38j-94v9](https://github.com/advisories/GHSA-gpj5-g38j-94v9). The app did not use the affected feature.
