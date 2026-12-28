import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClaudeDesktopSteps } from "../ClaudeDesktopSteps";

const render = (mcpUrl: string, token: string | null) =>
  renderToStaticMarkup(
    <ClaudeDesktopSteps
      mcpUrl={mcpUrl}
      token={token}
      onCopy={() => undefined}
      copyLabel={(_id, label) => label}
    />,
  );

describe("Claude Desktop steps", () => {
  it("gives the address and the sign-in choices the app accepts", () => {
    const html = render("https://app.example/mcp", "mcp_abc");
    for (const text of ["https://app.example/mcp", "API key", "Authorization: Bearer", "Copy token"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("Put the app online first");
  });

  it("says how to get a token once it is no longer shown", () => {
    const html = render("https://app.example/mcp", null);
    expect(html).toContain("click Replace token above");
    expect(html).not.toContain("Copy token");
  });

  it("warns that Claude Desktop cannot reach a copy on this computer", () => {
    expect(render("http://localhost:5173/mcp", null)).toContain("Put the app online first");
  });
});
