import { useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke, isTauri as checkIsTauri } from "@tauri-apps/api/core";
import { Power, RotateCcw } from "lucide-react";
import { api } from "../api/client";

interface Props {
  action: "shutdown" | "restart" | null;
  onClose: () => void;
}

export function PowerConfirmModal({ action, onClose }: Props) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!action) return null;

  const isRestart = action === "restart";
  const isTauri = checkIsTauri();

  const handleConfirm = () => {
    setBusy(true);
    setError(null);
    const run = isRestart
      ? isTauri
        ? invoke("restart_app")
        : api.restartSystem()
      : isTauri
      ? invoke("shutdown_computer")
      : api.shutdownSystem();
    void run
      .then(() => {
        if (isRestart) {
          setBusy(false);
          onClose();
        }
      })
      .catch((err) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              isRestart
                ? "bg-amber-500/20 text-amber-400"
                : "bg-rose-500/20 text-rose-400"
            }`}
          >
            {isRestart ? (
              <RotateCcw className="h-5 w-5" />
            ) : (
              <Power className="h-5 w-5" />
            )}
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">
              {t(
                isRestart
                  ? "admin.restartConfirmTitle"
                  : "desktop.shutdownConfirmTitle"
              )}
            </h2>
            <p className="text-sm text-slate-300">
              {t(
                isRestart
                  ? "admin.restartConfirmBody"
                  : "desktop.shutdownConfirmBody"
              )}
            </p>
          </div>
        </div>
        {error && (
          <p className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setError(null);
              onClose();
            }}
            className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            {t("desktop.shutdownCancel")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className={`rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
              isRestart
                ? "bg-amber-600 hover:bg-amber-500"
                : "bg-rose-600 hover:bg-rose-500"
            }`}
          >
            {busy
              ? t(isRestart ? "admin.restarting" : "desktop.shuttingDown")
              : t(
                  isRestart
                    ? "admin.restartConfirmAction"
                    : "desktop.shutdownConfirmAction"
                )}
          </button>
        </div>
      </div>
    </div>
  );
}
