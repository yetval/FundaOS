import { MotionConfig } from "framer-motion";
import { StrictMode, useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import Boundary from "./components/Boundary";
import ServerForm from "./components/ServerForm";
import Shell from "./components/Shell";
import StatusPanel from "./components/StatusPanel";
import { api, ApiError, isOffline, type Me } from "./lib/api";
import { AppProvider, useApp } from "./lib/app";
import { AuthProvider, firebaseEnabled, signedInAs, useAuth } from "./lib/auth";
import { apiUrl, findServer, forgetServer, leave, localServer, onStuck, openCopy, showFolder, startsHere, stuckNow, usingLocal } from "./lib/server";
import { serverHelp, startError, startHelp, type StartError } from "./lib/startError";
import { keepFocus } from "./lib/focus";
import { forgetPlaces } from "./lib/kept";
import { allowReload, mayReload } from "./lib/quit";
import { readySay } from "./lib/say";
import Inbox from "./screens/Inbox";
import Onboarding from "./screens/Onboarding";
import Media from "./screens/Media";
import Market from "./screens/Market";
import Models from "./screens/Models";
import Raise from "./screens/Raise";
import Runway from "./screens/Runway";
import Settings from "./screens/Settings";
import SignIn from "./screens/SignIn";
import Systems from "./screens/Systems";
import Home from "./screens/Home";
import Updates from "./screens/Updates";
import Welcome from "./screens/Welcome";
import { roleOf } from "./workspace/roles";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./index.css";

/** Opening can take a moment, and most of the time the first screen is there before this shows. */
const SHOW_AFTER = "400ms";
/** After this long, someone wants a way out. The server on this computer gets 90 seconds before it counts as failed. */
const SLOW_MS = 15_000;

/** The last way out: the first screen, where the demo, another account or another server can be opened. A server that is still starting is waited for. */
function useFirstScreen(failed: (e: Error) => void) {
  const [going, setGoing] = useState(false);
  return {
    label: going ? "Going back…" : "Back to the first screen",
    onClick: () => {
      if (going) return;
      setGoing(true);
      void mayReload()
        .then((yes) => (yes ? leave() : setGoing(false)))
        .catch((e) => {
          void allowReload(false);
          setGoing(false);
          failed(e);
        });
    },
  };
}
const folder = (failed: (e: Error) => void) => ({ label: "Show the folder", onClick: () => void showFolder().catch((e) => failed(startError(e))) });

function Opening({ title, description }: { title: string; description?: string }) {
  const [slow, setSlow] = useState(false);
  const [problem, setProblem] = useState<Error | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(t);
  }, []);
  const here = startsHere();
  const first = useFirstScreen(setProblem);
  return (
    <div className="appear h-full" style={{ animationDelay: SHOW_AFTER }}>
      <StatusPanel
        loading
        title={title}
        description={!slow ? description : here ? "This takes longer than usual. You can wait, or go back and start again. Your data stays on this computer." : `${apiUrl()} takes long to answer.`}
        detail={problem?.message}
        secondaryAction={!slow ? undefined : here ? folder(setProblem) : { label: "Try again", onClick: () => window.location.reload() }}
        quietAction={slow && here ? first : undefined}
      >
        {slow && !here && <ServerForm askToken={false} onDone={() => window.location.reload()} />}
      </StatusPanel>
    </div>
  );
}

/** In place of the whole window, or of one screen with the top bar still there. */
const broken = (inside: boolean) => (error: Error, retry: () => void) => (
  <StatusPanel
    inside={inside}
    title={inside ? "This screen stopped working" : "FundaOS stopped working"}
    detail={error.message}
    primaryAction={{ label: "Try again", onClick: retry }}
    secondaryAction={{ label: "Reload FundaOS", onClick: () => void mayReload("reload").then((yes) => yes && window.location.reload()) }}
  />
);

function Workspace() {
  const { me } = useApp();
  const { pathname } = useLocation();
  if (me && (!me.onboarded || pathname === "/setup")) return <Onboarding />;
  return (
    <Shell>
      <Boundary key={pathname} instead={broken(true)}>
        <Routes>
          <Route path="/" element={<Home key={roleOf(me)} />} />
          <Route path="/inbox" element={<Inbox />} />
          <Route path="/systems" element={<Systems />} />
          <Route path="/updates" element={<Updates />} />
          <Route path="/runway" element={<Runway />} />
          <Route path="/raise" element={<Raise />} />
          <Route path="/media" element={<Media />} />
          <Route path="/market" element={<Market />} />
          <Route path="/models" element={<Models />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Boundary>
    </Shell>
  );
}

function CantStart({ error, retry }: { error: StartError; retry: () => void }) {
  const [problem, setProblem] = useState<Error | null>(null);
  const first = useFirstScreen(setProblem);
  const [busy, setBusy] = useState(false);
  const help = startHelp(error);
  async function copy() {
    setBusy(true);
    await openCopy().then(retry, (e) => setProblem(startError(e)));
    setBusy(false);
  }
  return (
    <StatusPanel
      title={help.title}
      description={help.description}
      detail={(problem ?? error).message}
      primaryAction={help.openCopy ? { label: help.openCopy, busy, onClick: () => void copy() } : { label: "Try again", onClick: retry }}
      secondaryAction={startsHere() ? folder(setProblem) : undefined}
      quietAction={startsHere() ? first : undefined}
    />
  );
}

/** The server on this computer runs, and can't open the company. */
function LocalProblem({ detail, retry, ...words }: { title: string; description: string; detail?: string; retry: () => void }) {
  const [problem, setProblem] = useState<Error | null>(null);
  const first = useFirstScreen(setProblem);
  return <StatusPanel {...words} detail={problem?.message ?? detail} primaryAction={{ label: "Try again", onClick: retry }} secondaryAction={folder(setProblem)} quietAction={first} />;
}

function Boot() {
  const auth = useAuth();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<boolean | null>(null); // null while finding the server
  const [moving, setMoving] = useState(false); // asked for another server, from setup
  const [demo, setDemo] = useState(false); // the sample company needs no account
  const inside = auth.signedIn || demo;
  useEffect(() => {
    const open = () => setMoving(true);
    window.addEventListener("fundaos:server", open);
    return () => window.removeEventListener("fundaos:server", open);
  }, []);

  const stuck = useSyncExternalStore(onStuck, stuckNow);
  const account = signedInAs();
  useEffect(() => {
    setMe(null); // or the next account would open with this one's boards, and save them as its own
    forgetPlaces();
    if (!auth.ready || !inside) return;
    let current = true;
    setError(null);
    findServer(attempt > 0)
      .then(async (found) => {
        if (!current) return;
        setChosen(found);
        const mine = found ? await api.me() : null;
        if (current) setMe(mine);
      })
      .catch((e) => current && setError(e));
    return () => {
      current = false;
    };
  }, [auth.ready, inside, account, attempt]);

  // Opened before the server was ready: carry on as soon as it is.
  useEffect(() => {
    if (!isOffline(error)) return;
    const t = window.setInterval(() => {
      api.me().then((m) => {
        setMe(m);
        setError(null);
      }).catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(t);
  }, [error]);

  if (!auth.ready) {
    return <Opening key="open" title="Starting FundaOS" />;
  }
  if (!inside) return <SignIn onDemo={() => setDemo(true)} />;
  if (chosen === false) return <Welcome onReady={() => setAttempt((a) => a + 1)} />;
  // The server that comes with the app didn't start, or keeps stopping. The message says why.
  const failed = error && !(error instanceof ApiError) ? startError(error) : stuck;
  if (failed) {
    const retry = () => {
      setError(null);
      setAttempt((a) => a + 1);
    };
    return <CantStart error={failed} retry={retry} />;
  }
  if (error && isOffline(error) && usingLocal()) {
    return <Opening key="again" title="Starting FundaOS" description="Your server stopped. Starting it again." />;
  }
  if (moving) {
    return (
      <StatusPanel title="Use another server" description={`This one is ${apiUrl()}.`} formFirst secondaryAction={{ label: "Stay on this one", onClick: () => setMoving(false) }}>
        {/* A new start, so nothing of this company is left when the other one opens. */}
        <ServerForm askToken first onDone={() => window.location.reload()} />
      </StatusPanel>
    );
  }
  if (error) {
    const again = { label: "Try again", onClick: () => setAttempt((a) => a + 1) };
    const { needs, ...words } = serverHelp(error as ApiError, apiUrl(), { accounts: firebaseEnabled, here: usingLocal() });
    // The way in comes first: the token, signing in, or the same server once more.
    const token = needs === "token";
    const here = {
      label: "Use this computer instead",
      onClick: () => {
        forgetServer();
        setAttempt((a) => a + 1);
      },
    };
    const other = localServer().available ? here : undefined;
    if (usingLocal()) return <LocalProblem {...words} retry={again.onClick} />;
    return (
      <StatusPanel
        {...words}
        formFirst={token}
        primaryAction={token ? undefined : needs === "sign-in" ? { label: "Sign in again", onClick: () => void auth.signOut() } : again}
        secondaryAction={token ? again : needs === "sign-in" ? undefined : other}
        quietAction={token ? other : undefined}
      >
        {needs !== "sign-in" && <ServerForm key={apiUrl()} askToken={token} first={token} onDone={() => setAttempt((a) => a + 1)} />}
      </StatusPanel>
    );
  }
  if (!me) {
    return <Opening key="open" title="Loading your workspace" />;
  }
  return (
    <AppProvider initialMe={me}>
      <Workspace />
    </AppProvider>
  );
}

readySay();
keepFocus();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <Boundary instead={broken(false)}>
        <AuthProvider>
          <HashRouter>
            <Boundary instead={broken(false)}>
              <Boot />
            </Boundary>
          </HashRouter>
        </AuthProvider>
      </Boundary>
    </MotionConfig>
  </StrictMode>,
);
