import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke, isTauri as checkIsTauri } from "@tauri-apps/api/core";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Mic2,
  MonitorPlay,
  Music2,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Tv,
  Users,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import type {
  ArtistSummary,
  CustomMetadataField,
  DependencyInstallState,
  HealthReport,
  PlaybackSnapshot,
  PlayHistoryEntry,
  RuntimeCapabilities,
  Singer,
  Song,
} from "../api/types";
import {
  DEFAULT_CUSTOM_METADATA_FIELDS,
  parseAiMetadataSchema,
} from "../utils/songMetadata";
import {
  DependencyInstallerList,
  InstallMissingButton,
  isHealthComplete,
} from "../components/DependencySetupModal";
import { AudioOutputCard } from "../components/AudioOutputCard";
import { SongLibraryManager } from "../components/SongLibraryManager";
import { StageModeControls } from "../components/StageModeControls";
import { StoragePathsCard } from "../components/StoragePathsCard";
import { AppUpdateCard } from "../components/UpdateNotification";
import { HeadlessUpdateCard } from "../components/HeadlessUpdateCard";
import { AiLogsPanel } from "../components/AiLogsPanel";

type AdminTab = "settings" | "library" | "singers" | "ai_logs";

interface AiVendorPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModels: string[];
}

const DEFAULT_AI_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_AI_MODEL = "google/gemini-2.5-flash";
const DEFAULT_STT_MODEL = "openai/whisper-large-v3-turbo";
const DEFAULT_SEARCH_FILTERS = ["Karaoke", "KTV", "Instrumental", "伴奏"];
const DEFAULT_ACTIVE_FILTERS = ["Karaoke"];

function parseStringArraySetting(
  raw: string | undefined,
  fallback: string[]
): string[] {
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    const cleaned = parsed
      .filter((item): item is string => typeof item === "string")
      .map((s) => s.trim())
      .filter(Boolean);
    return Array.from(new Set(cleaned));
  } catch {
    return fallback;
  }
}

const STT_MODELS: string[] = [
  "openai/whisper-large-v3-turbo",
  "whisper-1",
  "gpt-4o-mini-transcribe",
  "gpt-4o-transcribe",
  "whisper-large-v3",
  "whisper-large-v3-turbo",
];

const AI_VENDORS: AiVendorPreset[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModels: [
      "google/gemini-2.5-flash",
      "openai/gpt-4.1-mini",
      "anthropic/claude-sonnet-4",
      "deepseek/deepseek-chat-v3-0324",
      "z-ai/glm-flash-latest",
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModels: ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModels: ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModels: ["deepseek-chat"],
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  },
  {
    id: "ollama",
    label: "Ollama (Local)",
    baseUrl: "http://localhost:11434/v1",
    defaultModels: ["llama3.2", "qwen2.5:7b"],
  },
];

function inferVendorFromUrl(url: string): string {
  const normalized = url.trim().replace(/\/+$/, "").toLowerCase();
  if (!normalized) return "openrouter";
  const match = AI_VENDORS.find(
    (v) => v.baseUrl.toLowerCase() === normalized
  );
  return match ? match.id : "custom";
}

interface Props {
  singers: Singer[];
  songs: Song[];
  artists: ArtistSummary[];
  playback: PlaybackSnapshot;
  singerName: string;
  health: HealthReport | null;
  runtime?: RuntimeCapabilities | null;
  installState: DependencyInstallState;
  settings: Record<string, string>;
  aiLogsVersion: number;
  onRefreshHealth: () => Promise<void>;
}

export function Admin({
  singers,
  songs,
  artists,
  playback,
  singerName,
  health,
  runtime,
  installState,
  settings,
  aiLogsVersion,
  onRefreshHealth,
}: Props) {
  const { t } = useTranslation();
  const isTauri = checkIsTauri();
  const canPowerControl = isTauri || Boolean(runtime?.allow_power_control);
  const [headlessUpdateVersion, setHeadlessUpdateVersion] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>("settings");
  const [powerConfirm, setPowerConfirm] = useState<
    "shutdown" | "restart" | null
  >(null);
  const [powerBusy, setPowerBusy] = useState(false);
  const [powerError, setPowerError] = useState<string | null>(null);

  // Performers & history
  const [selectedSinger, setSelectedSinger] = useState<Singer | null>(null);
  const [history, setHistory] = useState<PlayHistoryEntry[]>([]);

  // AI settings form
  const [aiVendor, setAiVendor] = useState<string>(
    () =>
      settings.ai_provider ||
      inferVendorFromUrl(settings.ai_base_url || DEFAULT_AI_BASE_URL)
  );
  const [aiBaseUrl, setAiBaseUrl] = useState(
    settings.ai_base_url?.trim() || DEFAULT_AI_BASE_URL
  );
  const [aiApiKey, setAiApiKey] = useState(settings.ai_api_key ?? "");
  const [showApiKey, setShowApiKey] = useState(false);
  const [aiModel, setAiModel] = useState(
    settings.ai_model?.trim() || DEFAULT_AI_MODEL
  );
  const [aiSttModel, setAiSttModel] = useState(
    settings.ai_stt_model?.trim() || DEFAULT_STT_MODEL
  );
  const [aiSttBaseUrl, setAiSttBaseUrl] = useState(
    settings.ai_stt_base_url ?? ""
  );
  const [aiSttApiKey, setAiSttApiKey] = useState(
    settings.ai_stt_api_key ?? ""
  );
  const [showAiSchema, setShowAiSchema] = useState(false);

  // YouTube search filters
  const [searchFilters, setSearchFilters] = useState<string[]>(() =>
    parseStringArraySetting(settings.yt_search_filters, DEFAULT_SEARCH_FILTERS)
  );
  const [activeFilters, setActiveFilters] = useState<string[]>(() =>
    parseStringArraySetting(settings.yt_active_filters, DEFAULT_ACTIVE_FILTERS)
  );
  const [addingFilter, setAddingFilter] = useState(false);
  const [newFilterInput, setNewFilterInput] = useState("");

  useEffect(() => {
    setSearchFilters(
      parseStringArraySetting(
        settings.yt_search_filters,
        DEFAULT_SEARCH_FILTERS
      )
    );
  }, [settings.yt_search_filters]);

  useEffect(() => {
    setActiveFilters(
      parseStringArraySetting(
        settings.yt_active_filters,
        DEFAULT_ACTIVE_FILTERS
      )
    );
  }, [settings.yt_active_filters]);

  const persistFilters = (nextFilters: string[], nextActive: string[]) => {
    setSearchFilters(nextFilters);
    setActiveFilters(nextActive);
    void api.updateSettings({
      yt_search_filters: JSON.stringify(nextFilters),
      yt_active_filters: JSON.stringify(nextActive),
    });
  };

  const toggleSearchFilter = (filter: string) => {
    const nextActive = activeFilters.includes(filter)
      ? activeFilters.filter((f) => f !== filter)
      : [...activeFilters, filter];
    setActiveFilters(nextActive);
    void api.updateSettings({
      yt_active_filters: JSON.stringify(nextActive),
    });
  };

  const handleAddFilter = () => {
    const trimmed = newFilterInput.trim();
    if (!trimmed) return;
    const nextFilters = searchFilters.includes(trimmed)
      ? searchFilters
      : [...searchFilters, trimmed];
    const nextActive = activeFilters.includes(trimmed)
      ? activeFilters
      : [...activeFilters, trimmed];
    persistFilters(nextFilters, nextActive);
    setNewFilterInput("");
    setAddingFilter(false);
  };

  const handleRemoveFilter = (filter: string) => {
    const nextFilters = searchFilters.filter((f) => f !== filter);
    const nextActive = activeFilters.filter((f) => f !== filter);
    persistFilters(nextFilters, nextActive);
  };
  const [aiSchema, setAiSchema] = useState<CustomMetadataField[]>(() =>
    parseAiMetadataSchema(settings.ai_metadata_schema)
  );
  const [aiSaved, setAiSaved] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    const url = settings.ai_base_url?.trim() || DEFAULT_AI_BASE_URL;
    setAiBaseUrl(url);
    setAiApiKey(settings.ai_api_key ?? "");
    setAiModel(settings.ai_model?.trim() || DEFAULT_AI_MODEL);
    setAiSttModel(settings.ai_stt_model?.trim() || DEFAULT_STT_MODEL);
    setAiSttBaseUrl(settings.ai_stt_base_url ?? "");
    setAiSttApiKey(settings.ai_stt_api_key ?? "");
    setAiVendor(
      settings.ai_provider ||
        (url.trim() ? inferVendorFromUrl(url) : "openrouter")
    );
    setAiSchema(parseAiMetadataSchema(settings.ai_metadata_schema));
  }, [
    settings.ai_provider,
    settings.ai_base_url,
    settings.ai_api_key,
    settings.ai_model,
    settings.ai_stt_model,
    settings.ai_stt_base_url,
    settings.ai_stt_api_key,
    settings.ai_metadata_schema,
  ]);

  const isAiConfigured = Boolean(
    settings.ai_base_url?.trim() && settings.ai_model?.trim()
  );

  const selectedVendorPreset =
    AI_VENDORS.find((v) => v.id === aiVendor) ?? null;

  const handleSelectVendor = (vendorId: string) => {
    setAiVendor(vendorId);
    setAiTestResult(null);
    if (vendorId === "custom") {
      return;
    }
    const preset = AI_VENDORS.find((v) => v.id === vendorId);
    if (preset) {
      setAiBaseUrl(preset.baseUrl);
      if (!aiModel.trim() && preset.defaultModels.length > 0) {
        setAiModel(preset.defaultModels[0]);
      }
    }
  };

  const handleBaseUrlChange = (value: string) => {
    setAiBaseUrl(value);
    setAiTestResult(null);
    const trimmed = value.trim().replace(/\/+$/, "").toLowerCase();
    const matched = AI_VENDORS.find(
      (v) => v.baseUrl.toLowerCase() === trimmed
    );
    setAiVendor(matched ? matched.id : "custom");
  };

  const handleSelectSinger = async (singer: Singer) => {
    setSelectedSinger(singer);
    const rows = await api.getSingerHistory(singer.id);
    setHistory(rows);
  };

  const handleSaveAiSettings = async () => {
    const cleanSchema = aiSchema
      .map((f) => ({
        key: f.key.trim().replace(/\s+/g, "_"),
        label: f.label.trim(),
        description: f.description.trim(),
      }))
      .filter(
        (f) =>
          f.key.length > 0 &&
          !["title", "artist", "language"].includes(f.key.toLowerCase())
      );
    setAiSchema(cleanSchema);
    await api.updateSettings({
      ai_provider: aiVendor,
      ai_base_url: aiBaseUrl.trim(),
      ai_api_key: aiApiKey.trim(),
      ai_model: aiModel.trim(),
      ai_stt_model: aiSttModel.trim(),
      ai_stt_base_url: aiSttBaseUrl.trim(),
      ai_stt_api_key: aiSttApiKey.trim(),
      ai_metadata_schema: JSON.stringify(cleanSchema),
    });
    setAiSaved(true);
    window.setTimeout(() => setAiSaved(false), 2200);
  };

  const handleAddSchemaField = () => {
    setAiSchema((prev) => [
      ...prev,
      { key: "", label: "", description: "" },
    ]);
  };

  const handleUpdateSchemaField = (
    index: number,
    patch: Partial<CustomMetadataField>
  ) => {
    setAiSchema((prev) =>
      prev.map((item, i) => (i === index ? { ...item, ...patch } : item))
    );
  };

  const handleRemoveSchemaField = (index: number) => {
    setAiSchema((prev) => prev.filter((_, i) => i !== index));
  };

  const handleResetSchemaDefaults = () => {
    setAiSchema(DEFAULT_CUSTOM_METADATA_FIELDS.map((f) => ({ ...f })));
  };

  const handleTestAi = async () => {
    setAiTesting(true);
    setAiTestResult(null);
    try {
      const res = await api.testAiConnection({
        base_url: aiBaseUrl.trim(),
        api_key: aiApiKey.trim(),
        model: aiModel.trim(),
      });
      setAiTestResult({
        ok: true,
        message: t("admin.aiTestSuccess", { reply: res.reply || "OK" }),
      });
    } catch (err) {
      setAiTestResult({
        ok: false,
        message: t("admin.aiTestFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
      });
    } finally {
      setAiTesting(false);
    }
  };

  const stageLang = settings.stage_language === "zh-TW" ? "zh-TW" : "en";
  const intermissionSec = (() => {
    const parsed = Number.parseInt(settings.intermission_sec ?? "5", 10);
    return Number.isFinite(parsed) ? Math.min(15, Math.max(0, parsed)) : 5;
  })();
  const ytMaxResolution = settings.yt_max_resolution ?? "720";
  const autoPlayRandom = settings.auto_play_random !== "false";
  const lanHttpsEnabled = settings.lan_https_enabled === "true";

  const hasHealthIssue = health ? !isHealthComplete(health) : false;

  const tabs: Array<{
    id: AdminTab;
    label: string;
    icon: typeof Settings;
    badge?: number;
    warning?: boolean;
  }> = [
    {
      id: "settings",
      label: t("admin.tabSettings"),
      icon: Settings,
      warning: hasHealthIssue || Boolean(headlessUpdateVersion),
    },
    {
      id: "library",
      label: t("admin.tabLibrary"),
      icon: Music2,
      badge: songs.length,
    },
    {
      id: "singers",
      label: t("admin.tabSingers"),
      icon: Users,
      badge: singers.length,
    },
    {
      id: "ai_logs",
      label: t("admin.tabAiLogs"),
      icon: Activity,
    },
  ];

  return (
    <main className="w-full space-y-4 p-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
              <Wrench className="h-5 w-5" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              {t("admin.pageTitle")}
            </h1>
          </div>
          <p className="text-sm text-slate-400">{t("admin.pageSubtitle")}</p>
        </div>

        {/* Admin Section Tabs */}
        <div
          role="tablist"
          aria-label={t("nav.admin")}
          className="inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 p-1"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold transition-all sm:px-4 ${
                  isActive
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      isActive
                        ? "bg-indigo-500/50 text-white"
                        : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
                {tab.warning && (
                  <span
                    className="h-2 w-2 rounded-full bg-rose-400"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* System & Settings */}
      {activeTab === "settings" && (
        <section className="space-y-6">
          {/* Conditional Dependency Health Warning Banner */}
          {hasHealthIssue && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{t("admin.healthWarningBanner")}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  document
                    .getElementById("system-dependencies")
                    ?.scrollIntoView({ behavior: "smooth" })
                }
                className="rounded-xl border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/30"
              >
                {t("admin.healthWarningAction")}
              </button>
            </div>
          )}

          <div className="grid gap-6 md:grid-cols-2">
            {/* Group 1: Stage & Playback */}
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
              <div className="flex items-center gap-2">
                <MonitorPlay className="h-4 w-4 text-indigo-400" />
                <h2 className="text-base font-bold text-white">
                  {t("admin.groupPlaybackTitle")}
                </h2>
              </div>

              <div className="space-y-2.5 border-t border-slate-800 pt-4">
                <span className="block text-sm font-semibold text-slate-200">
                  {t("admin.stageLanguage")}
                </span>
                <div className="flex gap-2">
                  {(["en", "zh-TW"] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() =>
                        void api.updateSettings({ stage_language: code })
                      }
                      className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
                        stageLang === code
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {code === "en"
                        ? t("app.english")
                        : t("app.traditionalChinese")}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-800 pt-4">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="intermission-sec"
                    className="text-sm font-semibold text-slate-200"
                  >
                    {t("admin.intermissionTitle")}
                  </label>
                  <span className="font-mono text-xs font-semibold text-indigo-300">
                    {intermissionSec === 0
                      ? t("admin.intermissionOff")
                      : t("admin.intermissionSeconds", {
                          seconds: intermissionSec,
                        })}
                  </span>
                </div>
                <input
                  id="intermission-sec"
                  type="range"
                  min={0}
                  max={15}
                  step={1}
                  value={intermissionSec}
                  onChange={(e) =>
                    void api.updateSettings({ intermission_sec: e.target.value })
                  }
                  className="w-full cursor-pointer accent-indigo-500"
                />
                <p className="text-xs text-slate-400">
                  {t("admin.intermissionHint")}
                </p>
              </div>

              <div className="space-y-2 border-t border-slate-800 pt-4">
                <div className="flex items-center justify-between gap-4">
                  <label
                    htmlFor="auto-play-random"
                    className="text-sm font-semibold text-slate-200"
                  >
                    {t("admin.autoPlayRandomTitle")}
                  </label>
                  <button
                    id="auto-play-random"
                    type="button"
                    role="switch"
                    aria-checked={autoPlayRandom}
                    onClick={() =>
                      void api.updateSettings({
                        auto_play_random: autoPlayRandom ? "false" : "true",
                      })
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      autoPlayRandom ? "bg-indigo-600" : "bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        autoPlayRandom ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
                <p className="text-xs text-slate-400">
                  {t("admin.autoPlayRandomHint")}
                </p>
              </div>
            </div>

            {/* Group 2: YouTube & Downloads */}
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
              <div className="flex items-center gap-2">
                <Download className="h-4 w-4 text-indigo-400" />
                <h2 className="text-base font-bold text-white">
                  {t("admin.groupYoutubeTitle")}
                </h2>
              </div>

              <div className="space-y-2 border-t border-slate-800 pt-4">
                <div className="flex items-center justify-between gap-4">
                  <label
                    htmlFor="yt-max-resolution"
                    className="text-sm font-semibold text-slate-200"
                  >
                    {t("admin.ytMaxResolutionTitle")}
                  </label>
                  <select
                    id="yt-max-resolution"
                    value={ytMaxResolution}
                    onChange={(e) =>
                      void api.updateSettings({
                        yt_max_resolution: e.target.value,
                      })
                    }
                    className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="unlimited">
                      {t("admin.ytMaxResolutionUnlimited")}
                    </option>
                    <option value="1080">1080p</option>
                    <option value="720">720p</option>
                    <option value="480">480p</option>
                    <option value="360">360p</option>
                  </select>
                </div>
                <p className="text-xs text-slate-400">
                  {t("admin.ytMaxResolutionHint")}
                </p>
              </div>

              <div className="space-y-3 border-t border-slate-800 pt-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Search className="h-3.5 w-3.5 text-indigo-400" />
                    <h3 className="text-sm font-semibold text-slate-200">
                      {t("admin.searchFiltersLabel")}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400">
                    {t("admin.searchFiltersHint")}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {searchFilters.map((filter) => {
                    const isActive = activeFilters.includes(filter);
                    return (
                      <div
                        key={filter}
                        className={`inline-flex items-center rounded-full border text-xs font-medium transition ${
                          isActive
                            ? "border-indigo-500 bg-indigo-600/90 text-white"
                            : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSearchFilter(filter)}
                          className="py-1.5 pl-3 pr-1.5"
                        >
                          {filter}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveFilter(filter)}
                          aria-label={t("admin.removeFilter", { filter })}
                          className={`rounded-r-full py-1.5 pl-1 pr-2.5 ${
                            isActive
                              ? "text-indigo-200 hover:text-white"
                              : "text-slate-500 hover:text-slate-200"
                          }`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}

                  {addingFilter ? (
                    <div className="inline-flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newFilterInput}
                        onChange={(e) => setNewFilterInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddFilter();
                          } else if (e.key === "Escape") {
                            setAddingFilter(false);
                            setNewFilterInput("");
                          }
                        }}
                        placeholder={t("admin.addFilterPlaceholder")}
                        autoFocus
                        className="w-44 rounded-full border border-indigo-500 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddFilter}
                        className="rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                      >
                        {t("mobile.useName")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingFilter(false);
                          setNewFilterInput("");
                        }}
                        aria-label={t("mobile.close")}
                        className="rounded-full p-1 text-slate-400 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingFilter(true)}
                      className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-700 px-3 py-1.5 text-xs text-slate-400 hover:border-slate-500 hover:text-slate-200"
                    >
                      <Plus className="h-3 w-3" />
                      {t("admin.addFilter")}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Group 3: AI & Voice */}
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-indigo-400" />
                  <h2 className="text-base font-bold text-white">
                    {t("admin.groupAiVoiceTitle")}
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    isAiConfigured
                      ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {isAiConfigured ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  {isAiConfigured ? t("admin.aiConfigured") : t("admin.missing")}
                </span>
              </div>

              <div className="space-y-4 border-t border-slate-800 pt-4">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                    {t("admin.aiSettingsTitle")}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {t("admin.aiSettingsHint")}
                  </p>
                </div>

                {/* Vendor Preset Selector */}
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-slate-300">
                    {t("admin.aiVendor")}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {AI_VENDORS.map((vendor) => {
                      const active = aiVendor === vendor.id;
                      return (
                        <button
                          key={vendor.id}
                          type="button"
                          onClick={() => handleSelectVendor(vendor.id)}
                          className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all ${
                            active
                              ? "bg-indigo-600 text-white shadow-sm"
                              : "border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 hover:text-white"
                          }`}
                        >
                          {vendor.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => handleSelectVendor("custom")}
                      className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all ${
                        aiVendor === "custom"
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      {t("admin.aiVendorCustom")}
                    </button>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  {/* Endpoint Base URL */}
                  <label className="block text-xs font-medium text-slate-300">
                    {t("admin.aiBaseUrl")}
                    <input
                      type="url"
                      value={aiBaseUrl}
                      onChange={(e) => handleBaseUrlChange(e.target.value)}
                      placeholder="https://openrouter.ai/api/v1"
                      className={`mt-1.5 w-full rounded-xl border bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none ${
                        aiVendor === "custom"
                          ? "border-indigo-500/60"
                          : "border-slate-700"
                      }`}
                    />
                    {aiVendor === "custom" && (
                      <span className="mt-1 block text-[11px] text-indigo-300">
                        {t("admin.aiBaseUrlCustomHint")}
                      </span>
                    )}
                  </label>

                  {/* API Key */}
                  <label className="block text-xs font-medium text-slate-300">
                    {t("admin.aiApiKey")}
                    <div className="relative mt-1.5">
                      <input
                        type={showApiKey ? "text" : "password"}
                        value={aiApiKey}
                        onChange={(e) => {
                          setAiApiKey(e.target.value);
                          setAiTestResult(null);
                        }}
                        placeholder="sk-..."
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pr-10 pl-3 text-sm text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        aria-label={showApiKey ? "Hide API key" : "Show API key"}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        {showApiKey ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </label>

                  {/* Model Name + Suggested Chips */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      {t("admin.aiModel")}
                      <input
                        type="text"
                        value={aiModel}
                        onChange={(e) => {
                          setAiModel(e.target.value);
                          setAiTestResult(null);
                        }}
                        placeholder="openai/gpt-4o-mini"
                        className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none"
                      />
                    </label>
                    {selectedVendorPreset && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[11px] text-slate-500">
                          {t("admin.aiModelSuggestions")}:
                        </span>
                        {selectedVendorPreset.defaultModels.map((modelId) => (
                          <button
                            key={modelId}
                            type="button"
                            onClick={() => {
                              setAiModel(modelId);
                              setAiTestResult(null);
                            }}
                            className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
                              aiModel.trim() === modelId
                                ? "bg-indigo-600/30 text-indigo-200 ring-1 ring-indigo-500/50"
                                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                            }`}
                          >
                            {modelId}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Speech-to-Text (Voice Queuing) */}
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                    {t("admin.voiceSettingsTitle")}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {t("admin.voiceSettingsHint")}
                  </p>
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-300">
                      {t("admin.aiSttModel")}
                    </label>
                    <input
                      type="text"
                      value={aiSttModel}
                      onChange={(e) => setAiSttModel(e.target.value)}
                      placeholder={DEFAULT_STT_MODEL}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-slate-500">
                        {t("admin.aiModelSuggestions")}:
                      </span>
                      {STT_MODELS.map((modelId) => (
                        <button
                          key={modelId}
                          type="button"
                          onClick={() => setAiSttModel(modelId)}
                          className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
                            aiSttModel.trim() === modelId
                              ? "bg-indigo-600/30 text-indigo-200 ring-1 ring-indigo-500/50"
                              : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                          }`}
                        >
                          {modelId}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-300">
                      {t("admin.aiSttBaseUrl")}
                    </label>
                    <input
                      type="url"
                      value={aiSttBaseUrl}
                      onChange={(e) => setAiSttBaseUrl(e.target.value)}
                      placeholder={t("admin.aiSttOverridePlaceholder")}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-300">
                      {t("admin.aiSttApiKey")}
                    </label>
                    <input
                      type="password"
                      value={aiSttApiKey}
                      onChange={(e) => setAiSttApiKey(e.target.value)}
                      placeholder={t("admin.aiSttOverridePlaceholder")}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Collapsible Advanced: Custom AI Output JSON Fields */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/60">
                <button
                  type="button"
                  aria-expanded={showAiSchema}
                  onClick={() => setShowAiSchema((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-slate-900/60"
                >
                  <div className="flex items-center gap-2">
                    {showAiSchema ? (
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    )}
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
                      {t("admin.aiSchemaAdvancedToggle")}
                    </span>
                  </div>
                  <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
                    {t("admin.aiSchemaCountBadge", { count: aiSchema.length })}
                  </span>
                </button>

                {showAiSchema && (
                  <div className="space-y-3 border-t border-slate-800 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-xs text-slate-400">
                        {t("admin.aiSchemaHint")}
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleResetSchemaDefaults}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {t("admin.aiSchemaResetDefaults")}
                        </button>
                        <button
                          type="button"
                          onClick={handleAddSchemaField}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {t("admin.aiSchemaAddField")}
                        </button>
                      </div>
                    </div>

                    <div className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-slate-400">
                      {t("admin.aiSchemaCoreBadge")}
                    </div>

                    {aiSchema.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        {t("admin.aiSchemaEmpty")}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {aiSchema.map((field, idx) => (
                          <div
                            key={idx}
                            className="grid gap-2 rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 sm:grid-cols-[140px_150px_1fr_auto]"
                          >
                            <input
                              type="text"
                              value={field.key}
                              onChange={(e) =>
                                handleUpdateSchemaField(idx, {
                                  key: e.target.value,
                                })
                              }
                              placeholder={t("admin.aiSchemaKeyPlaceholder")}
                              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              value={field.label}
                              onChange={(e) =>
                                handleUpdateSchemaField(idx, {
                                  label: e.target.value,
                                })
                              }
                              placeholder={t("admin.aiSchemaLabelPlaceholder")}
                              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              value={field.description}
                              onChange={(e) =>
                                handleUpdateSchemaField(idx, {
                                  description: e.target.value,
                                })
                              }
                              placeholder={t("admin.aiSchemaDescPlaceholder")}
                              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveSchemaField(idx)}
                              title={t("admin.aiSchemaRemoveField")}
                              aria-label={t("admin.aiSchemaRemoveField")}
                              className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1">
                      <p className="text-[11px] font-medium text-slate-400">
                        {t("admin.aiSchemaPreviewTitle")}
                      </p>
                      <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-indigo-200">
                        {JSON.stringify(
                          Object.fromEntries([
                            ["title", "..."],
                            ["artist", "..."],
                            ["language", "Mandarin | Cantonese | English | ..."],
                            ...aiSchema
                              .map((f) => f.key.trim().replace(/\s+/g, "_"))
                              .filter(Boolean)
                              .map((k) => [k, "..."]),
                          ]),
                          null,
                          2
                        )}
                      </pre>
                    </div>
                  </div>
                )}
              </div>

              {/* Unified Save & Test Connection */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSaveAiSettings()}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-500"
                >
                  {t("library.save")}
                </button>
                <button
                  type="button"
                  disabled={aiTesting || !aiBaseUrl.trim() || !aiModel.trim()}
                  onClick={() => void handleTestAi()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {aiTesting && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {aiTesting ? t("admin.aiTesting") : t("admin.aiTest")}
                  </span>
                </button>
                {aiSaved && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t("admin.aiSaved")}
                  </span>
                )}
                {aiTestResult && (
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-medium ${
                      aiTestResult.ok ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {aiTestResult.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="line-clamp-2">{aiTestResult.message}</span>
                  </span>
                )}
              </div>
            </div>

            {/* Group 4: System, Network & Storage */}
            <div className="space-y-4 md:col-span-2">
              <div className="flex items-center gap-2 pt-2">
                <Server className="h-4 w-4 text-indigo-400" />
                <h2 className="text-base font-bold text-white">
                  {t("admin.groupSystemTitle")}
                </h2>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-6">
                  {/* App Updates */}
                  <AppUpdateCard />
                  {!isTauri && runtime?.headless && (
                    <HeadlessUpdateCard
                      isPlaying={playback.is_playing}
                      onUpdateAvailableChange={setHeadlessUpdateVersion}
                    />
                  )}

                  {/* Mobile LAN & Network (LAN HTTPS) */}
                  <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
                    <div className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-indigo-400" />
                      <h3 className="text-base font-bold text-white">
                        {t("admin.networkSettingsTitle")}
                      </h3>
                    </div>
                    <div className="space-y-2 border-t border-slate-800 pt-3">
                      <div className="flex items-center justify-between gap-4">
                        <label
                          htmlFor="lan-https-enabled"
                          className="text-sm font-semibold text-slate-200"
                        >
                          {t("admin.lanHttpsLabel")}
                        </label>
                        <button
                          id="lan-https-enabled"
                          type="button"
                          role="switch"
                          aria-checked={lanHttpsEnabled}
                          onClick={() =>
                            void api.updateSettings({
                              lan_https_enabled: lanHttpsEnabled
                                ? "false"
                                : "true",
                            })
                          }
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                            lanHttpsEnabled ? "bg-indigo-600" : "bg-slate-700"
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                              lanHttpsEnabled
                                ? "translate-x-6"
                                : "translate-x-1"
                            }`}
                          />
                        </button>
                      </div>
                      <p className="text-xs text-slate-400">
                        {t("admin.lanHttpsHint")}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Audio Output Device */}
                <AudioOutputCard />

                {/* Storage Paths */}
                <StoragePathsCard runtime={runtime} />

                {/* Stage Mode Controls */}
                <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
                  <div className="flex items-center gap-2">
                    <Tv className="h-4 w-4 text-indigo-400" />
                    <h3 className="text-base font-bold text-white">
                      {t("stage.label")}
                    </h3>
                  </div>
                  <div className="border-t border-slate-800 pt-3">
                    <StageModeControls
                      stageMode={playback.stage_mode}
                      stageDisplayIndex={playback.stage_display_index}
                      displays={playback.displays}
                      playerOnTop={playback.player_on_top}
                      showStageQr={playback.show_stage_qr}
                      stageOpen={playback.stage_open}
                      showDesktopControls={true}
                      drmStage={Boolean(runtime?.drm_stage)}
                      layout="popover"
                    />
                  </div>
                </div>

                {/* Power Control (only when allowed by runtime or Tauri) */}
                {canPowerControl && (
                  <div className="space-y-3 rounded-2xl border border-rose-500/30 bg-slate-900/90 p-5 shadow-lg">
                    <div className="flex items-center gap-2">
                      <Power className="h-4 w-4 text-rose-400" />
                      <h3 className="text-base font-bold text-white">
                        {t("admin.powerControlTitle")}
                      </h3>
                    </div>
                    <p className="border-t border-slate-800 pt-3 text-xs text-slate-400">
                      {t("admin.powerControlHint")}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setPowerError(null);
                          setPowerConfirm("restart");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm font-semibold text-amber-200 transition-colors hover:bg-amber-500/20"
                      >
                        <RotateCcw className="h-4 w-4" />
                        {t("admin.restartSystem")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPowerError(null);
                          setPowerConfirm("shutdown");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm font-semibold text-rose-200 transition-colors hover:bg-rose-500/20"
                      >
                        <Power className="h-4 w-4" />
                        {t("desktop.shutdownComputer")}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* System Dependencies */}
              <div
                id="system-dependencies"
                className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-white">
                    {t("admin.healthTitle")}
                  </h3>
                  <div className="flex items-center gap-2">
                    {health && (
                      <InstallMissingButton
                        health={health}
                        installState={installState}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => void onRefreshHealth()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {t("admin.refreshHealth")}
                    </button>
                  </div>
                </div>
                {health && (
                  <DependencyInstallerList
                    health={health}
                    installState={installState}
                    layout="grid"
                  />
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Song Library Management */}
      {activeTab === "library" && (
        <SongLibraryManager
          songs={songs}
          artists={artists}
          settings={settings}
          effectiveSinger={singerName.trim() || t("mobile.guestSinger")}
        />
      )}

      {/* AI Observability Logs */}
      {activeTab === "ai_logs" && (
        <AiLogsPanel aiLogsVersion={aiLogsVersion} />
      )}

      {/* Performers & Play History */}
      {activeTab === "singers" && (
        <section className="grid gap-6 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg md:grid-cols-2">
          <div className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <Mic2 className="h-4 w-4 text-indigo-400" />
              {t("admin.singersTitle")} ({singers.length})
            </h2>
            <div className="flex flex-wrap gap-2">
              {singers.map((sg) => (
                <button
                  key={sg.id}
                  type="button"
                  onClick={() => void handleSelectSinger(sg)}
                  className={`rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors ${
                    selectedSinger?.id === sg.id
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                  }`}
                >
                  {sg.name}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            {!selectedSinger ? (
              <p className="text-sm text-slate-400">
                {t("admin.selectSingerHint")}
              </p>
            ) : history.length === 0 ? (
              <p className="text-sm text-slate-400">{t("admin.noHistory")}</p>
            ) : (
              <ul className="divide-y divide-slate-800 text-sm">
                {history.map((h) => (
                  <li
                    key={h.id}
                    className="flex items-center justify-between gap-2 py-2.5"
                  >
                    <span className="font-medium text-white">
                      {h.song_title}
                    </span>
                    <span className="shrink-0 text-xs text-slate-400">
                      {h.key_shift === 0
                        ? t("player.originalKey")
                        : h.key_shift > 0
                        ? `+${h.key_shift}`
                        : h.key_shift}{" "}
                      ·{" "}
                      {h.outcome === "completed"
                        ? t("admin.outcomeCompleted")
                        : t("admin.outcomeSkipped")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {powerConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  powerConfirm === "restart"
                    ? "bg-amber-500/20 text-amber-400"
                    : "bg-rose-500/20 text-rose-400"
                }`}
              >
                {powerConfirm === "restart" ? (
                  <RotateCcw className="h-5 w-5" />
                ) : (
                  <Power className="h-5 w-5" />
                )}
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">
                  {powerConfirm === "restart"
                    ? t("admin.restartConfirmTitle")
                    : t("desktop.shutdownConfirmTitle")}
                </h2>
                <p className="text-sm text-slate-300">
                  {powerConfirm === "restart"
                    ? t("admin.restartConfirmBody")
                    : t("desktop.shutdownConfirmBody")}
                </p>
              </div>
            </div>
            {powerError && (
              <p className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                {powerError}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={powerBusy}
                onClick={() => setPowerConfirm(null)}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {t("desktop.shutdownCancel")}
              </button>
              <button
                type="button"
                disabled={powerBusy}
                onClick={() => {
                  setPowerBusy(true);
                  setPowerError(null);
                  const action =
                    powerConfirm === "restart"
                      ? isTauri
                        ? invoke("restart_app")
                        : api.restartSystem()
                      : isTauri
                      ? invoke("shutdown_computer")
                      : api.shutdownSystem();
                  void action
                    .then(() => {
                      if (powerConfirm === "restart") {
                        setPowerBusy(false);
                        setPowerConfirm(null);
                      }
                    })
                    .catch((err) => {
                      setPowerBusy(false);
                      setPowerError(
                        err instanceof Error ? err.message : String(err)
                      );
                    });
                }}
                className={`rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
                  powerConfirm === "restart"
                    ? "bg-amber-600 hover:bg-amber-500"
                    : "bg-rose-600 hover:bg-rose-500"
                }`}
              >
                {powerBusy
                  ? powerConfirm === "restart"
                    ? t("admin.restarting")
                    : t("desktop.shuttingDown")
                  : powerConfirm === "restart"
                  ? t("admin.restartConfirmAction")
                  : t("desktop.shutdownConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
