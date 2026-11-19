import { useTranslation } from "react-i18next";
import { QRCodeSVG } from "qrcode.react";

export function DesktopControl() {
  const { t } = useTranslation();
  const lanUrl = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <main className="mx-auto grid max-w-6xl gap-6 p-6 md:grid-cols-3">
      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5 md:col-span-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-indigo-400">
          {t("player.nowPlaying")}
        </h2>
        <p className="text-lg text-slate-200">{t("player.idle")}</p>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
          >
            {t("player.play")}
          </button>
          <button
            type="button"
            className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium hover:bg-slate-700"
          >
            {t("player.next")}
          </button>
          <div className="ml-auto flex items-center gap-2">
            <span className="text-sm text-slate-400">
              {t("player.keyShift")}:
            </span>
            <button
              type="button"
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700"
            >
              {t("player.keyDown")}
            </button>
            <span className="min-w-16 text-center text-sm font-semibold">
              {t("player.originalKey")}
            </span>
            <button
              type="button"
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700"
            >
              {t("player.keyUp")}
            </button>
          </div>
        </div>

        <div className="border-t border-slate-800 pt-4">
          <h3 className="text-base font-semibold">{t("queue.title")}</h3>
          <p className="mt-2 text-sm text-slate-400">{t("queue.empty")}</p>
        </div>
      </section>

      <aside className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900 p-5 text-center">
        <h2 className="text-base font-semibold">{t("desktop.qrTitle")}</h2>
        <div className="my-4 rounded-xl bg-white p-3">
          <QRCodeSVG value={lanUrl} size={160} />
        </div>
        <p className="text-xs text-slate-400">{t("desktop.qrHint")}</p>
      </aside>
    </main>
  );
}
