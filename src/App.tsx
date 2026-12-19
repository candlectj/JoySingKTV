import { useState } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { isTauri as checkIsTauri } from "@tauri-apps/api/core";
import { api } from "./api/client";
import { useKtvState } from "./api/useKtvState";
import {
  DependencySetupModal,
  isHealthComplete,
} from "./components/DependencySetupModal";
import { Header } from "./components/Header";
import { PlaybackControls } from "./components/PlaybackControls";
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
    artists,
    singers,
    health,
    runtime,
    serverVersion,
    installState,
    aiLogsVersion,
    refreshHealth,
  } = useKtvState();

  const isTauri = checkIsTauri();
  const isDesktopControlRoute = location.pathname.startsWith("/desktop");
  const isAdminRoute = location.pathname.startsWith("/admin");
  const isDesktopAssistantRoute =
    isTauri && location.pathname.startsWith("/assistant");
  const isDesktopRoute =
    isDesktopControlRoute ||
    location.pathname.startsWith("/songs") ||
    isAdminRoute ||
    isDesktopAssistantRoute;
  const isFullHeightDesktopRoute =
    isDesktopControlRoute || isDesktopAssistantRoute;
  const hasHealthIssue = health ? !isHealthComplete(health) : false;
  const autoDjEnabled = settings.auto_play_random !== "false";

  const handleToggleAutoDj = () => {
    void api.updateSettings({
      auto_play_random: autoDjEnabled ? "false" : "true",
    });
  };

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
          runtime={runtime}
          downloads={downloads}
        />
        {isDesktopRoute && (
          <div
            className={`shrink-0 ${
              !isTauri && isAdminRoute ? "hidden md:block" : ""
            }`}
          >
            <PlaybackControls
              playback={playback}
              hasQueuedSongs={queue.some((item) => item.status === "queued")}
              enableKeyboardShortcuts={isDesktopControlRoute}
              autoDjEnabled={autoDjEnabled}
              onToggleAutoDj={handleToggleAutoDj}
              placement="top"
            />
          </div>
        )}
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
                artists={artists}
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
                artists={artists}
                singers={singers}
                health={health}
                settings={settings}
                singerName={singerName}
                onSelectSinger={selectSinger}
              />
            }
          />
          <Route
            path="/songs"
            element={
              <Songs
                songs={songs}
                artists={artists}
                singers={singers}
                downloads={downloads}
                settings={settings}
                singerName={singerName}
                onSelectSinger={selectSinger}
              />
            }
          />
          <Route
            path="/assistant"
            element={
              <Assistant
                singers={singers}
                downloads={downloads}
                settings={settings}
                externalSingerName={singerName}
                onSingerNameChange={selectSinger}
              />
            }
          />
          <Route
            path="/admin"
            element={
              <Admin
                singers={singers}
                songs={songs}
                artists={artists}
                playback={playback}
                singerName={singerName}
                health={health}
                runtime={runtime}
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
