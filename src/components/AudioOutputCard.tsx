import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Bluetooth,
  Check,
  ChevronDown,
  ChevronUp,
  Headphones,
  Play,
  RefreshCw,
  Speaker,
  Sparkles,
  Tv,
  Usb,
  Volume2,
} from "lucide-react";
import { api } from "../api/client";
import type { AudioDevice, AudioDeviceKind } from "../api/types";

function DeviceIcon({
  kind,
  className,
}: {
  kind?: AudioDeviceKind;
  className?: string;
}) {
  switch (kind) {
    case "hdmi":
      return <Tv className={className} />;
    case "headphones":
      return <Headphones className={className} />;
    case "usb":
      return <Usb className={className} />;
    case "bluetooth":
      return <Bluetooth className={className} />;
    case "speaker":
      return <Speaker className={className} />;
    default:
      return <Volume2 className={className} />;
  }
}

export function AudioOutputCard() {
  const { t } = useTranslation();
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  const [active, setActive] = useState("");
  const [detected, setDetected] = useState<string | null>(null);
  const [detectedReason, setDetectedReason] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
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
      setDetected(res.detected ?? null);
      setDetectedReason(res.detected_reason ?? null);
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

  const getDeviceTitle = (d: AudioDevice): string => {
    if (d.kind === "headphones") {
      return t("admin.audioDeviceKindHeadphones");
    }
    if (d.label && d.label.trim().length > 0) {
      return d.label;
    }
    return d.description || d.id;
  };

  const getDeviceSubtitle = (d: AudioDevice): string | null => {
    if (d.connected_display) {
      return d.connected_display;
    }
    if (d.kind === "system") {
      return t("admin.audioDeviceKindSystem");
    }
    if (d.detail && d.detail !== getDeviceTitle(d)) {
      return d.detail;
    }
    if (showAdvanced && d.description && d.description !== getDeviceTitle(d)) {
      return d.description;
    }
    return null;
  };

  const handleChange = async (value: string) => {
    if (locked || saving || value === active) return;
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

  const handleTestSound = async (targetOverride?: string) => {
    const key = targetOverride ?? "__header__";
    setTestingId(key);
    setStatusMsg(null);
    try {
      const target = targetOverride ?? (active || detected || undefined);
      await api.testAudioDevice(target);
      setStatusMsg({ kind: "ok", text: t("admin.audioDeviceTestPlayed") });
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingId(null);
    }
  };

  const detectedDevice = detected
    ? devices.find((d) => d.id === detected)
    : undefined;
  const detectedLabel = detectedDevice
    ? getDeviceTitle(detectedDevice)
    : detectedReason || detected;
  const isManualMismatch = Boolean(detected && active && active !== detected);

  const advancedCount = devices.filter((d) => d.is_advanced).length;
  const visibleDevices = devices.filter(
    (d) => showAdvanced || !d.is_advanced || d.id === active
  );
  const isAnyTesting = testingId !== null;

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
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isAnyTesting || loading}
            onClick={() => void handleTestSound()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
          >
            <Play
              className={`h-3.5 w-3.5 ${testingId === "__header__" ? "animate-pulse" : ""}`}
            />
            {testingId === "__header__"
              ? t("admin.audioDeviceTesting")
              : t("admin.audioDeviceTest")}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDevices()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            {t("admin.audioDeviceRedetect")}
          </button>
        </div>
      </div>

      <p className="text-xs text-slate-400">{t("admin.audioDeviceHint")}</p>

      {detected && isManualMismatch && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
            <span>
              {t("admin.audioDeviceDetected", {
                device: detectedLabel,
                reason: detectedReason || "HDMI",
              })}
            </span>
          </span>
          {!locked && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleChange(detected)}
              className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
            >
              {t("admin.audioDeviceUseDetected")}
            </button>
          )}
        </div>
      )}

      <div
        role="radiogroup"
        aria-label={t("admin.audioDeviceLabel")}
        className="space-y-2"
      >
        {/* Auto option */}
        <div
          role="radio"
          aria-checked={active === ""}
          tabIndex={locked || saving ? -1 : 0}
          onClick={() => void handleChange("")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              void handleChange("");
            }
          }}
          className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
            active === ""
              ? "border-indigo-500/60 bg-indigo-500/15 text-slate-100"
              : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:bg-slate-900"
          } ${locked || saving ? "cursor-not-allowed opacity-60" : ""}`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                active === ""
                  ? "bg-indigo-500/25 text-indigo-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-medium">
                  {detectedLabel
                    ? t("admin.audioDeviceAutoDetected", {
                        device: detectedLabel,
                      })
                    : t("admin.audioDeviceAuto")}
                </span>
                {active === "" && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-500/25 px-2 py-0.5 text-[10px] font-semibold text-indigo-200">
                    <Check className="h-2.5 w-2.5" />
                    {t("admin.audioDeviceBadgeActive")}
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-slate-400">
                {detectedLabel
                  ? t("admin.audioDeviceAutoDetectedSubtitle", {
                      device: detectedLabel,
                    })
                  : t("admin.audioDeviceAutoSubtitle")}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isAnyTesting || loading}
            onClick={(e) => {
              e.stopPropagation();
              void handleTestSound(detected || undefined);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-indigo-500/50 hover:bg-indigo-500/20 hover:text-indigo-100 disabled:opacity-50"
          >
            <Play
              className={`h-3 w-3 ${testingId === (detected || "__header__") ? "animate-pulse" : ""}`}
            />
            {t("admin.audioDeviceTestItem")}
          </button>
        </div>

        {/* Device options */}
        {visibleDevices.map((d) => {
          const isActive = active === d.id;
          const isDetected = detected === d.id;
          const subtitle = getDeviceSubtitle(d);
          const isTestingThis = testingId === d.id;

          return (
            <div
              key={d.id}
              role="radio"
              aria-checked={isActive}
              tabIndex={locked || saving ? -1 : 0}
              onClick={() => void handleChange(d.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  void handleChange(d.id);
                }
              }}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                isActive
                  ? "border-indigo-500/60 bg-indigo-500/15 text-slate-100"
                  : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:bg-slate-900"
              } ${locked || saving ? "cursor-not-allowed opacity-60" : ""}`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    isActive
                      ? "bg-indigo-500/25 text-indigo-300"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  <DeviceIcon kind={d.kind} className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium">
                      {getDeviceTitle(d)}
                    </span>
                    {isActive && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-500/25 px-2 py-0.5 text-[10px] font-semibold text-indigo-200">
                        <Check className="h-2.5 w-2.5" />
                        {t("admin.audioDeviceBadgeActive")}
                      </span>
                    )}
                    {isDetected && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        {t("admin.audioDeviceBadgeDetected")}
                      </span>
                    )}
                    {d.connected_display && (
                      <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                        {t("admin.audioDeviceBadgeConnected")}
                      </span>
                    )}
                    {d.is_advanced && (
                      <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-400">
                        {t("admin.audioDeviceBadgeAdvanced")}
                      </span>
                    )}
                  </div>
                  {subtitle && (
                    <p className="truncate text-xs text-slate-400">
                      {subtitle}
                    </p>
                  )}
                  {showAdvanced && (
                    <p className="truncate font-mono text-[11px] text-slate-500">
                      {d.id}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={isAnyTesting || loading}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleTestSound(d.id);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-indigo-500/50 hover:bg-indigo-500/20 hover:text-indigo-100 disabled:opacity-50"
              >
                <Play
                  className={`h-3 w-3 ${isTestingThis ? "animate-pulse" : ""}`}
                />
                {isTestingThis
                  ? t("admin.audioDeviceTesting")
                  : t("admin.audioDeviceTestItem")}
              </button>
            </div>
          );
        })}

        {!loading && devices.length === 0 && (
          <p className="px-1 text-xs text-slate-500">
            {t("admin.audioDeviceNoDevices")}
          </p>
        )}
      </div>

      {advancedCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 transition-colors hover:text-slate-200"
        >
          {showAdvanced ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              {t("admin.audioDeviceHideAdvanced")}
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              {t("admin.audioDeviceShowAdvanced", { count: advancedCount })}
            </>
          )}
        </button>
      )}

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
