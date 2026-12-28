export type McpScope = "setup" | "full";

export const SCOPE_DETAILS: Record<
  McpScope,
  { title: string; can: readonly string[]; cannot: readonly string[] }
> = {
  setup: {
    title: "Setup only",
    can: [
      "See what is set up and what is missing",
      "Read your business facts and add new ones",
      "Preview replies in the sandbox",
      "Change settings while replies are Off or in Test",
      "List your WhatsApp numbers",
    ],
    cannot: [
      "Read customer chats or change CRM records",
      "Save keys or connect a WhatsApp number",
      "Edit or delete existing business facts",
      "Go Live or change settings while Live",
    ],
  },
  full: {
    title: "Full access",
    can: [
      "Everything in Setup only",
      "Read customer chats and contact details",
      "Change contacts and deals",
      "Save keys and connect a WhatsApp number",
      "Edit and delete business facts",
      "Go Live, but only after the same checks as in the app: a verified connection, a real test reply and a confirmation",
    ],
    cannot: [],
  },
};

/** The setup message refers to the tools by this name. */
export const MCP_SERVER_NAME = "whatsapp-ai-reply";

const TOKEN_PLACEHOLDER = "<YOUR_ACCESS_TOKEN>";

export interface McpClientGuide {
  id: "claude-code" | "codex" | "cursor";
  label: string;
  helper: string;
  getSnippet: (mcpUrl: string, token: string | null) => string;
}

/** Only clients that can send a custom `Authorization` header to a remote server. */
export const MCP_CLIENT_GUIDES: readonly McpClientGuide[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    helper: "Run this in your own terminal:",
    getSnippet: (mcpUrl, token) =>
      `claude mcp add --transport http whatsapp-ai-reply "${mcpUrl}" \\\n  --header "Authorization: Bearer ${token ?? TOKEN_PLACEHOLDER}"`,
  },
  {
    id: "codex",
    label: "Codex",
    helper: "Add this to ~/.codex/config.toml:",
    getSnippet: (mcpUrl, token) =>
      [
        "[mcp_servers.whatsapp_ai_reply]",
        `url = "${mcpUrl}"`,
        `http_headers = { Authorization = "Bearer ${token ?? TOKEN_PLACEHOLDER}" }`,
      ].join("\n"),
  },
  {
    id: "cursor",
    label: "Cursor or JSON",
    helper: "Add this to .cursor/mcp.json, or to another client that uses the same format:",
    getSnippet: (mcpUrl, token) =>
      JSON.stringify(
        {
          mcpServers: {
            "whatsapp-ai-reply": {
              url: mcpUrl,
              headers: { Authorization: `Bearer ${token ?? TOKEN_PLACEHOLDER}` },
            },
          },
        },
        null,
        2,
      ),
  },
];

export const ASSISTANT_PROMPT = `Help me set up my WhatsApp AI replies in plain English, using the whatsapp-ai-reply tools.
1. Call get_setup_status. Tell me what is done, what is missing, and whether replies are Off, Test or Live.
2. Ask me about my opening hours, services and prices, booking and policies. Show me the FAQ before you save it as a new document with upsert_kb_document. I will edit existing documents in the app.
3. Preview three customer questions with try_whatsapp_reply. Tell me if an answer was simulated instead of written by my AI model.
4. Never ask me for an API key, passcode or access token. I will enter keys and connect my number in the app myself.
5. Use Test mode only with my own full phone number, and leave going Live to me in the app.`;
