import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../../cloudflare.config";

const secretsIn = (mode: string) =>
  Object.entries(config({ mode, isPreview: false }).worker.env)
    .filter(([, binding]) => binding.type === "secret")
    .map(([name]) => name)
    .sort();

describe("cloudflare.config secrets", () => {
  it("makes every .dev.vars.example key available in local development", () => {
    const exampleKeys = readFileSync(".dev.vars.example", "utf8")
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => line.split("=")[0]);
    expect(secretsIn("development")).toEqual(exampleKeys.sort());
  });

  it("requires only the admin passcode and public URL to deploy", () => {
    expect(secretsIn("production")).toEqual(["ADMIN_PASSCODE", "PUBLIC_APP_URL"]);
  });
});
