import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUp,
  Clock,
  Disc3,
  Mic2,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import type { PlaybackSnapshot, QueueItemView, Song } from "../api/types";
import {
  computeQueueWaitEstimates,
  formatWaitEstimate,
} from "../utils/queueDiscovery";
import { formatKeyDisplay } from "./PlaybackControls";

interface Props {
  queue: QueueItemView[];
  playback?: PlaybackSnapshot;
  songs?: Song[];
  activeSingerName?: string;
  allowReorder?: boolean;
  compact?: boolean;
}

export function QueueList({
  queue,
  playback,
  songs = [],
  activeSingerName = "",
  allowReorder = true,
  compact = false,
}: Props) {
  const { t } = useTranslation();
  const upcoming = queue.filter((item) => item.status === "queued");
  const normalizedActiveSinger = activeSingerName.trim().toLowerCase();

  const waitEstimates = playback
    ? computeQueueWaitEstimates(playback, queue, songs)
    : null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3
          className={
            compact ? "text-sm font-semibold" : "text-base font-bold text-white"
          }
        >
          {t("queue.title")}{" "}
          <span className="ml-1 rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-indigo-300">
            {upcoming.length}
          </span>
        </h3>
      </div>
      {upcoming.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-6 text-center text-sm text-slate-400">
          {t("queue.empty")}
        </div>
      ) : (
        <ul className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/60">
          {upcoming.map((item, idx) => {
            const isMine =
              normalizedActiveSinger.length > 0 &&
              item.singer_name.trim().toLowerCase() === normalizedActiveSinger;
            const waitSec = waitEstimates?.get(item.id);

            return (
              <li
                key={item.id}
                className={`flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 ${
                  isMine ? "bg-indigo-950/35" : ""
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs font-bold text-indigo-300">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-bold text-white">
                        {item.song_title}
                      </p>
                      {isMine && (
                        <span className="shrink-0 rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                          {t("queue.mySong")}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                      <span className="inline-flex items-center gap-1 font-medium text-indigo-300">
                        <Mic2 className="h-3 w-3" />
                        {item.singer_name}
                      </span>
                      {item.song_artist && (
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <Disc3 className="h-3 w-3" />
                          {item.song_artist}
                        </span>
                      )}
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-300">
                        {formatKeyDisplay(
                          item.key_shift,
                          t("player.originalKey")
                        )}
                      </span>
                      {waitSec !== undefined && (
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <Clock className="h-3 w-3" />
                          {formatWaitEstimate(waitSec, t)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                {allowReorder && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void api.moveQueueItem(item.id, "top")}
                      disabled={idx === 0}
                      title={t("queue.cutInLine")}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 text-xs font-semibold text-indigo-300 hover:bg-slate-700 disabled:opacity-35"
                    >
                      <ChevronsUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.moveQueueItem(item.id, "up")}
                      disabled={idx === 0}
                      title={t("queue.moveUp")}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-35"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.moveQueueItem(item.id, "down")}
                      disabled={idx === upcoming.length - 1}
                      title={t("queue.moveDown")}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-35"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.removeQueueItem(item.id)}
                      title={t("queue.remove")}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-950/30 text-rose-400 hover:bg-rose-900/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
