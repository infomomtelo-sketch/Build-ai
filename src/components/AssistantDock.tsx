import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../lib/api";

/**
 * Phase 5 — the assistant is live, connected through SecondRail (Eli's AI
 * failover gateway). The browser only ever talks to this app's own
 * /api/assistant/chat; the SecondRail key stays inside the Worker.
 *
 * Read-only: JARVIS answers from the project registry, latest metrics, and
 * recent events. Write actions (open_pr, run_deploy, rollback) stay Phase 6,
 * each behind a confirmation — the dock says so rather than faking them.
 */

interface DockMessage {
  from: "JARVIS" | "You" | "System";
  text: string;
}

const STARTERS = [
  "What needs attention first?",
  "Summarize my fleet",
  "Which project is healthiest?",
];

export function AssistantDock() {
  const [messages, setMessages] = useState<DockMessage[]>([
    { from: "JARVIS", text: "Core online. Owner session verified server-side." },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api
      .assistantStatus()
      .then((s) => setConfigured(s.configured))
      .catch(() => setConfigured(false));
  }, []);

  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  async function send(raw: string) {
    const question = raw.trim();
    if (!question || busy) return;
    setInput("");
    setBusy(true);

    const history = messages
      .filter((m) => m.from !== "System")
      .map((m) => ({
        role: m.from === "You" ? ("user" as const) : ("assistant" as const),
        content: m.text,
      }));
    setMessages((prev) => [...prev, { from: "You", text: question }]);

    try {
      const { reply } = await api.assistantChat([
        ...history,
        { role: "user", content: question },
      ]);
      setConfigured(true);
      setMessages((prev) => [...prev, { from: "JARVIS", text: reply }]);
    } catch (err) {
      const text =
        err instanceof ApiError
          ? err.message
          : "Something went wrong reaching the assistant. Try again.";
      if (err instanceof ApiError && err.code === "assistant_not_configured") {
        setConfigured(false);
      }
      setMessages((prev) => [...prev, { from: "System", text }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="shell__dock">
      <div className="dock__head">
        <span
          className="dot"
          style={{ color: configured ? "var(--status-nominal)" : "var(--status-idle)" }}
        />
        <span className="hud-label">Assistant</span>
        <span
          className="chip"
          data-tone={configured ? "nominal" : "idle"}
          style={{ marginLeft: "auto" }}
        >
          {configured === null ? "…" : configured ? "SecondRail" : "Not connected"}
        </span>
      </div>

      <div className="dock__body" ref={bodyRef}>
        {messages.map((m, i) => (
          <div key={i} className={m.from === "You" ? "dock-msg dock-msg--user" : "dock-msg"}>
            <div className="dock-msg__from">{m.from}</div>
            {m.text}
          </div>
        ))}
        {busy && (
          <div className="dock-msg">
            <div className="dock-msg__from">JARVIS</div>
            Thinking…
          </div>
        )}
        {messages.length === 1 && !busy && (
          <div className="dock__starters">
            {STARTERS.map((s) => (
              <button
                key={s}
                type="button"
                className="btn"
                data-variant="ghost"
                onClick={() => void send(s)}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="dock__foot">
        <form
          className="dock__form"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <input
            className="dock__input"
            placeholder={
              configured === false ? "Set SECONDRAIL_API_KEY to connect" : "Ask about your fleet…"
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
            aria-label="Ask JARVIS"
          />
          <button type="submit" className="btn" data-variant="primary" disabled={busy || !input.trim()}>
            Send
          </button>
        </form>
      </div>
    </aside>
  );
}
