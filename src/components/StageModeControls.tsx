import { useTranslation } from "react-i18next";
import { Eye, Maximize2, Monitor, Pin } from "lucide-react";
import { api } from "../api/client";
import type { StageMode } from "../api/types";

interface Props {
  stageMode: StageMode;
  playerOnTop: boolean;
  stageOpen: boolean;
  showDesktopControls?: boolean;
}

const MODES: { id: StageMode; labelKey: string; Icon: typeof Monitor }[] = [
  { id: "windowed", labelKey: "stage.windowed", Icon: Monitor },
  { id: "fullscreen", labelKey: "stage.fullscreen", Icon: Maximize2 },
];

export function StageModeControls({
  stageMode,
  playerOnTop,
  stageOpen,
  showDesktopControls = false,
}: Props) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
      <span className="text-xs font-medium text-slate-400">
        {t("stage.label")}:
      </span>
      {!stageOpen && (
        <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
          {t("stage.closed")}
        </span>
      )}
      <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
        {MODES.map(({ id, labelKey, Icon }) => {
          const active = stageMode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => void api.setStageMode(id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                active
                  ? "bg-indigo-600 text-white"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t(labelKey)}
            </button>
          );
        })}
      </div>

      {showDesktopControls && (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void api.setPlayerOnTop(!playerOnTop)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
              playerOnTop
                ? "border-indigo-500 bg-indigo-600/20 text-indigo-200 hover:bg-indigo-600/30"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            <Pin className="h-3.5 w-3.5" />
            {t("stage.keepOnTop")}
          </button>

          <button
            type="button"
            onClick={() => void api.focusStage()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-100 hover:bg-slate-700"
          >
            <Eye className="h-3.5 w-3.5" />
            {stageOpen ? t("stage.focus") : t("stage.reopen")}
          </button>
        </div>
      )}
    </div>
  );
}
