import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Header } from "./components/Header";
import { Mobile } from "./pages/Mobile";
import { DesktopControl } from "./pages/DesktopControl";
import { Admin } from "./pages/Admin";

export function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <Header />
        <Routes>
          <Route path="/" element={<Mobile />} />
          <Route path="/desktop" element={<DesktopControl />} />
          <Route path="/admin" element={<Admin />} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}

export default App;
