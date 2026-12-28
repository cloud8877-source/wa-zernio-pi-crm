# Security Policy

## Report a problem

Please report security problems privately: open the repo's **Security** tab and choose **[Report a vulnerability](https://github.com/cloud8877-source/wa-zernio-pi-crm/security/advisories/new)**. Do not open a public issue.

Tell us what an attacker could do, the steps to reproduce it, and the version or commit. Use test data, never real customer messages or working keys.

This project is maintained by a small team, so we cannot promise a response time. We will tell you in the private report when a fix is released.

## Supported versions

Fixes go into the latest release and the `main` branch. Older versions are not patched.

## If you run this app

You host your own copy, and it stores your keys and customer chats in your own Cloudflare account. Messages also pass through Meta, Zernio and the AI provider you choose.

- Use a long, unique `ADMIN_PASSCODE`. It signs you in and encrypts your saved keys.
- If a provider key or webhook secret leaks, replace it at the provider, then save the new one in the app.
- Give AI assistants **Setup only** access unless they need more, and remove tokens you no longer use.
- Keep your copy updated.
