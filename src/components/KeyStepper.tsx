import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";

export const MIN_KEY_SHIFT = -6;
export const MAX_KEY_SHIFT = 6;

export function clampKeyShift(value: number): number {
  return Math.max(MIN_KEY_SHIFT, Math.min(MAX_KEY_SHIFT, Math.round(value)));
}

export function useSongKeyDrafts() {
  const [drafts, setDrafts] = useState<Record<number, number>>({});

  const getKeyDraft = useCallback(
    (songId: number): number | undefined => drafts[songId],
    [drafts]
  );

  const setKeyDraft = useCallback(
    (songId: number, value: number | undefined) => {
      setDrafts((prev) => {
        if (value === undefined) {
          if (!(songId in prev)) return prev;
          const next = { ...prev };
          delete next[songId];
          return next;
        }
        const clamped = clampKeyShift(value);
        if (prev[songId] === clamped) return prev;
        return { ...prev, [songId]: clamped };
      });
    },
    []
  );

  const clearKeyDraft = useCallback((songId: number) => {
    setKeyDraft(songId, undefined);
  }, [setKeyDraft]);

  return { getKeyDraft, setKeyDraft, clearKeyDraft };
}

interface KeyStepperProps {
  value: number | undefined;
  onChange: (next: number | undefined) => void;
  size?: "sm" | "lg";
}

export function KeyStepper({
  value,
  onChange,
  size = "sm",
}: KeyStepperProps) {
  const { t } = useTranslation();
  const displayValue = value ?? 0;
  const isModified = value !== undefined;
  const formatted =
    displayValue > 0 ? `+${displayValue}` : `${displayValue}`;

  const isLg = size === "lg";
  const btnClass = isLg
    ? "flex h-10 w-9 items-center justify-center text-slate-200 hover:bg-slate-700 active:bg-slate-600 disabled:opacity-35 disabled:pointer-events-none"
    : "flex h-7 w-7 items-center justify-center text-slate-300 hover:bg-slate-700 active:bg-slate-600 disabled:opacity-35 disabled:pointer-events-none";
  const valueClass = isLg
    ? "flex h-10 min-w-[40px] items-center justify-center px-1.5 font-mono text-sm font-bold"
    : "flex h-7 min-w-[30px] items-center justify-center px-1 font-mono text-xs font-semibold";
  const iconClass = isLg ? "h-4 w-4" : "h-3 w-3";

  return (
    <div
      role="group"
      aria-label={t("player.keyShift")}
      className={`inline-flex shrink-0 items-center overflow-hidden rounded-lg border ${
        isModified && displayValue !== 0
          ? "border-indigo-400/70 bg-indigo-950/50"
          : isModified
            ? "border-indigo-400/40 bg-slate-800"
            : "border-slate-700 bg-slate-800/80"
      }`}
    >
      <button
        type="button"
        onClick={() => onChange(clampKeyShift(displayValue - 1))}
        disabled={displayValue <= MIN_KEY_SHIFT}
        title={`${t("player.keyShift")} ${t("player.keyDown")}`}
        aria-label={`${t("player.keyShift")} ${t("player.keyDown")}`}
        className={btnClass}
      >
        <Minus className={iconClass} />
      </button>
      <button
        type="button"
        onClick={() => onChange(undefined)}
        disabled={!isModified}
        title={isModified ? t("player.keyReset") : t("player.keyShift")}
        aria-label={
          isModified
            ? `${t("player.keyShift")}: ${formatted} (${t("player.keyReset")})`
            : `${t("player.keyShift")}: ${formatted}`
        }
        className={`${valueClass} border-x border-slate-700/80 ${
          isModified && displayValue !== 0
            ? "text-indigo-200 hover:bg-indigo-900/40"
            : "text-slate-200 hover:bg-slate-700/60 disabled:hover:bg-transparent"
        }`}
      >
        {formatted}
      </button>
      <button
        type="button"
        onClick={() => onChange(clampKeyShift(displayValue + 1))}
        disabled={displayValue >= MAX_KEY_SHIFT}
        title={`${t("player.keyShift")} ${t("player.keyUp")}`}
        aria-label={`${t("player.keyShift")} ${t("player.keyUp")}`}
        className={btnClass}
      >
        <Plus className={iconClass} />
      </button>
    </div>
  );
}
