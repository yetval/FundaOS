import { createContext, useCallback, useContext, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { api, type ChatTurn, type Me, type Role } from "./api";
import * as cache from "./cache";
import { forgetPlaces } from "./kept";
import { answered } from "./whatIf";
import { canLookUp, isWhatIf, lookUp } from "./lookup";
import { saver } from "../workspace/saver";
import * as undo from "../workspace/undo";
import { roleOf } from "../workspace/roles";

interface AppState {
  me: Me | null;
  setMe: Dispatch<SetStateAction<Me | null>>;
  refreshMe: () => Promise<Me>;
  /** Opens another role's view. Throws when the boards on screen couldn't be saved first. */
  switchRole: (role: Role) => Promise<void>;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  chat: ChatTurn[];
  asking: boolean;
  ask: (question: string) => Promise<void>;
  resetChat: () => void;
  /** Asked while an answer was on its way. It waits in the box to type in. */
  held: string;
  setHeld: (question: string) => void;
  commandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ initialMe, children }: { initialMe: Me; children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(initialMe);
  const [chatOpen, setChatOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [chat, setChat] = useState<ChatTurn[]>([]);
  const [asking, setAsking] = useState(false);
  const [held, setHeld] = useState("");
  // An answer that comes after "New conversation" belongs to the old one.
  const talk = useRef(0);

  const refreshMe = useCallback(async () => {
    const next = await api.me();
    setMe(next);
    return next;
  }, []);

  const switchRole = useCallback(
    async (role: Role) => {
      if (!me || role === roleOf(me)) return;
      await saver.flush();
      if (saver.pending(me)) throw new Error("Your boards aren't saved yet, so the view stayed as it is. Try again in a moment.");
      const updated = await api.updateMe({ role });
      undo.endAll(); // each role has its own boards, with the same ids
      cache.clear(); // the brief is written for the role
      forgetPlaces();
      setMe((now) => ({ ...updated, server: now?.server }));
    },
    [me],
  );

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q) return;
      if (asking) {
        setHeld(q);
        setChatOpen(true);
        return;
      }
      const mine = talk.current;
      const history = chat;
      // "A month" answers what was just asked back.
      const [before, asked] = history.slice(-2);
      const full = (before?.role === "user" && asked?.role === "assistant" && answered(before.content, asked.content, q)) || q;
      setChat([...history, { role: "user", content: q }]);
      setChatOpen(true);
      setAsking(true);
      const aiOff = me?.server?.ai_enabled === false;
      // The forecast answers what-ifs about cash itself, with AI on too: a model has nothing to work them out with.
      const looking = (aiOff && canLookUp(full)) || isWhatIf(full) || full !== q;
      try {
        if (looking) {
          const found = await lookUp(full, api, { now: new Date(), investors: me?.investor_emails ?? [], sample: Boolean(me?.server?.demo_mode) });
          if (talk.current === mine) setChat((c) => [...c, { role: "assistant", ...found }]);
          return;
        }
        const { answer, sources, team } = await api.ask(q, history);
        if (talk.current === mine) setChat((c) => [...c, { role: "assistant", content: answer || "I couldn't find an answer.", sources, team }]);
      } catch (e) {
        if (talk.current === mine) setChat((c) => [...c, { role: "assistant", content: `Sorry, that failed: ${(e as Error).message}`, needsKey: aiOff && !looking }]);
      } finally {
        if (talk.current === mine) setAsking(false);
      }
    },
    [asking, chat, me?.server, me?.investor_emails],
  );

  return (
    <Ctx.Provider
      value={{
        me,
        setMe,
        refreshMe,
        switchRole,
        chatOpen,
        setChatOpen,
        chat,
        asking,
        ask,
        resetChat: () => {
          talk.current += 1;
          setChat([]);
          setAsking(false);
        },
        held,
        setHeld,
        commandOpen,
        setCommandOpen,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
}
