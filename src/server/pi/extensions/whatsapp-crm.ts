import { AsyncLocalStorage } from "node:async_hooks";
import {
  defineExtension,
  defineTool,
  section,
  type Extension,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { arr, num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { eq } from "drizzle-orm";
import { getDb } from "../../../db/client";
import * as schema from "../../../db/schema";
import {
  compileWhatsAppPayloads,
  type AgentReplyDraft,
  type CompiledZernioBubble,
} from "../whatsapp-format";

export interface SandboxCrmDiff {
  tool: "crm_update_lead" | "crm_escalate_to_human";
  target: string;
  changes: Record<string, unknown>;
}

export interface ToolTraceEntry {
  tool: string;
  input: Record<string, unknown>;
  outputSummary: string;
  durationMs: number;
}

export interface TurnExecutionScope {
  systemPrompt: string;
  mode: "live" | "sandbox";
  conversationId: string;
  contactId: string;
  zernioAccountId: string;
  lastInboundAt: number | null;
  ragNamespace: string;
  activeModelLabel: string;
  sentPayloads: CompiledZernioBubble[];
  sandboxDiffs: SandboxCrmDiff[];
  toolTraces: ToolTraceEntry[];
  /** Live turns only: the durable turn every send belongs to. */
  turnId?: string;
  /** Live turns only: whether the profile's own primary model is answering. */
  isPrimaryModel?: boolean;
}

export const turnScopeStorage = new AsyncLocalStorage<TurnExecutionScope>();

export interface KbSearchMatch {
  id: string;
  title: string;
  content: string;
  score: number;
  source: "vectorize" | "d1_fallback";
}

function tokenize(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 2),
    ),
  );
}

/**
 * Local/offline D1 token-overlap fallback over `kb_chunks` so KB search works
 * even when Vectorize or Workers AI embeddings are unavailable.
 */
export async function searchKbFallbackD1(
  d1: D1Database,
  namespace: string,
  query: string,
  topK = 4,
): Promise<KbSearchMatch[]> {
  const db = getDb(d1);
  const rows = await db
    .select()
    .from(schema.kbChunks)
    .where(eq(schema.kbChunks.namespace, namespace))
    .limit(200);

  if (rows.length === 0) return [];

  const tokens = tokenize(query);
  const queryLower = query.trim().toLowerCase();

  const scored = rows.map((row) => {
    const titleLower = row.title.toLowerCase();
    const contentLower = row.content.toLowerCase();
    let score = 0;

    if (queryLower.length >= 3 && contentLower.includes(queryLower)) {
      score += 5;
    }
    for (const token of tokens) {
      if (titleLower.includes(token)) score += 3;
      if (contentLower.includes(token)) score += 1;
    }
    return { row, score };
  });

  scored.sort((a, b) => b.score - a.score || b.row.createdAt - a.row.createdAt);

  const matched = tokens.length > 0 ? scored.filter((item) => item.score > 0) : scored;
  return matched.slice(0, topK).map(({ row, score }) => ({
    id: row.id,
    title: row.title,
    content: row.content,
    score,
    source: "d1_fallback",
  }));
}

/** What became of one live reply. Only `rejected` may be followed by another reply. */
export type LiveDelivery =
  | { status: "sent"; messageIds: string[] }
  | { status: "rejected" | "unconfirmed" | "stopped"; detail: string };

export interface LiveTurnPort {
  /**
   * The live turn in progress. Pi may run a tool from a wake-up of its own, where the async context
   * is missing or belongs to an earlier turn.
   */
  currentScope(): TurnExecutionScope | undefined;
  deliver(scope: TurnExecutionScope, bubbles: CompiledZernioBubble[]): Promise<LiveDelivery>;
  /** Remembers the handoff durably, before the inbox is updated. */
  noteEscalation(scope: TurnExecutionScope, reason: string): void;
}

/** Added after the business's own instructions, for every model and every prompt. */
export const REPLY_GUIDELINES = [
  "Guidelines: use compose_whatsapp_reply to deliver your final answer in WhatsApp-native formatting (short paragraphs, never Markdown tables). Call kb_search for factual/pricing/policy questions, crm_update_lead when lead details are shared, and crm_escalate_to_human when a human agent or billing/refund resolution is requested.",
  "Give the customer something to tap. Whenever you can name likely next steps or answers, such as a plan to hear more about, a type of service, booking a call or talking to a person, send the whole reply in one compose_whatsapp_reply call with mode='buttons', the answer in body, and 1 to 3 buttons. For 4 to 10 choices use mode='list'. This applies to greetings and to long answers too. Write each button as the customer's own short reply, at most 20 characters, in the customer's language, and offer only what the business really provides. Use mode='text' only when nothing useful can be tapped, for example when you need a name, an address or a date.",
].join("\n\n");

export function buildWhatsAppCrmExtension(env: Env, live: LiveTurnPort): Extension {
  const currentScope = (): TurnExecutionScope | undefined => {
    const stored = turnScopeStorage.getStore();
    return stored?.mode === "sandbox" ? stored : live.currentScope();
  };

  const kbSearchTool = defineTool({
    name: "kb_search",
    description:
      "Search the business knowledge base for product details, pricing, policies, and FAQs.",
    parameters: obj({
      query: str({ description: "Natural language question or keywords to search" }),
      topK: opt(num({ description: "Maximum number of chunks to return (1-8)", minimum: 1, maximum: 8 })),
    }),
    async execute(args) {
      const startedAt = Date.now();
      const scope = currentScope();
      const namespace = scope?.ragNamespace || "default";
      const topK = Math.min(Math.max(Math.round(args.topK ?? 4), 1), 8);

      let matches: KbSearchMatch[] = [];

      try {
        if (env.AI && env.KB_INDEX) {
          const embedRes = (await env.AI.run("@cf/baai/bge-m3" as keyof AiModels, {
            text: [args.query],
          })) as { data?: number[][] };
          const vector = embedRes?.data?.[0];

          if (Array.isArray(vector) && vector.length > 0) {
            const vecRes = await env.KB_INDEX.query(vector, {
              topK,
              returnMetadata: "all",
              namespace,
            });
            matches = (vecRes.matches ?? []).map((m) => {
              const meta = (m.metadata ?? {}) as Record<string, unknown>;
              return {
                id: m.id,
                title: typeof meta.title === "string" ? meta.title : "Knowledge Base",
                content: typeof meta.content === "string" ? meta.content : "",
                score: m.score,
                source: "vectorize" as const,
              };
            });
          }
        }
      } catch {
        // Fall through cleanly to D1 token-overlap search.
      }

      if (matches.length === 0) {
        matches = await searchKbFallbackD1(env.DB, namespace, args.query, topK);
      }

      scope?.toolTraces.push({
        tool: "kb_search",
        input: { query: args.query, topK, namespace },
        outputSummary:
          matches.length > 0
            ? `Found ${matches.length} chunk(s) via ${matches[0].source}: ${matches.map((m) => m.title).join(", ")}`
            : `No matching chunks in namespace "${namespace}"`,
        durationMs: Date.now() - startedAt,
      });

      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({ namespace, count: matches.length, matches }),
          },
        ],
      };
    },
  });

  const crmUpdateLeadTool = defineTool({
    name: "crm_update_lead",
    description:
      "Update the WhatsApp contact's CRM profile and optionally create or update their active deal.",
    parameters: obj({
      displayName: opt(str({ description: "Contact full name" })),
      company: opt(str({ description: "Contact company or organization" })),
      email: opt(str({ description: "Contact email address" })),
      tags: opt(arr(str(), { description: "CRM tags for this contact" })),
      leadScore: opt(num({ description: "Lead qualification score (0-100)", minimum: 0, maximum: 100 })),
      notes: opt(str({ description: "Short qualification notes" })),
      dealTitle: opt(str({ description: "Deal title to create or update" })),
      dealStage: opt(
        oneOf(["new", "qualified", "proposal", "won", "lost"] as const, {
          description: "CRM deal stage",
        }),
      ),
      dealValueMinor: opt(num({ description: "Deal value in minor currency units (e.g. cents)", minimum: 0 })),
      dealCurrency: opt(str({ description: "3-letter currency code (e.g. MYR, USD)" })),
    }),
    async execute(args) {
      const startedAt = Date.now();
      const scope = currentScope();
      if (!scope) {
        return {
          isError: true,
          output: [{ type: "text", text: "Missing active TurnExecutionScope" }],
        };
      }

      const changes: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(args)) {
        if (v !== undefined) changes[k] = v;
      }

      if (scope.mode === "sandbox") {
        scope.sandboxDiffs.push({
          tool: "crm_update_lead",
          target: `contact:${scope.contactId}`,
          changes,
        });
        scope.toolTraces.push({
          tool: "crm_update_lead",
          input: changes,
          outputSummary: `Sandbox diff recorded (${Object.keys(changes).join(", ") || "no fields"})`,
          durationMs: Date.now() - startedAt,
        });
        return {
          output: [
            {
              type: "text",
              text: JSON.stringify({ ok: true, mode: "sandbox", diffRecorded: true, changes }),
            },
          ],
        };
      }

      const db = getDb(env.DB);
      const now = Date.now();
      const contactPatch: Partial<typeof schema.contacts.$inferInsert> = { updatedAt: now };

      if (args.displayName !== undefined) contactPatch.displayName = args.displayName;
      if (args.company !== undefined) contactPatch.company = args.company;
      if (args.email !== undefined) contactPatch.email = args.email;
      if (args.tags !== undefined) contactPatch.tagsJson = JSON.stringify(args.tags);
      if (args.leadScore !== undefined) contactPatch.leadScore = Math.round(args.leadScore);
      if (args.notes !== undefined) contactPatch.notes = args.notes;

      await db
        .update(schema.contacts)
        .set(contactPatch)
        .where(eq(schema.contacts.id, scope.contactId));

      const hasDealPatch =
        args.dealTitle !== undefined ||
        args.dealStage !== undefined ||
        args.dealValueMinor !== undefined ||
        args.dealCurrency !== undefined;

      let dealId: string | undefined;
      if (hasDealPatch) {
        const existingDeal = await db.query.deals.findFirst({
          where: eq(schema.deals.conversationId, scope.conversationId),
        });

        if (existingDeal) {
          dealId = existingDeal.id;
          await db
            .update(schema.deals)
            .set({
              ...(args.dealTitle !== undefined ? { title: args.dealTitle } : {}),
              ...(args.dealStage !== undefined ? { stage: args.dealStage } : {}),
              ...(args.dealValueMinor !== undefined
                ? { valueMinor: Math.round(args.dealValueMinor) }
                : {}),
              ...(args.dealCurrency !== undefined ? { currency: args.dealCurrency } : {}),
              ...(args.notes !== undefined ? { notes: args.notes } : {}),
              updatedAt: now,
            })
            .where(eq(schema.deals.id, existingDeal.id));
        } else {
          dealId = `deal_${crypto.randomUUID()}`;
          await db.insert(schema.deals).values({
            id: dealId,
            contactId: scope.contactId,
            conversationId: scope.conversationId,
            title: args.dealTitle || "WhatsApp Inquiry",
            stage: args.dealStage || "qualified",
            valueMinor: args.dealValueMinor !== undefined ? Math.round(args.dealValueMinor) : 0,
            currency: args.dealCurrency || "MYR",
            notes: args.notes ?? null,
            updatedAt: now,
          });
        }
      }

      scope.toolTraces.push({
        tool: "crm_update_lead",
        input: changes,
        outputSummary: `Updated contact ${scope.contactId}${dealId ? ` and deal ${dealId}` : ""}`,
        durationMs: Date.now() - startedAt,
      });

      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({ ok: true, mode: "live", contactId: scope.contactId, dealId }),
          },
        ],
      };
    },
  });

  const crmEscalateTool = defineTool({
    name: "crm_escalate_to_human",
    description:
      "Pause automated AI replies and hand this WhatsApp conversation over to a human agent.",
    parameters: obj({
      reason: str({ description: "Clear reason for escalating to a human agent" }),
    }),
    async execute(args) {
      const startedAt = Date.now();
      const scope = currentScope();
      if (!scope) {
        return {
          isError: true,
          output: [{ type: "text", text: "Missing active TurnExecutionScope" }],
        };
      }

      const changes = {
        aiPaused: true,
        status: "pending_human",
        pausedReason: args.reason,
      };

      if (scope.mode === "sandbox") {
        scope.sandboxDiffs.push({
          tool: "crm_escalate_to_human",
          target: `conversation:${scope.conversationId}`,
          changes,
        });
        scope.toolTraces.push({
          tool: "crm_escalate_to_human",
          input: { reason: args.reason },
          outputSummary: `Sandbox escalation diff recorded: ${args.reason}`,
          durationMs: Date.now() - startedAt,
        });
        return {
          output: [
            {
              type: "text",
              text: JSON.stringify({ ok: true, mode: "sandbox", escalated: true, reason: args.reason }),
            },
          ],
        };
      }

      live.noteEscalation(scope, args.reason);
      const db = getDb(env.DB);
      await db
        .update(schema.conversations)
        .set({
          aiPaused: true,
          status: "pending_human",
          pausedReason: args.reason,
          updatedAt: Date.now(),
        })
        .where(eq(schema.conversations.id, scope.conversationId));

      scope.toolTraces.push({
        tool: "crm_escalate_to_human",
        input: { reason: args.reason },
        outputSummary: `Paused AI and marked conversation ${scope.conversationId} pending_human`,
        durationMs: Date.now() - startedAt,
      });

      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              mode: "live",
              escalated: true,
              conversationId: scope.conversationId,
            }),
          },
        ],
      };
    },
  });

  const composeReplyTool = defineTool({
    name: "compose_whatsapp_reply",
    description:
      "Compile and send a WhatsApp-formatted reply. Prefer mode='buttons' (1-3 choices) or mode='list' (4-10 choices) whenever the customer has a likely next step; also text, media, cta_url, or template.",
    parameters: obj({
      mode: oneOf(["text", "media", "buttons", "list", "cta_url", "template"] as const, {
        description: "WhatsApp message layout mode",
      }),
      text: opt(str({ description: "Message text (for mode='text')" })),
      mediaType: opt(
        oneOf(["image", "video", "audio", "document", "sticker"] as const, {
          description: "Media attachment type (for mode='media')",
        }),
      ),
      url: opt(str({ description: "Public URL (for mode='media' or mode='cta_url')" })),
      caption: opt(str({ description: "Optional caption (for mode='media')" })),
      filename: opt(str({ description: "Document filename (for mode='media' document)" })),
      body: opt(str({ description: "Main body text (for buttons, list, cta_url)" })),
      header: opt(str({ description: "Optional short header text" })),
      footer: opt(str({ description: "Optional short footer text" })),
      buttons: opt(
        arr(
          obj({
            id: str(),
            title: str(),
          }),
          { description: "Reply buttons (for mode='buttons'; >3 auto-promotes to list)" },
        ),
      ),
      buttonText: opt(str({ description: "List picker CTA button label (for mode='list')" })),
      sections: opt(
        arr(
          obj({
            title: opt(str()),
            rows: arr(
              obj({
                id: str(),
                title: str(),
                description: opt(str()),
              }),
            ),
          }),
          { description: "Interactive list sections (for mode='list')" },
        ),
      ),
      displayText: opt(str({ description: "CTA URL button label (for mode='cta_url')" })),
      templateName: opt(str({ description: "Approved WhatsApp template name (for mode='template')" })),
      language: opt(str({ description: "Template language code, e.g. en_US" })),
      bodyParams: opt(arr(str(), { description: "Template body parameter values" })),
    }),
    async execute(args) {
      const startedAt = Date.now();
      const scope = currentScope();
      if (!scope) {
        return {
          isError: true,
          output: [{ type: "text", text: "Missing active TurnExecutionScope" }],
        };
      }

      let draft: AgentReplyDraft;
      switch (args.mode) {
        case "media":
          draft = {
            mode: "media",
            type: args.mediaType ?? "image",
            url: args.url ?? "",
            caption: args.caption,
            filename: args.filename,
          };
          break;
        case "buttons":
          draft = {
            mode: "buttons",
            body: args.body ?? args.text ?? "",
            header: args.header,
            footer: args.footer,
            buttons: args.buttons ?? [],
          };
          break;
        case "list":
          draft = {
            mode: "list",
            body: args.body ?? args.text ?? "",
            buttonText: args.buttonText ?? "Choose an option",
            header: args.header,
            footer: args.footer,
            sections: args.sections ?? [],
          };
          break;
        case "cta_url":
          draft = {
            mode: "cta_url",
            body: args.body ?? args.text ?? "",
            displayText: args.displayText ?? "Open link",
            url: args.url ?? "",
            header: args.header,
            footer: args.footer,
          };
          break;
        case "template":
          draft = {
            mode: "template",
            name: args.templateName ?? "general_followup",
            language: args.language,
            bodyParams: args.bodyParams,
          };
          break;
        case "text":
        default:
          draft = {
            mode: "text",
            text: args.text ?? args.body ?? "",
          };
          break;
      }

      const compiled = compileWhatsAppPayloads(
        scope.zernioAccountId,
        draft,
        scope.lastInboundAt,
      );

      let messageIds: string[] = [];
      if (scope.mode === "live") {
        const delivery = await live.deliver(scope, compiled.payloads);
        if (delivery.status !== "sent") {
          scope.toolTraces.push({
            tool: "compose_whatsapp_reply",
            input: { mode: args.mode },
            outputSummary: `Reply ${delivery.status}: ${delivery.detail}`,
            durationMs: Date.now() - startedAt,
          });
          const mayTryAgain = delivery.status === "rejected";
          return {
            isError: true,
            output: [
              {
                type: "text",
                text: mayTryAgain
                  ? `The reply was not sent. ${delivery.detail}. Correct the message and send it once more, or escalate to a human.`
                  : "Do not send this or any other reply. A person will follow up.",
              },
            ],
            ...(mayTryAgain ? {} : { control: { terminate: true } }),
          };
        }
        messageIds = delivery.messageIds;
      }
      scope.sentPayloads.push(...compiled.payloads);

      scope.toolTraces.push({
        tool: "compose_whatsapp_reply",
        input: { mode: args.mode },
        outputSummary: `Compiled ${compiled.payloads.length} bubble(s) (${scope.mode})${compiled.warnings.length > 0 ? ` with ${compiled.warnings.length} warning(s)` : ""}`,
        durationMs: Date.now() - startedAt,
      });

      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              mode: scope.mode,
              bubbleCount: compiled.payloads.length,
              messageIds,
              warnings: compiled.warnings,
              windowClosed: compiled.windowClosed,
            }),
          },
        ],
      };
    },
  });

  return defineExtension({
    name: "whatsapp-crm",
    tools: [
      kbSearchTool as unknown as ToolRegistration,
      crmUpdateLeadTool as unknown as ToolRegistration,
      crmEscalateTool as unknown as ToolRegistration,
      composeReplyTool as unknown as ToolRegistration,
    ],
    sections: [
      section("tenant-instructions", () => {
        const scope = currentScope();
        const prompt = scope?.systemPrompt?.trim();
        return [
          prompt ||
            "You handle inbound WhatsApp inquiries politely, concisely, and accurately.",
          REPLY_GUIDELINES,
        ].join("\n\n");
      }),
    ],
  });
}
