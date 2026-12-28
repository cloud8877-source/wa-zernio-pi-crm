import { Disclosure } from "./setup/ui";

/** What the Zernio API key must be allowed to do. Each area is a Zernio "resource group". */
export function ZernioKeyAccess() {
  return (
    <Disclosure summary="What access does the key need?">
      <p>In Zernio, open API keys and create a key with:</p>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <strong>Permission:</strong> Read and write. A read-only key can&apos;t connect or reply.
        </li>
        <li>
          <strong>Accounts:</strong> on, to list your WhatsApp numbers.
        </li>
        <li>
          <strong>Messages:</strong> on, to receive messages and send replies.
        </li>
        <li>
          <strong>Webhooks:</strong> on, to connect new messages to this app.
        </li>
      </ul>
      <p>
        Everything else can stay off. If you limit the key to certain profiles, include the profile
        that has your WhatsApp number.
      </p>
    </Disclosure>
  );
}

/** For people who set the webhook up in Zernio by hand. Matches what connecting here sends. */
export function ZernioWebhookAccess() {
  return (
    <Disclosure summary="Do I need to allow anything in Zernio?">
      <p>
        No. Connecting here sets up the webhook in Zernio for you. You don&apos;t need to copy the
        URL or secret.
      </p>
      <p>Only if you add the webhook in Zernio yourself, choose these two events:</p>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <code>message.received</code>: a customer writes to you.
        </li>
        <li>
          <code>message.sent</code>: you reply from your phone, so the AI steps back.
        </li>
      </ul>
      <p>Then use the same URL and signing secret as shown here, and select your number.</p>
    </Disclosure>
  );
}
