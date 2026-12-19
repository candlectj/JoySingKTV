import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, Volume2 } from "lucide-react";
import { api } from "../api/client";
import type { AudioDevice } from "../api/types";

export function AudioOutputCard() {
  const { t } = useTranslation();
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  const [active, setActive] = useState("");
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const loadDevices = async () => {
    setLoading(true);
    try {
      const res = await api.listAudioDevices();
      setDevices(res.devices);
      setActive(res.active);
      setLocked(res.locked);
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDevices();
  }, []);

  const handleChange = async (value: string) => {
    setActive(value);
    setSaving(true);
    setStatusMsg(null);
    try {
      await api.setAudioDevice(value);
      setStatusMsg({ kind: "ok", text: t("admin.audioDeviceSaved") });
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg md:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Volume2 className="h-4 w-4 text-indigo-400" />
          <h2 className="text-base font-semibold">
            {t("admin.audioDeviceLabel")}
          </h2>
          {locked && (
            <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
              {t("admin.cliOverriddenBadge")}
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadDevices()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("admin.refreshHealth")}
        </button>
      </div>
      <p className="text-xs text-slate-400">{t("admin.audioDeviceHint")}</p>
      <select
        value={active}
        disabled={locked || saving}
        onChange={(e) => void handleChange(e.target.value)}
        aria-label={t("admin.audioDeviceLabel")}
        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
      >
        <option value="">{t("admin.audioDeviceAuto")}</option>
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.description} ({d.id})
          </option>
        ))}
      </select>
      {statusMsg && (
        <p
          className={`text-xs ${
            statusMsg.kind === "ok" ? "text-emerald-400" : "text-rose-400"
          }`}
        >
          {statusMsg.text}
        </p>
      )}
    </div>
  );
}
