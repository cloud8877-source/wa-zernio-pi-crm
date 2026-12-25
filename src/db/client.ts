import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "./schema";

export const DEFAULT_AGENT_PROFILE_ID = "default";

export type AgentProfile = typeof schema.agentProfiles.$inferSelect;

export function getDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

/** Ensures a published default agent profile exists and returns it. */
export async function ensureDefaultAgentProfile(d1: D1Database): Promise<AgentProfile> {
  const db = getDb(d1);
  const existing = await db.query.agentProfiles.findFirst({
    where: eq(schema.agentProfiles.isPublished, true),
  });
  if (existing) return existing;

  const fallbackProfile: AgentProfile = {
    id: DEFAULT_AGENT_PROFILE_ID,
    name: "Default WhatsApp Concierge",
    systemPrompt:
      "You handle inbound WhatsApp inquiries politely and concisely. Qualify leads (name, company, need), answer factual questions via kb_search, and escalate billing disputes or human requests via crm_escalate_to_human.",
    primaryProvider: "opencode-go",
    primaryModel: "kimi-k3",
    fallbackProvider: "cloudflare",
    fallbackModel: "@cf/zai-org/glm-4.7-flash",
    debounceMs: 2500,
    ragNamespace: "default",
    isPublished: true,
    operatingMode: "live",
    testPhonesJson: "[]",
    handoverMessage: "Thanks for your message! A team member will reply to you here shortly.",
    quietHours: 12,
    updatedAt: Date.now(),
  };

  await db.insert(schema.agentProfiles).values(fallbackProfile).onConflictDoNothing();

  const byId = await db.query.agentProfiles.findFirst({
    where: eq(schema.agentProfiles.id, DEFAULT_AGENT_PROFILE_ID),
  });
  return byId ?? fallbackProfile;
}
