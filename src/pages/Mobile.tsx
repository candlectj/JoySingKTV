import { useTranslation } from "react-i18next";

export function Mobile() {
  const { t } = useTranslation();

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-indigo-400">
          {t("player.nowPlaying")}
        </h2>
        <p className="mt-2 text-slate-300">{t("player.idle")}</p>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="text-base font-semibold">{t("library.title")}</h2>
        <input
          type="search"
          placeholder={t("library.searchPlaceholder")}
          className="mt-3 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
        />
        <p className="mt-4 text-sm text-slate-400">{t("library.empty")}</p>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="text-base font-semibold">{t("queue.title")}</h2>
        <p className="mt-2 text-sm text-slate-400">{t("queue.empty")}</p>
      </section>
    </main>
  );
}
