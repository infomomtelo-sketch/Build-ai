import type { Env } from "./env";
import { json, fail } from "./http";
import { latestMetricsByProject, listProjects, recentEvents } from "./projects";

/**
 * Phase 5 — the JARVIS assistant, connected to SecondRail.
 *
 * SecondRail is Eli's AI failover gateway: this Worker sends one
 * Anthropic-format request and SecondRail routes it to whichever provider
 * rail is alive (Anthropic direct, falling over to OpenRouter). JARVIS never
 * talks to a provider directly and never holds a provider key — the only
 * credential here is the SecondRail customer key, kept as a Worker secret.
 *
 * The base URL is the custom domain, not secondrail.*.workers.dev: a
 * Cloudflare Worker cannot fetch another Worker's workers.dev address
 * (learned the hard way with Co-Tello). Nosy and Tello Staff already reach
 * SecondRail at secondrail.tello.live, so JARVIS uses the same door.
 *
 * Read-only by design. The assistant answers from the project registry,
 * latest metrics, and recent events loaded below — it has no tools and no
 * write actions. PRs, deploys, and rollbacks stay Phase 6, behind a
 * confirmation, and the system prompt says so instead of pretending.
 */

// Sonnet 4.6: SecondRail maps this ID onto the OpenRouter rail
// (anthropic/claude-sonnet-4-6) — the same model Nosy uses through it.
const MODEL = "claude-sonnet-4-6";
const DEFAULT_SECONDRAIL_BASE_URL = "https://secondrail.tello.live";
const MAX_TURNS = 12;
const MAX_TURN_CHARS = 4000;

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

function secondRailBaseUrl(env: Env): string {
  return (env.SECONDRAIL_BASE_URL ?? DEFAULT_SECONDRAIL_BASE_URL).replace(/\/+$/, "");
}

/** GET /api/assistant/status — honest connection state for the dock chip. */
export function handleAssistantStatus(env: Env): Response {
  return json({
    configured: Boolean(env.SECONDRAIL_API_KEY),
    via: "SecondRail",
    model: MODEL,
  });
}

function sanitizeTurns(value: unknown): ChatTurn[] {
  if (!Array.isArray(value)) return [];
  const turns = value
    .filter(
      (m): m is ChatTurn =>
        Boolean(m) &&
        typeof m === "object" &&
        ((m as ChatTurn).role === "user" || (m as ChatTurn).role === "assistant") &&
        typeof (m as ChatTurn).content === "string" &&
        (m as ChatTurn).content.trim().length > 0,
    )
    .slice(-MAX_TURNS)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_TURN_CHARS) }));
  // The Messages API expects the conversation to open with the user.
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns;
}

/** The fleet snapshot the assistant is allowed to answer from. */
async function fleetSnapshot(env: Env): Promise<string> {
  const [projects, metrics, events] = await Promise.all([
    listProjects(env),
    latestMetricsByProject(env),
    recentEvents(env, 20),
  ]);

  if (!projects.length) {
    return "The project registry is empty — no builds are tracked yet.";
  }

  const lines = projects.map((p) => {
    const m = metrics.get(p.id);
    const latest = m
      ? `latest ${m.day}: MRR $${(m.mrr_cents / 100).toFixed(2)}, users ${m.users}, signups ${m.signups}, deploys ${m.deploys}, errors ${m.errors}` +
        (m.uptime_pct !== null ? `, uptime ${m.uptime_pct}%` : "")
      : "no metrics recorded";
    const parts = [
      `- ${p.name} [health: ${p.health}, status: ${p.status}]`,
      p.domain ? `domain ${p.domain}` : null,
      p.repo_full_name ? `repo ${p.repo_full_name}` : null,
      p.stack ? `stack ${p.stack}` : null,
      latest,
      p.notes ? `notes: ${p.notes.slice(0, 200)}` : null,
    ].filter(Boolean);
    return parts.join(" · ");
  });

  const eventLines = events.map(
    (e) => `- ${e.at} [${e.severity}] ${e.project_name ? `${e.project_name}: ` : ""}${e.message}`,
  );

  return [
    `Projects (${projects.length}):`,
    ...lines,
    "",
    eventLines.length ? "Recent events:" : "Recent events: none recorded.",
    ...eventLines,
  ].join("\n");
}

/** POST /api/assistant/chat — owner-only (enforced by the route gate). */
export async function handleAssistantChat(env: Env, request: Request): Promise<Response> {
  if (!env.SECONDRAIL_API_KEY) {
    return fail(
      503,
      "assistant_not_configured",
      "SecondRail is not connected yet. Set the SECONDRAIL_API_KEY secret on this Worker (wrangler secret put SECONDRAIL_API_KEY) and ask again.",
    );
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const turns = sanitizeTurns(body.messages);
  if (!turns.length || turns[turns.length - 1].role !== "user") {
    return fail(400, "invalid_messages", "Send at least one user message.");
  }

  const snapshot = await fleetSnapshot(env);
  const system = [
    "You are JARVIS, the assistant inside Eli's Build Command — a single-operator console for his fleet of builds.",
    "Answer from the fleet snapshot below. Never invent a project, metric, deploy, or error that is not in it; when the snapshot does not say, say it does not say.",
    "You are read-only: you cannot open PRs, deploy, roll back, or change anything yet (that is Phase 6, behind Eli's confirmation). If asked to act, say what you would do and that the write action is not wired yet — never claim you did it.",
    "Be plain and short. Lead with what needs attention first, name the project, and end with one concrete next step when there is one.",
    "",
    "Fleet snapshot:",
    snapshot,
  ].join("\n");

  let railRes: Response;
  try {
    railRes = await fetch(`${secondRailBaseUrl(env)}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": env.SECONDRAIL_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1024,
        system,
        messages: turns,
      }),
    });
  } catch {
    return fail(502, "assistant_unreachable", "Could not reach SecondRail. Try again in a moment.");
  }

  const data = (await railRes.json().catch(() => null)) as {
    content?: { type?: string; text?: string }[];
    error?: { message?: string };
  } | null;

  if (!railRes.ok) {
    const detail = data?.error?.message?.slice(0, 300);
    return fail(
      502,
      "assistant_upstream_error",
      detail ? `SecondRail answered with an error: ${detail}` : `SecondRail error (${railRes.status}).`,
    );
  }

  const reply = (data?.content ?? [])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n")
    .trim();

  if (!reply) {
    return fail(502, "assistant_empty_reply", "SecondRail answered, but with no text. Try again.");
  }

  return json({ reply, via: "SecondRail", model: MODEL });
}
