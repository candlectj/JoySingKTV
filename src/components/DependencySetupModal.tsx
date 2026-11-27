import { CheckCircle2, Download, Loader2, RefreshCw, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import type {
  DependencyInstallState,
  HealthReport,
  InstallPackageProgress,
} from "../api/types";

export function isHealthComplete(health: HealthReport | null): boolean {
  if (!health) return true;
  return (
    health.mpv.available &&
    health.rubberband_supported &&
    health.yt_dlp.available &&
    health.ffmpeg.available
  );
}

interface PackageRowProps {
  name: string;
  description: string;
  available: boolean;
  needsRubberband?: boolean;
  version: string | null;
  progress?: InstallPackageProgress;
}

function PackageRow({
  name,
  description,
  available,
  needsRubberband,
  version,
  progress,
}: PackageRowProps) {
  const { t } = useTranslation();
  const isReady = available && !needsRubberband;

  const renderStatusBadge = () => {
    if (progress) {
      switch (progress.status) {
        case "pending":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
              {t("setup.statusPending")}
            </span>
          );
        case "downloading":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs text-indigo-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("setup.statusDownloading", {
                percent: Math.round(progress.percent),
              })}
            </span>
          );
        case "extracting":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs text-indigo-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("setup.statusExtracting")}
            </span>
          );
        case "installed":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {t("setup.statusInstalled")}
            </span>
          );
        case "failed":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs text-rose-300">
              <XCircle className="h-3.5 w-3.5" />
              {t("setup.statusFailed")}
            </span>
          );
      }
    }

    if (isReady) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {t("admin.ok")}
          {version ? ` (${version})` : ""}
        </span>
      );
    }

    if (needsRubberband) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs text-amber-300">
          <XCircle className="h-3.5 w-3.5" />
          {t("admin.needsRubberband")}
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs text-rose-300">
        <XCircle className="h-3.5 w-3.5" />
        {t("admin.missing")}
      </span>
    );
  };

  return (
    <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium text-slate-100">{name}</div>
          <div className="text-xs text-slate-400">{description}</div>
        </div>
        <div className="shrink-0">{renderStatusBadge()}</div>
      </div>

      {progress &&
        (progress.status === "downloading" ||
          progress.status === "extracting") && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full bg-indigo-500 transition-all duration-200"
              style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
            />
          </div>
        )}

      {progress?.status === "failed" && progress.error && (
        <p className="text-xs text-rose-400">{progress.error}</p>
      )}
    </div>
  );
}

interface DependencyInstallerActionsProps {
  health: HealthReport;
  installState: DependencyInstallState;
  compact?: boolean;
}

export function DependencyInstallerList({
  health,
  installState,
}: DependencyInstallerActionsProps) {
  const { t } = useTranslation();
  const findProgress = (name: string) =>
    installState.packages.find((p) => p.name === name);

  return (
    <div className="space-y-2.5">
      <PackageRow
        name="mpv"
        description={t("setup.mpvDesc")}
        available={health.mpv.available}
        needsRubberband={health.mpv.available && !health.rubberband_supported}
        version={health.mpv.version}
        progress={findProgress("mpv")}
      />
      <PackageRow
        name="yt-dlp"
        description={t("setup.ytdlpDesc")}
        available={health.yt_dlp.available}
        version={health.yt_dlp.version}
        progress={findProgress("yt-dlp")}
      />
      <PackageRow
        name="ffmpeg"
        description={t("setup.ffmpegDesc")}
        available={health.ffmpeg.available}
        version={health.ffmpeg.version}
        progress={findProgress("ffmpeg")}
      />
    </div>
  );
}

export function InstallMissingButton({
  health,
  installState,
}: {
  health: HealthReport;
  installState: DependencyInstallState;
}) {
  const { t } = useTranslation();
  const failedPackages = installState.packages
    .filter((p) => p.status === "failed")
    .map((p) => p.name);
  const allReady = isHealthComplete(health);

  if (allReady && !installState.in_progress) {
    return null;
  }

  const handleClick = () => {
    if (failedPackages.length > 0) {
      void api.installDependencies(failedPackages);
    } else {
      void api.installDependencies();
    }
  };

  return (
    <button
      type="button"
      disabled={installState.in_progress}
      onClick={handleClick}
      className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {installState.in_progress ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("admin.installing")}
        </>
      ) : failedPackages.length > 0 ? (
        <>
          <RefreshCw className="h-4 w-4" />
          {t("admin.retryFailed")}
        </>
      ) : (
        <>
          <Download className="h-4 w-4" />
          {t("admin.installMissing")}
        </>
      )}
    </button>
  );
}

interface DependencySetupModalProps {
  health: HealthReport | null;
  installState: DependencyInstallState;
  dismissed: boolean;
  onDismiss: () => void;
}

export function DependencySetupModal({
  health,
  installState,
  dismissed,
  onDismiss,
}: DependencySetupModalProps) {
  const { t } = useTranslation();

  if (!health || dismissed) return null;

  const allReady = isHealthComplete(health);
  const hasInstallActivity =
    installState.in_progress || installState.packages.length > 0;

  if (allReady && !hasInstallActivity) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="setup-modal-title"
    >
      <div className="w-full max-w-lg space-y-5 rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="space-y-1">
          <h2
            id="setup-modal-title"
            className="text-lg font-semibold text-white"
          >
            {allReady ? t("setup.allReadyTitle") : t("setup.title")}
          </h2>
          <p className="text-sm text-slate-400">
            {allReady ? t("setup.allReadySubtitle") : t("setup.subtitle")}
          </p>
        </div>

        <DependencyInstallerList health={health} installState={installState} />

        <div className="flex items-center justify-end gap-3 pt-1">
          {!allReady && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              {installState.in_progress
                ? t("setup.hide")
                : t("setup.skipForNow")}
            </button>
          )}

          {allReady ? (
            <button
              type="button"
              onClick={onDismiss}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              <CheckCircle2 className="h-4 w-4" />
              {t("setup.done")}
            </button>
          ) : (
            <InstallMissingButton health={health} installState={installState} />
          )}
        </div>
      </div>
    </div>
  );
}
