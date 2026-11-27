import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Zap } from "lucide-react";
import { api } from "../api/client";
import type { PlaybackSnapshot, QueueItemView, Singer, Song } from "../api/types";
import { PlaybackControls } from "../components/PlaybackControls";
import { QueueList } from "../components/QueueList";
import { StageModeControls } from "../components/StageModeControls";

interface Props {
  playback: PlaybackSnapshot;
  queue: QueueItemView[];
  songs: Song[];
  singers: Singer[];
}

const SINGER_STORAGE_KEY = "project-ktv-singer";

export function Mobile({ playback, queue, songs, singers }: Props) {
  const { t } = useTranslation();
  const [singerName, setSingerName] = useState(
    () => window.localStorage.getItem(SINGER_STORAGE_KEY) ?? ""
  );
  const [search, setSearch] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredSongs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter(
      (s) =>
        s.title.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q)
    );
  }, [songs, search]);

  const handleSingerChange = (name: string) => {
    setSingerName(name);
    setErrorMsg(null);
    window.localStorage.setItem(SINGER_STORAGE_KEY, name);
  };

  const handleQueue = async (songId: number, insertNext: boolean) => {
    const trimmed = singerName.trim();
    if (!trimmed) {
      setErrorMsg(t("queue.singerRequired"));
      return;
    }
    setErrorMsg(null);
    try {
      await api.enqueue({
        song_id: songId,
        singer_name: trimmed,
        insert_next: insertNext,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <main className="mx-auto max-w-2xl space-y-5 p-4">
      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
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
          showDesktopControls={false}
        />
      </section>

      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <label className="block text-sm font-semibold text-slate-200">
          {t("queue.singerLabel")}
          <input
            type="text"
            list="singer-suggestions"
            value={singerName}
            onChange={(e) => handleSingerChange(e.target.value)}
            placeholder={t("queue.singerPlaceholder")}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-normal text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <datalist id="singer-suggestions">
            {singers.map((sg) => (
              <option key={sg.id} value={sg.name} />
            ))}
          </datalist>
        </label>
        {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="text-base font-semibold">{t("library.title")}</h2>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("library.searchPlaceholder")}
          className="mt-3 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
        />

        {filteredSongs.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">{t("library.empty")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-800">
            {filteredSongs.map((song) => (
              <li
                key={song.id}
                className="flex items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">
                    {song.title}
                  </p>
                  <p className="truncate text-xs text-slate-400">
                    {song.artist} ·{" "}
                    {t("library.plays", { count: song.play_count })}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleQueue(song.id, false)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t("queue.addSong")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQueue(song.id, true)}
                    title={t("queue.cutInLine")}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-slate-700"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    {t("queue.cutInLine")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <QueueList queue={queue} allowReorder={true} />
      </section>
    </main>
  );
}
