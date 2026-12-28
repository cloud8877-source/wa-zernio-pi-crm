import type { ReactNode } from "react";
import { isLocalAddress } from "../lib/onboarding";
import { MCP_SERVER_NAME } from "../lib/mcp-access";
import { Notice, SECONDARY_BUTTON, TEXT_LINK } from "./setup/ui";

/**
 * Claude Desktop takes the address and token in its own connector form, with no settings file.
 * Steps follow https://claude.com/docs/connectors/custom/add-unlisted.
 */
export function ClaudeDesktopSteps({
  mcpUrl,
  token,
  onCopy,
  copyLabel,
}: {
  mcpUrl: string;
  token: string | null;
  onCopy: (id: string, value: string) => void;
  copyLabel: (id: string, label: string) => ReactNode;
}) {
  return (
    <div className="space-y-3">
      {isLocalAddress(mcpUrl) && (
        <Notice tone="warn" title="Put the app online first">
          <p>Claude Desktop connects over the internet, so it can&apos;t reach this copy.</p>
        </Notice>
      )}
      <p>No terminal needed. You add this app to Claude as a connector.</p>
      <ol className="list-decimal space-y-2.5 pl-5">
        <li>
          Open{" "}
          <a
            href="https://claude.ai/customize/connectors"
            target="_blank"
            rel="noreferrer"
            className={TEXT_LINK}
          >
            Claude&apos;s connectors page
          </a>{" "}
          and sign in with the account you use in Claude Desktop.
        </li>
        <li>
          Click <strong>Add</strong>, then <strong>Add custom connector</strong>.
        </li>
        <li>
          Paste this server address:{" "}
          <code className="font-mono text-xs break-all">{mcpUrl}</code>
          <span className="mt-1.5 block">
            <button
              type="button"
              onClick={() => onCopy("desktop-url", mcpUrl)}
              className={SECONDARY_BUTTON}
            >
              {copyLabel("desktop-url", "Copy address")}
            </button>
          </span>
        </li>
        <li>
          If it asks for a name, enter <strong>{MCP_SERVER_NAME}</strong>. Click{" "}
          <strong>Continue</strong>.
        </li>
        <li>
          Under <strong>Sign-in method</strong>, choose <strong>API key</strong> and paste your
          token.{" "}
          {token
            ? "It is ready to copy here."
            : "It was shown once. If you didn't keep it, click Replace token above."}
          {token && (
            <span className="mt-1.5 block">
              <button
                type="button"
                onClick={() => onCopy("desktop-token", token)}
                className={SECONDARY_BUTTON}
              >
                {copyLabel("desktop-token", "Copy token")}
              </button>
            </span>
          )}
        </li>
        <li>
          Under <strong>Send as</strong>, choose <strong>Authorization: Bearer</strong>, then click{" "}
          <strong>Add</strong>.
        </li>
        <li>
          In a new Claude Desktop chat, click <strong>+</strong>, open <strong>Connectors</strong>{" "}
          and turn it on.
        </li>
      </ol>
      <p>
        On a Team or Enterprise plan, an owner adds it in the organization settings. If you replace
        the token later, remove the connector in Claude and add it again.
      </p>
    </div>
  );
}
