import {
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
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

function formatShortVersion(name: string, version: string | null): string | null {
  if (!version) return null;
  const trimmed = version.trim();
  if (!trimmed) return null;
  if (name === "mpv") {
    const token = trimmed.replace(/^mpv\s+/i, "").split(/\s+/)[0] ?? trimmed;
    return token.replace(/-\d+-g[0-9a-f]+$/i, "");
  }
  if (name === "ffmpeg") {
    const token =
      trimmed.replace(/^ffmpeg\s+version\s+/i, "").split(/\s+/)[0] ?? trimmed;
    const nMatch = token.match(/^(N-\d+)/i);
    return nMatch ? nMatch[1] : token;
  }
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

interface PackageRowProps {
  name: string;
  description: string;
  available: boolean;
  needsRubberband?: boolean;
  rubberbandSupported?: boolean;
  version: string | null;
  detail: string | null;
  progress?: InstallPackageProgress;
}

function PackageRow({
  name,
  description,
  available,
  needsRubberband,
  rubberbandSupported,
  version,
  detail,
  progress,
}: PackageRowProps) {
  const { t } = useTranslation();
  const isReady = available && !needsRubberband;
  const shortVersion = formatShortVersion(name, version);
  const fullDetail = detail || version;

  const renderStatusBadge = () => {
    if (progress) {
      switch (progress.status) {
        case "pending":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-300">
              {t("setup.statusPending")}
            </span>
          );
        case "downloading":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("setup.statusDownloading", {
                percent: Math.round(progress.percent),
              })}
            </span>
          );
        case "extracting":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("setup.statusExtracting")}
            </span>
          );
        case "installed":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {t("setup.statusInstalled")}
            </span>
          );
        case "failed":
          return (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-medium text-rose-300">
              <XCircle className="h-3.5 w-3.5" />
              {t("setup.statusFailed")}
            </span>
          );
      }
    }

    if (isReady) {
      return (
        <span
          title={fullDetail ?? undefined}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{t("admin.ok")}</span>
          {shortVersion && (
            <span className="truncate font-mono text-[11px] text-emerald-200/90">
              {shortVersion}
            </span>
          )}
        </span>
      );
    }

    if (needsRubberband) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/30">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{t("admin.needsRubberband")}</span>
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/30">
        <XCircle className="h-3.5 w-3.5 shrink-0" />
        <span>{t("admin.missing")}</span>
      </span>
    );
  };

  return (
    <div className="flex flex-col justify-between gap-2.5 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/70 p-4 transition-colors hover:border-slate-700/80">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                isReady
                  ? "bg-emerald-400 shadow-sm shadow-emerald-400/50"
                  : needsRubberband
                  ? "bg-amber-400"
                  : "bg-rose-400"
              }`}
            />
            <span className="font-mono text-sm font-bold text-white">
              {name}
            </span>
          </div>
          <div className="max-w-full">{renderStatusBadge()}</div>
        </div>

        <p className="text-xs leading-relaxed text-slate-400">{description}</p>
      </div>

      <div className="space-y-1.5">
        {name === "mpv" && available && (
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                rubberbandSupported
                  ? "bg-indigo-500/15 text-indigo-300"
                  : "bg-amber-500/15 text-amber-300"
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              {rubberbandSupported
                ? t("admin.rubberbandReady")
                : t("admin.rubberbandMissing")}
            </span>
          </div>
        )}

        {fullDetail && fullDetail !== shortVersion && (
          <p
            title={fullDetail}
            className="truncate font-mono text-[11px] text-slate-500"
          >
            {fullDetail}
          </p>
        )}

        {progress &&
          (progress.status === "downloading" ||
            progress.status === "extracting") && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-indigo-500 transition-all duration-200"
                style={{
                  width: `${Math.min(100, Math.max(4, progress.percent))}%`,
                }}
              />
            </div>
          )}

        {progress?.status === "failed" && progress.error && (
          <p className="text-xs text-rose-400">{progress.error}</p>
        )}
      </div>
    </div>
  );
}

interface DependencyInstallerActionsProps {
  health: HealthReport;
  installState: DependencyInstallState;
  layout?: "stack" | "grid";
}

export function DependencyInstallerList({
  health,
  installState,
  layout = "stack",
}: DependencyInstallerActionsProps) {
  const { t } = useTranslation();
  const findProgress = (name: string) =>
    installState.packages.find((p) => p.name === name);

  return (
    <div
      className={
        layout === "grid"
          ? "grid gap-3 md:grid-cols-3"
          : "space-y-2.5"
      }
    >
      <PackageRow
        name="mpv"
        description={t("setup.mpvDesc")}
        available={health.mpv.available}
        needsRubberband={health.mpv.available && !health.rubberband_supported}
        rubberbandSupported={health.rubberband_supported}
        version={health.mpv.version}
        detail={health.mpv.detail}
        progress={findProgress("mpv")}
      />
      <PackageRow
        name="yt-dlp"
        description={t("setup.ytdlpDesc")}
        available={health.yt_dlp.available}
        version={health.yt_dlp.version}
        detail={health.yt_dlp.detail}
        progress={findProgress("yt-dlp")}
      />
      <PackageRow
        name="ffmpeg"
        description={t("setup.ffmpegDesc")}
        available={health.ffmpeg.available}
        version={health.ffmpeg.version}
        detail={health.ffmpeg.detail}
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
      className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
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
              className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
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
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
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
