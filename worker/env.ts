export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;

  // Public vars (safe to be non-secret; still never needed by the client).
  APP_NAME: string;
  ENVIRONMENT: string;

  // Secrets. These exist only inside the Worker. Nothing in this codebase may
  // return, log, or embed any of these in a response body.
  OWNER_EMAILS?: string;
  SESSION_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;

  // Phase 5/7 model access goes through SecondRail (worker/secondrail.ts).
  // The value is the SecondRail customer ID, never a provider key, and it is
  // never returned to the browser. ANTHROPIC_API_KEY is a legacy alias for
  // the same value.
  SECONDRAIL_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  // Optional override; defaults to https://secondrail.tello.live.
  SECONDRAIL_BASE_URL?: string;

  // Local development escape hatch. Off unless explicitly "true", and refused
  // outright when ENVIRONMENT is "production" (see worker/auth.ts).
  ALLOW_DEV_LOGIN?: string;
}
