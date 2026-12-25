import { MoreHorizontal, SquareTerminal } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { api, type EmailSummary, type FixClaim } from "../../lib/api";
import { useApp } from "../../lib/app";
import { accountName, holder, leave, take, type Asked } from "../../lib/claims";
import { notify } from "../../lib/notices";
import { nameOf } from "../../lib/promises";
import { loadPromises } from "../../lib/promiseStore";
import { isDesktop } from "../../workspace/catalog";
import { fixCommand } from "../../workspace/fix";
import { rememberFix } from "../../workspace/fixRecord";
import { fixTerminal, isRunning, openFix } from "../../workspace/fixes";
import * as terminals from "../../workspace/terminals";
import { allow } from "../../workspace/trust";
import { Button } from "../ui";
import FixStart from "./FixStart";

/** Opens a coding agent beside the email, in the founder's repo, with the bug report, the customer and related PRs as context. */
export default function FixButton({ email, menu = false }: { email: Pick<EmailSummary, "id" | "subject" | "from_name" | "from_email">; /** Out of the way, for an email that doesn't read like a bug report. */ menu?: boolean }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const desktop = isDesktop();
  accountName(useApp().me?.name);
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState(false);

  /** Starts the agent in a folder that is there, once this computer has the fix. In a browser it can only be copied. */
  async function run(prompt: string, agent: string, { cwd, root }: { cwd: string; root: string }, asked: Asked) {
    const command = fixCommand(prompt, agent);
    if (!desktop) {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } else {
      await take(email.id, asked);
      try {
        await rememberFix(email.id, cwd, root);
        await terminals.reset(fixTerminal(email.id)); // an earlier fix of this email that is done
      } catch (e) {
        void leave(email.id).catch(() => undefined);
        throw e;
      }
      allow(fixTerminal(email.id), command, cwd);
      openFix(email.id, { subject: email.subject, name: nameOf(email), root, config: { preset: agent, command, cwd, autostart: true, once: true } });
      show();
    }
    setAsking(false);
  }

  /** The fix is beside its email, so from Home that is where it leads. */
  function show(id = email.id) {
    setAsking(false);
    if (id !== email.id || pathname !== "/inbox") navigate(`/inbox?id=${encodeURIComponent(id)}`);
  }

  async function join(claim: FixClaim) {
    await api.joinFix(claim.id, holder(), email.id);
    setAsking(false);
    await loadPromises(true).catch(() => undefined);
    notify({ key: `fix:${email.id}`, text: `${nameOf(email)} waits for the same fix as ${claim.name} now`, tone: "good" });
  }

  function click() {
    if (isRunning(email.id)) return show(); // one at a time for an email
    setCopied(false);
    setAsking(true);
  }

  // Above the cards, so a narrow one doesn't cut it off, and moved up when it grows past the window's edge.
  const button = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!asking || !card.current) return;
    const place = () => {
      if (!button.current || !card.current) return;
      const b = button.current.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = card.current;
      setAt({ left: Math.max(16, Math.min(b.right - w, window.innerWidth - w - 16)), top: Math.max(16, Math.min(b.bottom + 8, window.innerHeight - h - 16)) });
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(card.current);
    window.addEventListener("resize", place);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [asking]);

  const [more, setMore] = useState(false);
  const item = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!more) return;
    item.current?.focus();
    const away = (e: PointerEvent) => !button.current?.contains(e.target as Node) && setMore(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [more]);
  const closeMore = () => {
    setMore(false);
    button.current?.querySelector("button")?.focus();
  };

  const title = desktop ? "Opens a coding agent in your repo" : "Copies a command for your terminal";
  const icon = <SquareTerminal aria-hidden className="h-4 w-4 text-subtle" strokeWidth={1.75} />;

  return (
    <span ref={button} className="relative inline-flex">
      {menu ? (
        <Button variant="ghost" className={copied ? undefined : "px-2"} onClick={() => setMore(!more)} aria-haspopup="menu" aria-expanded={more} aria-label={copied ? undefined : "More"} title="More">
          {copied ? "Command copied" : <MoreHorizontal aria-hidden className="h-4 w-4" />}
        </Button>
      ) : (
        <Button variant="secondary" onClick={click} aria-haspopup="dialog" aria-expanded={asking} title={title}>
          {icon} {copied ? "Command copied" : "Fix with AI"}
        </Button>
      )}
      {more && (
        <div
          role="menu"
          aria-label="More"
          onKeyDown={(e) => {
            // While this is open, single keys must not act on the email behind it.
            if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
            if (e.key !== "Escape") return;
            e.preventDefault();
            closeMore();
          }}
          onBlur={(e) => e.relatedTarget && !button.current?.contains(e.relatedTarget) && setMore(false)}
          className="appear absolute right-0 top-full z-20 mt-2 rounded-lg bg-base-2 p-1.5 shadow-lg ring-1 ring-[rgb(var(--border))]"
        >
          <button
            ref={item}
            role="menuitem"
            title={title}
            onClick={() => {
              closeMore();
              click();
            }}
            className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-sm text-fg -outline-offset-2 hover:bg-base-3 focus:bg-base-3"
          >
            {icon} Fix with AI
          </button>
        </div>
      )}
      {asking &&
        createPortal(
          <div ref={card} style={at} className="appear fixed z-40 w-96">
            <FixStart
              key={email.id}
              emailId={email.id}
              desktop={desktop}
              onStart={run}
              onOpen={show}
              onJoin={join}
              onClose={() => {
                setAsking(false);
                button.current?.querySelector("button")?.focus();
              }}
            />
          </div>,
          document.body,
        )}
    </span>
  );
}
