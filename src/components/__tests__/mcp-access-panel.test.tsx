import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ invalidate: async () => undefined }),
  Link: () => null,
}));
vi.mock("../../server/functions/app", () => ({
  generateMcpTokenFn: vi.fn(),
  revokeMcpTokenFn: vi.fn(),
}));

import { McpAccessPanel } from "../McpAccessPanel";

const renderPanel = (credentials: { mcpConfigured: boolean; mcpScope: "setup" | "full" | null }) =>
  renderToStaticMarkup(
    <McpAccessPanel
      hub={
        {
          mcpUrl: "https://app.example/mcp",
          credentials: {
            ...credentials,
            keys: { MCP_BEARER_TOKEN: { maskedPreview: "mcp_••••abab" } },
          },
        } as never
      }
    />,
  );

describe("assistant access", () => {
  it("asks to replace a token from before access levels, which no longer works", () => {
    const html = renderPanel({ mcpConfigured: true, mcpScope: null });
    expect(html).toContain("Replace your old token");
    expect(html).toContain("Your old token no longer works");
    expect(html).toContain("Replace token");
  });

  it("does not ask for a replacement when the token works or there is none", () => {
    expect(renderPanel({ mcpConfigured: true, mcpScope: "setup" })).not.toContain("old token");
    expect(renderPanel({ mcpConfigured: false, mcpScope: null })).not.toContain("old token");
  });
});
