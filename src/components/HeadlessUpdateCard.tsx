import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { api } from "../api/client";
import type { HeadlessUpdateStatus } from "../api/types";

const BUSY_PHASES = new Set([
  "downloading",
  "verifying",
  "installing",
  "restarting",
]);

export function HeadlessUpdateCard({
  isPlaying,
  onUpdateAvailableChange,
}: {
  isPlaying: boolean;
  onUpdateAvailableChange?: (version: string | null) => void;
}) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<HeadlessUpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingPlayback, setConfirmingPlayback] = useState(false);
  const restartOriginVersionRef = useRef<string | null>(null);
  const autoCheckedRef = useRef(false);

  const reportAvailability = useCallback(
    (next: HeadlessUpdateStatus | null) => {
      if (!onUpdateAvailableChange) return;
      if (next && next.status === "available" && next.latest_version) {
        onUpdateAvailableChange(next.latest_version);
      } else {
        onUpdateAvailableChange(null);
      }
    },
    [onUpdateAvailableChange]
  );

  const fetchStatus = useCallback(async () => {
    const next = await api.getHeadlessUpdateStatus();
    setInfo(next);
    setError(next.status === "error" ? next.error : null);
    reportAvailability(next);
    return next;
  }, [reportAvailability]);

  const handleCheck = useCallback(
    async (force: boolean) => {
      setChecking(true);
      setError(null);
      try {
        const next = await api.checkHeadlessUpdate(force);
        setInfo(next);
        reportAvailability(next);
        if (next.status === "error" && next.error) {
          setError(next.error);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setChecking(false);
      }
    },
    [reportAvailability]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const initial = await fetchStatus();
        if (
          !cancelled &&
          !autoCheckedRef.current &&
          initial.supported &&
          initial.enabled &&
          initial.status === "idle"
        ) {
          autoCheckedRef.current = true;
          await handleCheck(false);
        }
      } catch {
        // Ignore initial load error on non-headless or offline state
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchStatus, handleCheck]);

  useEffect(() => {
    if (!info || !BUSY_PHASES.has(info.status)) return;

    if (info.status === "restarting") {
      if (!restartOriginVersionRef.current) {
        restartOriginVersionRef.current = info.current_version;
      }
      const timer = window.setInterval(() => {
        void api
          .getHealth()
          .then((h) => {
            if (
              h.status === "ok" &&
              h.app_version &&
              h.app_version !== restartOriginVersionRef.current
            ) {
              window.clearInterval(timer);
              window.location.reload();
            }
          })
          .catch(() => {
            // Expected while systemd restarts the process
          });
      }, 1500);
      return () => window.clearInterval(timer);
    }

    const timer = window.setInterval(() => {
      void fetchStatus().catch(() => {
        // Server may be exiting to restart right after install
        setInfo((prev) =>
          prev ? { ...prev, status: "restarting", progress_percent: 100 } : prev
        );
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [info?.status, fetchStatus]);

  const handleApplyClick = async () => {
    if (isPlaying && !confirmingPlayback) {
      setConfirmingPlayback(true);
      return;
    }
    setConfirmingPlayback(false);
    setError(null);
    try {
      restartOriginVersionRef.current = info?.current_version ?? null;
      const next = await api.applyHeadlessUpdate();
      setInfo(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!info || !info.supported) {
    return null;
  }

  const isBusy = BUSY_PHASES.has(info.status);
  const canApply = info.enabled && info.writable && info.status === "available";
  const progressLabel =
    info.status === "verifying"
      ? t("updater.verifying")
      : info.status === "installing"
        ? t("updater.installing")
        : info.status === "restarting"
          ? t("updater.restarting")
          : t("updater.downloading", { percent: info.progress_percent });

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <ArrowUpCircle className="h-5 w-5 text-indigo-400" />
            {t("updater.cardTitle")}
            {info.status === "available" && info.latest_version && (
              <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-200 ring-1 ring-indigo-500/40">
                {t("updater.updateAvailableBadge", {
                  version: info.latest_version,
                })}
              </span>
            )}
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            {t("updater.currentVersion", {
              version: info.current_version,
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {confirmingPlayback && !isBusy ? (
            <>
              <button
                type="button"
                onClick={() => void handleApplyClick()}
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
              {canApply && (
                <button
                  type="button"
                  onClick={() => void handleApplyClick()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t("updater.updateAndRestart")}
                </button>
              )}
              <button
                type="button"
                disabled={checking || isBusy}
                onClick={() => void handleCheck(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {checking || info.status === "checking" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {checking || info.status === "checking"
                  ? t("updater.checking")
                  : t("updater.checkButton")}
              </button>
            </>
          )}
        </div>
      </div>

      {confirmingPlayback && !isBusy && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{t("updater.playingConfirmPrompt")}</span>
        </div>
      )}

      {info.status === "available" && info.release_notes && !isBusy && (
        <p className="mt-3 line-clamp-3 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-xs text-slate-300">
          {info.release_notes}
        </p>
      )}

      {isBusy && (
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center gap-2">
            <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-indigo-400 transition-all duration-200"
                style={{ width: `${info.progress_percent}%` }}
              />
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs text-indigo-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {progressLabel}
            </span>
          </div>
          {info.status === "restarting" && (
            <p className="text-xs text-slate-400">{t("updater.restartingHint")}</p>
          )}
        </div>
      )}

      {info.status === "up_to_date" && (
        <div className="mt-3 flex items-center gap-2 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
          <span>{t("updater.upToDate")}</span>
        </div>
      )}

      {!info.enabled && (
        <p className="mt-3 text-xs text-amber-300/90">{t("updater.disabledHint")}</p>
      )}

      {info.enabled && !info.writable && (
        <p className="mt-3 text-xs text-amber-300/90">{t("updater.notWritableHint")}</p>
      )}

      {error && (
        <div className="mt-3 text-xs text-rose-300">
          {t("updater.errorPrefix", { error })}
        </div>
      )}
    </div>
  );
}
