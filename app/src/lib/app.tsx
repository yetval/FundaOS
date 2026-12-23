import { createContext, useCallback, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { api, type ChatTurn, type Me } from "./api";

interface AppState {
  me: Me | null;
  setMe: Dispatch<SetStateAction<Me | null>>;
  refreshMe: () => Promise<Me>;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  chat: ChatTurn[];
  asking: boolean;
  ask: (question: string) => Promise<void>;
  resetChat: () => void;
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

  const refreshMe = useCallback(async () => {
    const next = await api.me();
    setMe(next);
    return next;
  }, []);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || asking) return;
      const history = chat;
      setChat([...history, { role: "user", content: q }]);
      setChatOpen(true);
      setAsking(true);
      try {
        const { answer, sources } = await api.ask(q, history);
        setChat((c) => [...c, { role: "assistant", content: answer || "I couldn't find an answer.", sources }]);
      } catch (e) {
        setChat((c) => [...c, { role: "assistant", content: `Sorry, that failed: ${(e as Error).message}`, needsKey: me?.server?.ai_enabled === false }]);
      } finally {
        setAsking(false);
      }
    },
    [asking, chat, me?.server?.ai_enabled],
  );

  return (
    <Ctx.Provider
      value={{
        me,
        setMe,
        refreshMe,
        chatOpen,
        setChatOpen,
        chat,
        asking,
        ask,
        resetChat: () => setChat([]),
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
