import { initializeApp, type FirebaseApp } from "@firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  type Auth,
  type User as FbUser,
} from "@firebase/auth";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import * as cache from "./cache";
import { localServer, usingLocal } from "./server";

const DEV_TOKEN_KEY = "fundaos.devToken";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseEnabled = Boolean(firebaseConfig.apiKey);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
if (firebaseEnabled) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
}

export function devToken(): string {
  return localStorage.getItem(DEV_TOKEN_KEY) || import.meta.env.VITE_DEV_TOKEN || "dev";
}

export function setDevToken(token: string) {
  localStorage.setItem(DEV_TOKEN_KEY, token.trim());
}

export async function getToken(): Promise<string | null> {
  if (usingLocal()) return localServer().token;
  if (auth) {
    return auth.currentUser ? auth.currentUser.getIdToken() : null;
  }
  return devToken();
}

/** The account requests are made for. Empty with an access token, which has only one. */
export const signedInAs = () => auth?.currentUser?.uid ?? "";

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
  const [user, setUser] = useState<FbUser | null>(null);
  const [ready, setReady] = useState(!auth);

  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, (u) => {
      // Notices, held replies and open emails live outside the screens. A new start leaves none of them to the next account.
      if (last.current && last.current !== u?.uid) {
        window.location.hash = "#/";
        return window.location.reload();
      }
      last.current = u?.uid ?? null;
      cache.clear(); // nothing from one account may show in another
      setUser(u);
      setReady(true);
    });
  }, []);

  const value: AuthState = {
    ready,
    signedIn: auth ? Boolean(user) : true,
    email: user?.email ?? null,
    async signIn(email, password, create = false) {
      if (!auth) return;
      if (create) await createUserWithEmailAndPassword(auth, email, password);
      else await signInWithEmailAndPassword(auth, email, password);
    },
    withGoogle:
      auth && !("__TAURI_INTERNALS__" in window)
        ? async () => {
            await signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
          }
        : null,
    async signOut() {
      if (auth) await fbSignOut(auth);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
