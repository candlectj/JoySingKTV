import { useState } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { useKtvState } from "./api/useKtvState";
import {
  DependencySetupModal,
  isHealthComplete,
} from "./components/DependencySetupModal";
import { Header } from "./components/Header";
import { UpdateNotification } from "./components/UpdateNotification";
import { UpdaterProvider } from "./context/UpdaterContext";
import { Admin } from "./pages/Admin";
import { Assistant } from "./pages/Assistant";
import { DesktopControl } from "./pages/DesktopControl";
import { Mobile } from "./pages/Mobile";
import { Songs } from "./pages/Songs";

function AppShell() {
  const location = useLocation();
  const [setupDismissed, setSetupDismissed] = useState(false);
  const {
    connected,
    playback,
    queue,
    downloads,
    settings,
    songs,
    singers,
    health,
    serverVersion,
    installState,
    aiLogsVersion,
    refreshHealth,
  } = useKtvState();

  const isDesktopRoute =
    location.pathname.startsWith("/desktop") ||
    location.pathname.startsWith("/songs") ||
    location.pathname.startsWith("/admin");
  const hasHealthIssue = health ? !isHealthComplete(health) : false;

  return (
    <UpdaterProvider
      isDesktopRoute={isDesktopRoute}
      fallbackVersion={serverVersion}
    >
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <Header connected={connected} hasHealthIssue={hasHealthIssue} />
        {isDesktopRoute && (
          <UpdateNotification isPlaying={playback.current_item !== null} />
        )}
        {isDesktopRoute && (
          <DependencySetupModal
            health={health}
            installState={installState}
            dismissed={setupDismissed}
            onDismiss={() => setSetupDismissed(true)}
          />
        )}
        <Routes>
          <Route
            path="/"
            element={
              <Mobile
                playback={playback}
                queue={queue}
                songs={songs}
                singers={singers}
                downloads={downloads}
                settings={settings}
              />
            }
          />
          <Route
            path="/desktop"
            element={
              <DesktopControl
                playback={playback}
                queue={queue}
                songs={songs}
                singers={singers}
                health={health}
                settings={settings}
              />
            }
          />
          <Route
            path="/songs"
            element={
              <Songs songs={songs} downloads={downloads} settings={settings} />
            }
          />
          <Route
            path="/assistant"
            element={
              <Assistant
                singers={singers}
                downloads={downloads}
                settings={settings}
              />
            }
          />
          <Route
            path="/admin"
            element={
              <Admin
                singers={singers}
                health={health}
                installState={installState}
                settings={settings}
                aiLogsVersion={aiLogsVersion}
                onRefreshHealth={refreshHealth}
              />
            }
          />
        </Routes>
      </div>
    </UpdaterProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}

export default App;
