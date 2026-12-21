import { AnimatePresence, motion } from "framer-motion";
import { Bot, Loader2, RotateCcw, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useApp } from "../lib/app";
import RichText from "./RichText";
import { Chip } from "./ui";

const STARTERS = [
  "How much runway do we have?",
  "What needs my attention today?",
  "What did we ship this week?",
  "Any customers unhappy right now?",
];

export default function ChatDrawer() {
  const { chatOpen, setChatOpen, chat, asking, ask, resetChat, me } = useApp();
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat, asking]);

  function send() {
    const text = input.trim();
    if (!text) return;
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
            className="fixed inset-0 z-40 bg-black/20"
            onClick={() => setChatOpen(false)}
          />
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 26, stiffness: 320 }}
            className="fixed right-0 top-0 z-50 flex h-full w-[420px] max-w-[92vw] flex-col border-l border-base bg-base"
          >
            <div className="flex shrink-0 items-center gap-3 border-b border-base px-4 py-3.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent-soft">
                <Bot className="h-4 w-4 text-accent" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-base">Chief of staff</div>
                <div className="truncate text-xs text-subtle">Reads your inbox, Stripe, GitHub and uptime</div>
              </div>
              {chat.length > 0 && (
                <button onClick={resetChat} title="New conversation" className="p-1 text-subtle hover:text-base">
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}
              <button onClick={() => setChatOpen(false)} className="p-1 text-subtle hover:text-base">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {chat.length === 0 && (
                <div className="space-y-3">
                  <p className="py-4 text-center text-xs text-subtle">
                    {me?.server?.ai_enabled ? "Ask anything about the business" : "AI is off: add ANTHROPIC_API_KEY on the server"}
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {STARTERS.map((s) => (
                      <button
                        key={s}
                        onClick={() => void ask(s)}
                        className="rounded-lg border border-base bg-base-2 px-3 py-2.5 text-left text-xs text-muted transition-all hover:border-accent/40 hover:text-base"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {chat.map((msg, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3 }}
                  className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`selectable max-w-[88%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                      msg.role === "user" ? "bg-accent text-on-accent" : "border border-base bg-base-2 text-base"
                    }`}
                  >
                    <RichText text={msg.content} />
                    {msg.sources && msg.sources.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {msg.sources.map((s) => (
                          <Chip key={s} tone="accent">
                            {s}
                          </Chip>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              ))}

              {asking && (
                <div className="flex justify-start">
                  <div className="flex items-center gap-2 rounded-xl border border-base bg-base-2 px-3.5 py-2.5 text-xs text-subtle">
                    <Loader2 className="h-4 w-4 animate-spin" /> Checking your tools…
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            <div className="shrink-0 border-t border-base p-3">
              <div className="flex items-end gap-2 rounded-xl border border-base bg-base-2 px-3 py-2">
                <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder="Ask a follow-up…"
                  rows={1}
                  className="flex-1 resize-none bg-transparent text-sm text-base placeholder:text-subtle focus:outline-none"
                  style={{ maxHeight: 120 }}
                />
                <button
                  onClick={send}
                  disabled={!input.trim() || asking}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-on-accent transition-opacity disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
