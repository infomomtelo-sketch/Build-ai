import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "./env";

/**
 * SecondRail — Eli's AI failover gateway — is JARVIS's only model door.
 *
 * The Anthropic SDK is pointed at SecondRail instead of api.anthropic.com:
 * SecondRail receives the Anthropic-format request (tools included), tries
 * the primary provider rail, and silently fails over to the second rail
 * mid-request if the first is dead (billing, auth, rate limit, outage).
 * JARVIS holds no provider key — the secret is the SecondRail customer ID,
 * which SecondRail accepts as the API key.
 *
 * Two details that are load-bearing:
 *
 * - Base URL is the custom domain, not secondrail.*.workers.dev: a
 *   Cloudflare Worker cannot fetch another Worker's workers.dev address
 *   (learned with Co-Tello). Nosy and Tello Staff already reach SecondRail
 *   at secondrail.tello.live.
 * - Model is claude-sonnet-4-6, not claude-opus-5: SecondRail maps
 *   sonnet-4-6 onto the OpenRouter rail (anthropic/claude-sonnet-4-6),
 *   while opus-5 has no mapping and OpenRouter would reject the bare ID —
 *   which is exactly the rail that answers while the Anthropic account
 *   is empty.
 */

export const SECONDRAIL_MODEL = "claude-sonnet-4-6";

const DEFAULT_SECONDRAIL_BASE_URL = "https://secondrail.tello.live";

/**
 * The SecondRail client, or null when no key is configured.
 *
 * SECONDRAIL_API_KEY is the name to set. ANTHROPIC_API_KEY is accepted as a
 * legacy alias (the name this Worker originally asked for) — either way the
 * VALUE must be the SecondRail customer ID, not a provider key.
 */
export function secondRailClient(env: Env): Anthropic | null {
  const apiKey = env.SECONDRAIL_API_KEY ?? env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return new Anthropic({
    apiKey,
    baseURL: (env.SECONDRAIL_BASE_URL ?? DEFAULT_SECONDRAIL_BASE_URL).replace(/\/+$/, ""),
  });
}

export const SECONDRAIL_NOT_CONFIGURED =
  "needs SECONDRAIL_API_KEY set as a Worker secret (the SecondRail customer ID).";
