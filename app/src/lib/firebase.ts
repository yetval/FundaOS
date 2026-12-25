import { initializeApp } from "@firebase/app";
import {
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from "@firebase/auth";

/* Signing in on a FundaOS server with accounts of its own. Only read where that is set up, see lib/auth.tsx. */

export const connect = (config: { apiKey: string; authDomain: string; projectId: string; appId: string }) => {
  const auth = getAuth(initializeApp(config));
  return {
    user: (): User | null => auth.currentUser,
    onChange: (fn: (user: User | null) => void) => onAuthStateChanged(auth, fn),
    signIn: (email: string, password: string) => signInWithEmailAndPassword(auth, email, password),
    create: (email: string, password: string) => createUserWithEmailAndPassword(auth, email, password),
    withGoogle: () => signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver),
    signOut: () => signOut(auth),
  };
};
