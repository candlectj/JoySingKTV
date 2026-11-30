import { useState } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { useKtvState } from "./api/useKtvState";
import { DependencySetupModal } from "./components/DependencySetupModal";
import { Header } from "./components/Header";
import { UpdateNotification } from "./components/UpdateNotification";
import { UpdaterProvider } from "./context/UpdaterContext";
import { Mobile } from "./pages/Mobile";
import { DesktopControl } from "./pages/DesktopControl";
import { Admin } from "./pages/Admin";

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
    installState,
    refreshHealth,
  } = useKtvState();

  const isDesktopRoute =
    location.pathname.startsWith("/desktop") ||
    location.pathname.startsWith("/admin");

  return (
    <UpdaterProvider isDesktopRoute={isDesktopRoute}>
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <Header connected={connected} />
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
              />
            }
          />
          <Route
            path="/admin"
            element={
              <Admin
                songs={songs}
                singers={singers}
                downloads={downloads}
                health={health}
                installState={installState}
                settings={settings}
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
