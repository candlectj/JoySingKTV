import { useTranslation } from "react-i18next";

export function Admin() {
  const { t } = useTranslation();

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-base font-semibold">{t("admin.youtubeTitle")}</h2>
        <div className="mt-3 flex gap-2">
          <input
            type="url"
            placeholder={t("admin.youtubeUrlPlaceholder")}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
          >
            {t("admin.probe")}
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-base font-semibold">{t("admin.healthTitle")}</h2>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-base font-semibold">{t("admin.singersTitle")}</h2>
      </section>
    </main>
  );
}
