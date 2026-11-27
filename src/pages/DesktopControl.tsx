import { useTranslation } from "react-i18next";
import { QRCodeSVG } from "qrcode.react";
import type { HealthReport, PlaybackSnapshot, QueueItemView } from "../api/types";
import { PlaybackControls } from "../components/PlaybackControls";
import { QueueList } from "../components/QueueList";
import { StageModeControls } from "../components/StageModeControls";

interface Props {
  playback: PlaybackSnapshot;
  queue: QueueItemView[];
  health: HealthReport | null;
}

export function DesktopControl({ playback, queue, health }: Props) {
  const { t } = useTranslation();
  const lanUrl =
    health?.lan_urls[0] ??
    (typeof window !== "undefined" ? window.location.origin : "");

  return (
    <main className="mx-auto grid max-w-6xl gap-6 p-6 md:grid-cols-3">
      <section className="space-y-6 rounded-xl border border-slate-800 bg-slate-900 p-5 md:col-span-2">
        <PlaybackControls
          playback={playback}
          hasQueuedSongs={queue.some((item) => item.status === "queued")}
        />
        <StageModeControls
          stageMode={playback.stage_mode}
          stageDisplayIndex={playback.stage_display_index}
          displays={playback.displays}
          playerOnTop={playback.player_on_top}
          stageOpen={playback.stage_open}
          showDesktopControls={true}
        />
        <div className="border-t border-slate-800 pt-4">
          <QueueList queue={queue} allowReorder={true} />
        </div>
      </section>

      <aside className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900 p-5 text-center">
        <h2 className="text-base font-semibold">{t("desktop.qrTitle")}</h2>
        <div className="my-4 rounded-xl bg-white p-3">
          <QRCodeSVG value={lanUrl} size={172} />
        </div>
        <p className="font-mono text-xs text-indigo-300">{lanUrl}</p>
        <p className="mt-2 text-xs text-slate-400">{t("desktop.qrHint")}</p>
      </aside>
    </main>
  );
}
