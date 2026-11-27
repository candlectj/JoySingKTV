import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, ChevronsUp, Clock, Trash2 } from "lucide-react";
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
      <h3 className={compact ? "text-sm font-semibold" : "text-base font-semibold"}>
        {t("queue.title")} ({upcoming.length})
      </h3>
      {upcoming.length === 0 ? (
        <p className="text-sm text-slate-400">{t("queue.empty")}</p>
      ) : (
        <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/50">
          {upcoming.map((item, idx) => {
            const isMine =
              normalizedActiveSinger.length > 0 &&
              item.singer_name.trim().toLowerCase() === normalizedActiveSinger;
            const waitSec = waitEstimates?.get(item.id);

            return (
              <li
                key={item.id}
                className={`flex items-center justify-between gap-3 px-3 py-2.5 ${
                  isMine ? "bg-indigo-950/35" : ""
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-medium text-white">
                      {idx + 1}. {item.song_title}
                    </p>
                    {isMine && (
                      <span className="shrink-0 rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                        {t("queue.mySong")}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                    <span className="truncate">
                      {item.singer_name} ·{" "}
                      {formatKeyDisplay(item.key_shift, t("player.originalKey"))}
                    </span>
                    {waitSec !== undefined && (
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <Clock className="h-3 w-3" />
                        {formatWaitEstimate(waitSec, t)}
                      </span>
                    )}
                  </div>
                </div>
                {allowReorder && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void api.moveQueueItem(item.id, "top")}
                      title={t("queue.cutInLine")}
                      className="rounded border border-slate-700 bg-slate-800 p-1 text-indigo-300 hover:bg-slate-700"
                    >
                      <ChevronsUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.moveQueueItem(item.id, "up")}
                      title={t("queue.moveUp")}
                      className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.moveQueueItem(item.id, "down")}
                      title={t("queue.moveDown")}
                      className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.removeQueueItem(item.id)}
                      title={t("queue.remove")}
                      className="rounded border border-slate-700 bg-slate-800 p-1 text-rose-400 hover:bg-slate-700"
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
