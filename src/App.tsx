import { useState } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { isTauri as checkIsTauri } from "@tauri-apps/api/core";
import { useKtvState } from "./api/useKtvState";
import {
  DependencySetupModal,
  isHealthComplete,
} from "./components/DependencySetupModal";
import { Header } from "./components/Header";
import { SingerPickerModal } from "./components/SingerPickerModal";
import { UpdateNotification } from "./components/UpdateNotification";
import { UpdaterProvider } from "./context/UpdaterContext";
import { Admin } from "./pages/Admin";
import { Assistant } from "./pages/Assistant";
import { DesktopControl } from "./pages/DesktopControl";
import { Mobile } from "./pages/Mobile";
import { Songs } from "./pages/Songs";

const SINGER_STORAGE_KEY = "project-ktv-singer";

function AppShell() {
  const location = useLocation();
  const [setupDismissed, setSetupDismissed] = useState(false);
  const [singerName, setSingerName] = useState(
    () => window.localStorage.getItem(SINGER_STORAGE_KEY) ?? ""
  );
  const [singerModalOpen, setSingerModalOpen] = useState(false);

  const selectSinger = (name: string) => {
    const trimmed = name.trim();
    setSingerName(trimmed);
    if (trimmed) {
      window.localStorage.setItem(SINGER_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(SINGER_STORAGE_KEY);
    }
    setSingerModalOpen(false);
  };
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

  const isTauri = checkIsTauri();
  const isDesktopControlRoute = location.pathname.startsWith("/desktop");
  const isDesktopAssistantRoute =
    isTauri && location.pathname.startsWith("/assistant");
  const isDesktopRoute =
    isDesktopControlRoute ||
    location.pathname.startsWith("/songs") ||
    location.pathname.startsWith("/admin") ||
    isDesktopAssistantRoute;
  const isFullHeightDesktopRoute =
    isDesktopControlRoute || isDesktopAssistantRoute;
  const hasHealthIssue = health ? !isHealthComplete(health) : false;

  return (
    <UpdaterProvider
      isDesktopRoute={isDesktopRoute}
      fallbackVersion={serverVersion}
    >
      <div
        className={`bg-slate-950 text-slate-100 ${
          isFullHeightDesktopRoute
            ? "flex h-screen flex-col overflow-hidden"
            : "min-h-screen"
        }`}
      >
        <Header
          connected={connected}
          hasHealthIssue={hasHealthIssue}
          singerName={singerName}
          onOpenSingerModal={() => setSingerModalOpen(true)}
          playback={playback}
          health={health}
        />
        <SingerPickerModal
          open={singerModalOpen}
          singerName={singerName}
          singers={singers}
          onSelect={selectSinger}
          onClose={() => setSingerModalOpen(false)}
        />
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
                singerName={singerName}
                onSelectSinger={selectSinger}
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
