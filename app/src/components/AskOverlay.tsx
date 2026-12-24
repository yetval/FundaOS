import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TeamMember } from "../lib/api";
import { useNavigate } from "react-router-dom";
import { useApp } from "../lib/app";
import { useDialogFocus } from "../lib/dialog";
import { canLookUp } from "../lib/lookup";
import { roleDef, roleOf } from "../workspace/roles";
import AiKeyNote from "./AiKeyNote";
import RichText from "./RichText";

/** "Orchestrator claude-opus-5-6, Finance gpt-6.2-sol", each once. */
const credits = (team: TeamMember[]) => [...new Set(team.map((t) => `${t.name} ${t.model}`))].join(", ");

/** The conversation opens over the page, centered, where ⌘K left off. */
export default function AskOverlay() {
  const { chatOpen, setChatOpen, chat, asking, ask, resetChat, me, held, setHeld } = useApp();
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useDialogFocus(boxRef, chatOpen);

  useEffect(() => {
    if (!chatOpen || !held) return;
    setInput(held);
    setHeld("");
  }, [chatOpen, held, setHeld]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [chat, asking]);

  useEffect(() => {
    if (!chatOpen) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setChatOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [chatOpen, setChatOpen]);

  const aiOn = me?.server?.ai_enabled;
  const needsKey = (what: string) => <AiKeyNote what={what} onLeave={() => setChatOpen(false)} />;
  // Without AI, only what the data answers by itself is offered.
  const offered = roleDef(roleOf(me)).questions.filter((q) => aiOn || canLookUp(q));

  function send() {
    const text = input.trim();
    if (!text || asking) return;
    setInput("");
    void ask(text);
  }

  return (
    <AnimatePresence>
      {chatOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-40 bg-black/45"
            onClick={() => setChatOpen(false)}
          />
          <motion.div
            ref={boxRef}
            role="dialog"
            aria-modal="true"
            aria-label="Ask about the business"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed left-1/2 top-[10vh] z-50 flex max-h-[78vh] w-[720px] max-w-[92vw] -translate-x-1/2 flex-col overflow-hidden rounded-2xl bg-base-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
          >
            <div className="flex shrink-0 items-center gap-3 border-b border-base px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-fg">Ask about the business</div>
                <div className="truncate text-xs text-subtle">Answers come from the apps you linked, with sources</div>
              </div>
              {chat.length > 0 && (
                <button onClick={resetChat} title="New conversation" aria-label="New conversation" className="rounded-md p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}
              <button onClick={() => setChatOpen(false)} title="Close" aria-label="Close" className="rounded-md p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {chat.length === 0 && (
                <div>
                  <p className="text-sm text-muted">
                    {aiOn ? "Try one of these, or type your own question below." : <>These can be looked up in your data. {needsKey("Other questions")}</>}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {offered.map((s) => (
                      <button
                        key={s}
                        onClick={() => void ask(s)}
                        className="rounded-lg border border-base px-3 py-1.5 text-sm text-muted transition-colors duration-150 hover:bg-base-3 hover:text-fg"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-5">
                {chat.map((msg, i) =>
                  msg.role === "user" ? (
                    <div key={i} className="selectable text-base font-medium leading-snug text-fg">
                      {msg.content}
                    </div>
                  ) : (
                    <div key={i} className="selectable text-sm leading-relaxed text-muted">
                      {msg.needsKey ? needsKey("Questions like this one") : msg.lookedUp ? <p>{msg.content}</p> : <RichText text={msg.content} />}
                      {msg.lookedUp && (
                        <button
                          onClick={() => {
                            setChatOpen(false);
                            navigate(msg.lookedUp!.to);
                          }}
                          className="hit mt-2 block text-fg underline underline-offset-4 hover:no-underline"
                        >
                          {msg.lookedUp.label}
                        </button>
                      )}
                      {msg.lookedUp ? (
                        <div className="mt-2 text-xs text-subtle">
                          Looked up, not written by AI.{msg.sources?.length ? ` Source: ${msg.sources.join(", ")}.` : ""}
                        </div>
                      ) : (
                        msg.sources &&
                        msg.sources.length > 0 && (
                          <div className="mt-2 text-xs text-subtle">
                            Sources: <span className="text-muted">{msg.sources.join(", ")}</span>
                          </div>
                        )
                      )}
                      {msg.team && msg.team.length > 0 && <div className="mt-1 text-xs text-subtle">Answered by {credits(msg.team)}</div>}
                    </div>
                  ),
                )}
                {asking && (
                  <div className="space-y-2" aria-live="polite">
                    <div className="h-3 w-3/4 animate-pulse rounded bg-base-3" />
                    <div className="h-3 w-1/2 animate-pulse rounded bg-base-3" />
                    <div className="text-xs text-subtle">Checking your tools…</div>
                  </div>
                )}
              </div>
              <div ref={bottomRef} />
            </div>

            <div className="shrink-0 border-t border-base p-3">
              <div className="flex items-end gap-2 rounded-lg border border-edge px-3 py-2 focus-within:border-[rgb(var(--accent))]">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  aria-label="Your question"
                  placeholder={chat.length ? "Ask a follow-up" : "Ask anything about the business"}
                  rows={1}
                  className="max-h-32 flex-1 resize-none bg-transparent text-sm text-fg placeholder:text-subtle focus:outline-none"
                />
                <button
                  onClick={send}
                  disabled={!input.trim() || asking}
                  title="Send"
                  aria-label="Send"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-fg text-bg transition-opacity disabled:opacity-40"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
