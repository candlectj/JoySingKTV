import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { useAppUpdater } from "../context/UpdaterContext";

export function UpdateNotification({ isPlaying }: { isPlaying: boolean }) {
  const { t } = useTranslation();
  const {
    isTauri,
    status,
    availableUpdate,
    downloadProgress,
    errorMessage,
    dismissed,
    installUpdate,
    dismissBanner,
  } = useAppUpdater();

  const [confirmingPlayback, setConfirmingPlayback] = useState(false);

  if (!isTauri || !availableUpdate || dismissed) {
    return null;
  }

  const isBusy = status === "downloading" || status === "installing";

  const handleUpdateClick = () => {
    if (isPlaying && !confirmingPlayback) {
      setConfirmingPlayback(true);
      return;
    }
    setConfirmingPlayback(false);
    void installUpdate();
  };

  return (
    <div className="border-b border-indigo-500/30 bg-indigo-950/70 px-4 py-3 text-sm text-slate-100">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <ArrowUpCircle className="mt-0.5 h-5 w-5 shrink-0 text-indigo-400" />
          <div className="min-w-0">
            <div className="font-semibold text-white">
              {t("updater.availableTitle", {
                version: availableUpdate.version,
              })}
            </div>
            {availableUpdate.body && (
              <p className="mt-0.5 line-clamp-2 text-xs text-slate-300">
                {availableUpdate.body}
              </p>
            )}
            {status === "error" && errorMessage && (
              <p className="mt-1 text-xs text-rose-300">
                {t("updater.errorPrefix", { error: errorMessage })}
              </p>
            )}
            {isBusy && (
              <div className="mt-2 flex items-center gap-2">
                <div className="h-1.5 w-48 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-indigo-400 transition-all duration-200"
                    style={{ width: `${downloadProgress ?? 0}%` }}
                  />
                </div>
                <span className="text-xs text-indigo-200">
                  {status === "installing"
                    ? t("updater.installing")
                    : t("updater.downloading", {
                        percent: downloadProgress ?? 0,
                      })}
                </span>
              </div>
            )}
            {confirmingPlayback && !isBusy && (
              <div className="mt-2 flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-950/50 px-2.5 py-1.5 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                <span>{t("updater.playingConfirmPrompt")}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {confirmingPlayback && !isBusy ? (
            <>
              <button
                type="button"
                onClick={handleUpdateClick}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                <Download className="h-3.5 w-3.5" />
                {t("updater.confirmStopAndUpdate")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingPlayback(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {t("updater.cancel")}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleUpdateClick}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                {isBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {t("updater.updateAndRestart")}
              </button>
              {!isBusy && (
                <button
                  type="button"
                  onClick={dismissBanner}
                  title={t("updater.later")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                  {t("updater.later")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function AppUpdateCard() {
  const { t } = useTranslation();
  const {
    isTauri,
    currentVersion,
    status,
    availableUpdate,
    errorMessage,
    checkForUpdates,
    reopenBanner,
  } = useAppUpdater();

  if (!isTauri) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <ArrowUpCircle className="h-5 w-5 text-indigo-400" />
            {t("updater.cardTitle")}
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            {t("updater.currentVersion", {
              version: currentVersion ?? "—",
            })}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {availableUpdate && (
            <button
              type="button"
              onClick={reopenBanner}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              <Download className="h-3.5 w-3.5" />
              {t("updater.viewUpdate", { version: availableUpdate.version })}
            </button>
          )}
          <button
            type="button"
            disabled={status === "checking" || status === "downloading" || status === "installing"}
            onClick={() => void checkForUpdates(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            {status === "checking" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {status === "checking"
              ? t("updater.checking")
              : t("updater.checkButton")}
          </button>
        </div>
      </div>

      {status === "upToDate" && (
        <div className="mt-3 flex items-center gap-2 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
          <span>{t("updater.upToDate")}</span>
        </div>
      )}

      {status === "error" && errorMessage && (
        <div className="mt-3 text-xs text-rose-300">
          {t("updater.errorPrefix", { error: errorMessage })}
        </div>
      )}
    </div>
  );
}
