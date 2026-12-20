import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke, isTauri as checkIsTauri } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "upToDate"
  | "downloading"
  | "installing"
  | "error";

interface UpdaterContextValue {
  isTauri: boolean;
  currentVersion: string | null;
  status: UpdateStatus;
  availableUpdate: Update | null;
  downloadProgress: number | null;
  errorMessage: string | null;
  dismissed: boolean;
  checkForUpdates: (manual?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  dismissBanner: () => void;
  reopenBanner: () => void;
}

const UpdaterContext = createContext<UpdaterContextValue | null>(null);

export function UpdaterProvider({
  isDesktopRoute,
  fallbackVersion = null,
  children,
}: {
  isDesktopRoute: boolean;
  fallbackVersion?: string | null;
  children: ReactNode;
}) {
  const isTauri = checkIsTauri();

  const [tauriVersion, setTauriVersion] = useState<string | null>(null);
  const currentVersion = tauriVersion ?? fallbackVersion;
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const startupCheckedRef = useRef(false);
  const updateRef = useRef<Update | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    void getVersion()
      .then((v) => setTauriVersion(v))
      .catch(() => {});
  }, [isTauri]);

  const checkForUpdates = useCallback(
    async (manual = false) => {
      if (!isTauri) return;
      setStatus("checking");
      setErrorMessage(null);
      try {
        const update = await check();
        if (update) {
          updateRef.current = update;
          setAvailableUpdate(update);
          setStatus("available");
          setDismissed(false);
        } else {
          updateRef.current = null;
          setAvailableUpdate(null);
          setStatus(manual ? "upToDate" : "idle");
        }
      } catch (err) {
        if (manual) {
          setStatus("error");
          setErrorMessage(err instanceof Error ? err.message : String(err));
        } else {
          setStatus("idle");
        }
      }
    },
    [isTauri]
  );

  useEffect(() => {
    if (!isTauri || !isDesktopRoute || startupCheckedRef.current) return;
    startupCheckedRef.current = true;
    void checkForUpdates(false);
  }, [isTauri, isDesktopRoute, checkForUpdates]);

  const installUpdate = useCallback(async () => {
    const update = updateRef.current;
    if (!isTauri || !update) return;

    setStatus("downloading");
    setDownloadProgress(0);
    setErrorMessage(null);

    try {
      await invoke("prepare_for_update");

      let totalBytes = 0;
      let downloadedBytes = 0;

      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          setDownloadProgress(0);
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            setDownloadProgress(
              Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
            );
          }
        } else if (event.event === "Finished") {
          setDownloadProgress(100);
          setStatus("installing");
        }
      });

      await invoke("restart_app");
    } catch (err) {
      setStatus("error");
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }, [isTauri]);

  const dismissBanner = useCallback(() => {
    setDismissed(true);
  }, []);

  const reopenBanner = useCallback(() => {
    setDismissed(false);
  }, []);

  const value = useMemo<UpdaterContextValue>(
    () => ({
      isTauri,
      currentVersion,
      status,
      availableUpdate,
      downloadProgress,
      errorMessage,
      dismissed,
      checkForUpdates,
      installUpdate,
      dismissBanner,
      reopenBanner,
    }),
    [
      isTauri,
      currentVersion,
      status,
      availableUpdate,
      downloadProgress,
      errorMessage,
      dismissed,
      checkForUpdates,
      installUpdate,
      dismissBanner,
      reopenBanner,
    ]
  );

  return (
    <UpdaterContext.Provider value={value}>{children}</UpdaterContext.Provider>
  );
}

export function useAppUpdater(): UpdaterContextValue {
  const ctx = useContext(UpdaterContext);
  if (!ctx) {
    throw new Error("useAppUpdater must be used within UpdaterProvider");
  }
  return ctx;
}
