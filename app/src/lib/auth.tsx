import type { User } from "@firebase/auth";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import * as cache from "./cache";
import type { connect } from "./firebase";
import { allowReload } from "./quit";
import { localServer, usingLocal } from "./server";

const DEV_TOKEN_KEY = "fundaos.devToken";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseEnabled = Boolean(firebaseConfig.apiKey);

type Firebase = ReturnType<typeof connect>;
let firebase: Firebase | null = null;
const connecting = firebaseEnabled ? import("./firebase").then((m) => (firebase = m.connect(firebaseConfig))) : null;
connecting?.catch(() => undefined); // AuthProvider says so

export function devToken(): string {
  return localStorage.getItem(DEV_TOKEN_KEY) || import.meta.env.VITE_DEV_TOKEN || "dev";
}

export function setDevToken(token: string) {
  localStorage.setItem(DEV_TOKEN_KEY, token.trim());
}

export async function getToken(): Promise<string | null> {
  if (usingLocal()) return localServer().token;
  if (connecting) return (await connecting).user()?.getIdToken() ?? null;
  return devToken();
}

/** The account requests are made for. Empty with an access token, which has only one. */
export const signedInAs = () => firebase?.user()?.uid ?? "";

interface AuthState {
  ready: boolean;
  signedIn: boolean;
  email: string | null;
  signIn: (email: string, password: string, create?: boolean) => Promise<void>;
  /** Null where Google has no way in: it refuses to open inside an app's own window. */
  withGoogle: (() => Promise<void>) | null;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(!firebaseEnabled);
  const [broken, setBroken] = useState<Error | null>(null);

  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!connecting) return;
    let stop = () => undefined as void;
    let here = true;
    const follow = (u: User | null) => {
      // Notices, held replies and open emails live outside the screens. A new start leaves none of them to the next account.
      if (last.current && last.current !== u?.uid) {
        return void allowReload().then(() => {
          window.location.hash = "#/";
          window.location.reload();
        });
      }
      last.current = u?.uid ?? null;
      cache.clear(); // nothing from one account may show in another
      setUser(u);
      setReady(true);
    };
    connecting.then((fb) => here && (stop = fb.onChange(follow)), setBroken);
    return () => {
      here = false;
      stop();
    };
  }, []);
  if (broken) throw broken;

  const value: AuthState = {
    ready,
    signedIn: firebaseEnabled ? Boolean(user) : true,
    email: user?.email ?? null,
    async signIn(email, password, create = false) {
      const fb = await connecting;
      if (create) await fb?.create(email, password);
      else await fb?.signIn(email, password);
    },
    withGoogle:
      firebaseEnabled && !("__TAURI_INTERNALS__" in window)
        ? async () => {
            await firebase?.withGoogle(); // not awaited before, or the browser would block the window it opens
          }
        : null,
    async signOut() {
      await firebase?.signOut();
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
