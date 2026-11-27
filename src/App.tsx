import { BrowserRouter, Route, Routes } from "react-router-dom";
import { useKtvState } from "./api/useKtvState";
import { Header } from "./components/Header";
import { Mobile } from "./pages/Mobile";
import { DesktopControl } from "./pages/DesktopControl";
import { Admin } from "./pages/Admin";

export function App() {
  const {
    connected,
    playback,
    queue,
    downloads,
    settings,
    songs,
    singers,
    health,
    refreshHealth,
  } = useKtvState();

  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <Header connected={connected} />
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
                settings={settings}
                onRefreshHealth={refreshHealth}
              />
            }
          />
        </Routes>
      </div>
    </BrowserRouter>
  );
}

export default App;
