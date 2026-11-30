import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, HardDrive, RotateCcw } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

interface StorageInfo {
  base_dir: string;
  default_db_dir: string;
  active_db_dir: string;
  configured_db_dir: string | null;
  default_media_dir: string;
  active_media_dir: string;
  is_debug: boolean;
  restart_required: boolean;
}

interface MediaUpdateResult {
  storage: StorageInfo;
  moved_count: number;
  skipped_count: number;
  failed: string[];
}

export function StoragePathsCard() {
  const { t } = useTranslation();
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [dbDirInput, setDbDirInput] = useState("");
  const [mediaDirInput, setMediaDirInput] = useState("");
  const [copyExistingDb, setCopyExistingDb] = useState(true);
  const [moveExistingMedia, setMoveExistingMedia] = useState(true);
  const [savingDb, setSavingDb] = useState(false);
  const [savingMedia, setSavingMedia] = useState(false);
  const [dbMessage, setDbMessage] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [mediaMessage, setMediaMessage] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    void (async () => {
      try {
        const info = await invoke<StorageInfo>("get_storage_info");
        setStorage(info);
        setDbDirInput(info.configured_db_dir ?? info.active_db_dir);
        setMediaDirInput(info.active_media_dir);
      } catch (err) {
        setDbMessage({
          kind: "err",
          text: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  }, [isTauri]);

  async function browseFolder(currentPath: string): Promise<string | null> {
    const selected = await open({
      directory: true,
      multiple: false,
      defaultPath: currentPath || undefined,
    });
    return typeof selected === "string" ? selected : null;
  }

  async function handleSaveDbDir(newDir: string | null) {
    setSavingDb(true);
    setDbMessage(null);
    try {
      const info = await invoke<StorageInfo>("set_db_dir", {
        newDir,
        copyExisting: copyExistingDb,
      });
      setStorage(info);
      setDbDirInput(info.configured_db_dir ?? info.default_db_dir);
      setDbMessage({
        kind: "ok",
        text: info.restart_required
          ? t("admin.storageDbSavedRestart")
          : t("admin.storageSaved"),
      });
    } catch (err) {
      setDbMessage({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingDb(false);
    }
  }

  async function handleSaveMediaDir(newDir: string | null) {
    setSavingMedia(true);
    setMediaMessage(null);
    try {
      const res = await invoke<MediaUpdateResult>("set_media_dir", {
        newDir,
        moveExisting: moveExistingMedia,
      });
      setStorage(res.storage);
      setMediaDirInput(res.storage.active_media_dir);
      if (res.failed.length > 0) {
        setMediaMessage({
          kind: "err",
          text: t("admin.storageMediaPartial", {
            moved: res.moved_count,
            failed: res.failed.join("; "),
          }),
        });
      } else if (moveExistingMedia && res.moved_count > 0) {
        setMediaMessage({
          kind: "ok",
          text: t("admin.storageMediaMoved", { count: res.moved_count }),
        });
      } else {
        setMediaMessage({
          kind: "ok",
          text: t("admin.storageSaved"),
        });
      }
    } catch (err) {
      setMediaMessage({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingMedia(false);
    }
  }

  if (!isTauri) {
    return (
      <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg md:col-span-2">
        <div className="flex items-center gap-2">
          <HardDrive className="h-4 w-4 text-indigo-400" />
          <h2 className="text-base font-semibold">
            {t("admin.storageTitle")}
          </h2>
        </div>
        <p className="text-xs text-slate-400">
          {t("admin.storageDesktopOnly")}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg md:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <HardDrive className="h-4 w-4 text-indigo-400" />
          <h2 className="text-base font-semibold">{t("admin.storageTitle")}</h2>
        </div>
        {storage?.is_debug && (
          <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
            {t("admin.storageDevModeHint")}
          </span>
        )}
      </div>
      <p className="text-xs text-slate-400">{t("admin.storageHint")}</p>

      {/* Database Folder */}
      <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-slate-200">
            {t("admin.storageDbLabel")}
          </span>
          {storage && (
            <span className="font-mono text-[11px] text-slate-400">
              {t("admin.storageActivePath")}: {storage.active_db_dir}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={dbDirInput}
            onChange={(e) => setDbDirInput(e.target.value)}
            className="min-w-[240px] flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white"
          />
          <button
            type="button"
            onClick={() =>
              void browseFolder(dbDirInput).then((p) => {
                if (p) setDbDirInput(p);
              })
            }
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {t("admin.storageBrowse")}
          </button>
          <button
            type="button"
            disabled={savingDb}
            onClick={() => void handleSaveDbDir(dbDirInput)}
            className="rounded bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {t("library.save")}
          </button>
          <button
            type="button"
            disabled={savingDb}
            onClick={() => void handleSaveDbDir(null)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t("admin.storageResetDefault")}
          </button>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={copyExistingDb}
            onChange={(e) => setCopyExistingDb(e.target.checked)}
            className="accent-indigo-500"
          />
          {t("admin.storageCopyDbCheckbox")}
        </label>
        {dbMessage && (
          <p
            className={`text-xs ${
              dbMessage.kind === "ok" ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {dbMessage.text}
          </p>
        )}
        {storage?.restart_required && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <span>{t("admin.storageRestartBanner")}</span>
            <button
              type="button"
              onClick={() => void invoke("restart_app")}
              className="rounded bg-amber-500 px-3 py-1 font-medium text-slate-950 hover:bg-amber-400"
            >
              {t("admin.storageRestartNow")}
            </button>
          </div>
        )}
      </div>

      {/* Media Folder */}
      <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-slate-200">
            {t("admin.storageMediaLabel")}
          </span>
          {storage && (
            <span className="font-mono text-[11px] text-slate-400">
              {t("admin.storageActivePath")}: {storage.active_media_dir}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={mediaDirInput}
            onChange={(e) => setMediaDirInput(e.target.value)}
            className="min-w-[240px] flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white"
          />
          <button
            type="button"
            onClick={() =>
              void browseFolder(mediaDirInput).then((p) => {
                if (p) setMediaDirInput(p);
              })
            }
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {t("admin.storageBrowse")}
          </button>
          <button
            type="button"
            disabled={savingMedia}
            onClick={() => void handleSaveMediaDir(mediaDirInput)}
            className="rounded bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {savingMedia ? t("admin.storageMoving") : t("library.save")}
          </button>
          <button
            type="button"
            disabled={savingMedia}
            onClick={() => void handleSaveMediaDir(null)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t("admin.storageResetDefault")}
          </button>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={moveExistingMedia}
            onChange={(e) => setMoveExistingMedia(e.target.checked)}
            className="accent-indigo-500"
          />
          {t("admin.storageMoveMediaCheckbox")}
        </label>
        {mediaMessage && (
          <p
            className={`text-xs ${
              mediaMessage.kind === "ok" ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {mediaMessage.text}
          </p>
        )}
      </div>
    </div>
  );
}
