import { MotionConfig } from "framer-motion";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ServerCrash, TriangleAlert } from "lucide-react";
import Boundary from "./components/Boundary";
import Shell from "./components/Shell";
import StatusPanel from "./components/StatusPanel";
import { Button, fieldClass } from "./components/ui";
import { api, ApiError, isOffline, type Me } from "./lib/api";
import { AppProvider, useApp } from "./lib/app";
import { AuthProvider, devToken, firebaseEnabled, setDevToken, signedInAs, useAuth } from "./lib/auth";
import { apiUrl, findServer, forgetServer, localServer, openRemote, usingLocal } from "./lib/server";
import { keepFocus } from "./lib/focus";
import { forgetPlaces } from "./lib/kept";
import { mayReload } from "./lib/quit";
import { readySay } from "./lib/say";
import { cn } from "./lib/utils";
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

function Center({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center bg-base px-6">
      <div className="w-full max-w-xl">{children}</div>
    </div>
  );
}

/** Says that the app is opening, but only once that takes a while. Most of the time the first screen is there before. */
const opening = (title: string) => (
  <Center>
    <div className="appear" style={{ animationDelay: "400ms" }}>
      <StatusPanel loading title={title} />
    </div>
  </Center>
);

/** In place of one screen, with the top bar still there, or of the whole window. */
const broken = (error: Error, retry: () => void) => (
  <Center>
    <StatusPanel
      icon={<TriangleAlert className="h-5 w-5" />}
      title="This screen stopped working"
      detail={error.message}
      primaryAction={{ label: "Try again", onClick: retry }}
      secondaryAction={{ label: "Reload FundaOS", onClick: () => void mayReload().then((yes) => yes && window.location.reload()) }}
    />
  </Center>
);

function Workspace() {
  const { me } = useApp();
  const { pathname } = useLocation();
  if (me && (!me.onboarded || pathname === "/setup")) return <Onboarding />;
  return (
    <Shell>
      <Boundary key={pathname} instead={broken}>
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

function Boot() {
  const auth = useAuth();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<boolean | null>(null); // null while finding the server
  const [server, setServer] = useState(apiUrl());
  const [token, setToken] = useState(devToken());
  const [demo, setDemo] = useState(false); // the sample company needs no account
  const inside = auth.signedIn || demo;

  const account = signedInAs();
  useEffect(() => {
    setMe(null); // or the next account would open with this one's boards, and save them as its own
    forgetPlaces();
    if (!auth.ready || !inside) return;
    let current = true;
    setError(null);
    findServer()
      .then(async (found) => {
        if (!current) return;
        setChosen(found);
        setServer(apiUrl());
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
    return opening("Starting FundaOS");
  }
  if (!inside) return <SignIn onDemo={() => setDemo(true)} />;
  if (chosen === false) return <Welcome onReady={() => setAttempt((a) => a + 1)} />;
  // The server that comes with the app didn't start. The message says why.
  if (error && !(error instanceof ApiError)) {
    return (
      <Center>
        <StatusPanel
          icon={<ServerCrash className="h-5 w-5" />}
          title="FundaOS couldn't start"
          description="Your data is still on this computer."
          detail={error.message}
          primaryAction={{ label: "Try again", onClick: () => setAttempt((a) => a + 1) }}
        />
      </Center>
    );
  }
  if (error && isOffline(error) && usingLocal()) {
    return (
      <Center>
        <StatusPanel loading title="Starting FundaOS" description="Your server stopped. Starting it again." />
      </Center>
    );
  }
  if (error) {
    const refused = error instanceof ApiError && error.status === 401;
    const offline = error instanceof ApiError && error.status === 0;
    return (
      <Center>
        <StatusPanel
          icon={<ServerCrash className="h-5 w-5" />}
          title={refused ? "Your FundaOS server didn't accept the access token" : offline ? "Can't reach your FundaOS server" : "Your FundaOS server had a problem"}
          description={error.message}
          detail={
            refused
              ? "Use the same value as DEV_TOKEN on the server."
              : `API address: ${apiUrl()}. ${offline ? "Start the backend, or enter another address below." : "Check the server's log."}`
          }
          primaryAction={{ label: "Try again", onClick: () => setAttempt((a) => a + 1) }}
          secondaryAction={
            localServer().available && !usingLocal()
              ? {
                  label: "Use this computer instead",
                  onClick: () => {
                    forgetServer();
                    setAttempt((a) => a + 1);
                  },
                }
              : undefined
          }
        />
        <form
          className="ml-9 mt-6 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!firebaseEnabled) setDevToken(token);
            void openRemote(server).then(() => setAttempt((a) => a + 1), setError);
          }}
        >
          <input
            value={server}
            onChange={(e) => setServer(e.target.value)}
            aria-label="API address"
            className={cn(fieldClass, "flex-1")}
          />
          {refused && !firebaseEnabled && (
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              aria-label="Access token"
              placeholder="Access token"
              className={cn(fieldClass, "flex-1")}
            />
          )}
          <Button type="submit">Use this server</Button>
        </form>
      </Center>
    );
  }
  if (!me) {
    return opening("Loading your workspace");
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
      <Boundary instead={broken}>
        <AuthProvider>
          <HashRouter>
            <Boundary instead={broken}>
              <Boot />
            </Boundary>
          </HashRouter>
        </AuthProvider>
      </Boundary>
    </MotionConfig>
  </StrictMode>,
);
