import { useTranslation } from "react-i18next";
import {
  Eye,
  Maximize2,
  Monitor,
  Pin,
  QrCode,
  RotateCw,
  Tv,
} from "lucide-react";
import { api } from "../api/client";
import type { StageDisplay, StageMode } from "../api/types";

interface Props {
  stageMode: StageMode;
  stageDisplayIndex: number | null;
  displays: StageDisplay[];
  playerOnTop: boolean;
  showStageQr?: boolean;
  stageOpen: boolean;
  showDesktopControls?: boolean;
  drmStage?: boolean;
  layout?: "inline" | "popover";
}

const MODES: { id: StageMode; labelKey: string; Icon: typeof Monitor }[] = [
  { id: "windowed", labelKey: "stage.windowed", Icon: Monitor },
  { id: "fullscreen", labelKey: "stage.fullscreen", Icon: Maximize2 },
];

export function StageModeControls({
  stageMode,
  stageDisplayIndex,
  displays,
  playerOnTop,
  showStageQr = true,
  stageOpen,
  showDesktopControls = false,
  drmStage = false,
  layout = "inline",
}: Props) {
  const { t } = useTranslation();

  if (layout === "popover") {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
            {t("stage.label")}
          </span>
          <div className="flex items-center gap-1.5">
            {drmStage && (
              <span className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                {t("stage.drmModeBadge")}
              </span>
            )}
            {!stageOpen && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                {t("stage.closed")}
              </span>
            )}
          </div>
        </div>

        {!drmStage && (
          <div className="grid grid-cols-2 rounded-xl border border-slate-700 bg-slate-950 p-1">
            {MODES.map(({ id, labelKey, Icon }) => {
              const active = stageMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => void api.setStageMode(id)}
                  className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-300 hover:bg-slate-800 hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t(labelKey)}
                </button>
              );
            })}
          </div>
        )}

        {(showDesktopControls || drmStage) && (
          <div className="space-y-2">
            {displays.length > 0 && (
              <label className="flex min-h-[38px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-300">
                <Tv className="h-4 w-4 shrink-0 text-indigo-400" />
                <span className="sr-only">{t("stage.display")}</span>
                <select
                  value={
                    stageDisplayIndex === null ? "" : String(stageDisplayIndex)
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    void api.setStageDisplay(val === "" ? null : Number(val));
                  }}
                  aria-label={t("stage.display")}
                  className="w-full min-w-0 bg-slate-950 text-xs font-semibold text-slate-100 focus:outline-none"
                >
                  <option value="">{t("stage.displayAuto")}</option>
                  {displays.map((d) => (
                    <option key={d.index} value={String(d.index)}>
                      {d.name} ({d.width}×{d.height})
                      {d.is_primary ? ` · ${t("stage.primaryDisplay")}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className={drmStage ? "grid grid-cols-1 gap-2" : "grid grid-cols-2 gap-2"}>
              {!drmStage && (
                <button
                  type="button"
                  onClick={() => void api.setPlayerOnTop(!playerOnTop)}
                  className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    playerOnTop
                      ? "border-indigo-500 bg-indigo-600/20 text-indigo-200 hover:bg-indigo-600/30"
                      : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  <Pin className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{t("stage.keepOnTop")}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void api.setShowStageQr(!showStageQr)}
                aria-pressed={showStageQr}
                className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  showStageQr
                    ? "border-indigo-500 bg-indigo-600/20 text-indigo-200 hover:bg-indigo-600/30"
                    : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                <QrCode className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t("stage.showQr")}</span>
              </button>
            </div>

            {drmStage ? (
              <button
                type="button"
                onClick={() => void api.restartStage()}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700"
              >
                <RotateCw className="h-3.5 w-3.5" />
                {t("stage.restartStage")}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void api.focusStage()}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700"
              >
                <Eye className="h-3.5 w-3.5" />
                {stageOpen ? t("stage.focus") : t("stage.reopen")}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-800/80 pt-4">
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          {t("stage.label")}
        </span>
        {!stageOpen && (
          <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-300">
            {t("stage.closed")}
          </span>
        )}
      </div>

      <div className="inline-flex rounded-xl border border-slate-700 bg-slate-950 p-1">
        {MODES.map(({ id, labelKey, Icon }) => {
          const active = stageMode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => void api.setStageMode(id)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                active
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" />
              {t(labelKey)}
            </button>
          );
        })}
      </div>

      {showDesktopControls && (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {displays.length > 0 && (
            <label className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-300 sm:text-sm">
              <Tv className="h-4 w-4 text-indigo-400" />
              <span className="sr-only">{t("stage.display")}</span>
              <select
                value={
                  stageDisplayIndex === null ? "" : String(stageDisplayIndex)
                }
                onChange={(e) => {
                  const val = e.target.value;
                  void api.setStageDisplay(val === "" ? null : Number(val));
                }}
                aria-label={t("stage.display")}
                className="bg-slate-950 text-xs font-semibold text-slate-100 focus:outline-none sm:text-sm"
              >
                <option value="">{t("stage.displayAuto")}</option>
                {displays.map((d) => (
                  <option key={d.index} value={String(d.index)}>
                    {d.name} ({d.width}×{d.height})
                    {d.is_primary ? ` · ${t("stage.primaryDisplay")}` : ""}
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            onClick={() => void api.setPlayerOnTop(!playerOnTop)}
            className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border px-4 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
              playerOnTop
                ? "border-indigo-500 bg-indigo-600/20 text-indigo-200 hover:bg-indigo-600/30"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            <Pin className="h-4 w-4" />
            {t("stage.keepOnTop")}
          </button>

          <button
            type="button"
            onClick={() => void api.setShowStageQr(!showStageQr)}
            aria-pressed={showStageQr}
            className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border px-4 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
              showStageQr
                ? "border-indigo-500 bg-indigo-600/20 text-indigo-200 hover:bg-indigo-600/30"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            <QrCode className="h-4 w-4" />
            {t("stage.showQr")}
          </button>

          <button
            type="button"
            onClick={() => void api.focusStage()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700 sm:text-sm"
          >
            <Eye className="h-4 w-4" />
            {stageOpen ? t("stage.focus") : t("stage.reopen")}
          </button>
        </div>
      )}
    </div>
  );
}
