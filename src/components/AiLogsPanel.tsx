import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import type { AiLog, AiLogStats } from "../api/types";

interface AiLogsPanelProps {
  aiLogsVersion: number;
}

const OPERATION_OPTIONS = [
  "",
  "parse_song_metadata",
  "parse_voice_intent",
  "pick_best_youtube_result",
  "transcribe_audio",
  "test_connection",
] as const;

export function AiLogsPanel({ aiLogsVersion }: AiLogsPanelProps) {
  const { t } = useTranslation();
  const [logs, setLogs] = useState<AiLog[]>([]);
  const [stats, setStats] = useState<AiLogStats>({
    total_calls: 0,
    error_count: 0,
    avg_duration_ms: 0,
    total_tokens: 0,
  });
  const [operationFilter, setOperationFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAiLogs({
        operation: operationFilter || undefined,
        status: statusFilter || undefined,
        limit: 100,
      });
      setLogs(res.logs);
      setStats(res.stats);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [operationFilter, statusFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs, aiLogsVersion]);

  const handleClear = async () => {
    setClearing(true);
    setError(null);
    try {
      await api.clearAiLogs();
      setExpandedId(null);
      await loadLogs();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setClearing(false);
    }
  };

  const errorRatePct =
    stats.total_calls > 0
      ? ((stats.error_count / stats.total_calls) * 100).toFixed(1)
      : "0.0";

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-indigo-400" />
              <h2 className="text-lg font-semibold text-white">
                {t("admin.aiLogsTitle")}
              </h2>
            </div>
            <p className="text-sm text-slate-400">
              {t("admin.aiLogsSubtitle")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={operationFilter}
              onChange={(e) => setOperationFilter(e.target.value)}
              aria-label={t("admin.aiLogsFilterOperation")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">{t("admin.aiLogsAllOperations")}</option>
              {OPERATION_OPTIONS.filter(Boolean).map((op) => (
                <option key={op} value={op}>
                  {t(`admin.aiLogsOp_${op}`)}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label={t("admin.aiLogsFilterStatus")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">{t("admin.aiLogsAllStatuses")}</option>
              <option value="ok">{t("admin.aiLogsStatusOk")}</option>
              <option value="error">{t("admin.aiLogsStatusError")}</option>
            </select>

            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
              <span>{t("admin.aiLogsRefresh")}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleClear()}
              disabled={clearing || stats.total_calls === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-sm font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              <span>{t("admin.aiLogsClear")}</span>
            </button>
          </div>
        </div>

        {/* Summary Stats */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
            <div className="text-xs font-medium text-slate-400">
              {t("admin.aiLogsStatTotal")}
            </div>
            <div className="mt-1 text-2xl font-bold text-white">
              {stats.total_calls}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
            <div className="text-xs font-medium text-slate-400">
              {t("admin.aiLogsStatErrorRate")}
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={`text-2xl font-bold ${
                  stats.error_count > 0 ? "text-rose-400" : "text-emerald-400"
                }`}
              >
                {errorRatePct}%
              </span>
              <span className="text-xs text-slate-500">
                ({stats.error_count})
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
            <div className="text-xs font-medium text-slate-400">
              {t("admin.aiLogsStatAvgLatency")}
            </div>
            <div className="mt-1 text-2xl font-bold text-white">
              {Math.round(stats.avg_duration_ms)} ms
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
            <div className="text-xs font-medium text-slate-400">
              {t("admin.aiLogsStatTokens")}
            </div>
            <div className="mt-1 text-2xl font-bold text-white">
              {stats.total_tokens.toLocaleString()}
            </div>
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-300">
            {error}
          </div>
        )}
      </section>

      {/* Logs List */}
      <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
        {logs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400">
            {t("admin.aiLogsEmpty")}
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {logs.map((log) => {
              const isExpanded = expandedId === log.id;
              const isOk = log.status === "ok";
              const opKey = `admin.aiLogsOp_${log.operation}`;
              const opLabel = t(opKey, { defaultValue: log.operation });

              return (
                <div key={log.id} className="transition hover:bg-slate-800/30">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedId(isExpanded ? null : log.id)
                    }
                    className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                      )}

                      {isOk ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {t("admin.aiLogsStatusOk")}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-semibold text-rose-300">
                          <AlertCircle className="h-3.5 w-3.5" />
                          {t("admin.aiLogsStatusError")}
                        </span>
                      )}

                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-300">
                        {log.kind}
                      </span>

                      <span className="truncate text-sm font-medium text-white">
                        {opLabel}
                      </span>

                      <span className="hidden truncate text-xs text-slate-400 sm:inline">
                        {log.model}
                      </span>
                    </div>

                    <div className="flex items-center gap-4 text-xs text-slate-400">
                      {log.total_tokens !== null && (
                        <span>
                          {log.total_tokens.toLocaleString()}{" "}
                          {t("admin.aiLogsTokensUnit")}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 font-mono text-slate-300">
                        <Clock className="h-3.5 w-3.5 text-slate-500" />
                        {log.duration_ms} ms
                      </span>
                      <span className="hidden text-slate-500 md:inline">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="space-y-3 border-t border-slate-800/80 bg-slate-950/60 px-5 py-4 text-xs">
                      <div className="flex flex-wrap gap-x-6 gap-y-1 text-slate-400">
                        <div>
                          <span className="text-slate-500">
                            {t("admin.aiLogsProvider")}:{" "}
                          </span>
                          <span className="font-mono text-slate-300">
                            {log.provider || "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">
                            {t("admin.aiLogsModel")}:{" "}
                          </span>
                          <span className="font-mono text-slate-300">
                            {log.model || "—"}
                          </span>
                        </div>
                        {log.total_tokens !== null && (
                          <div>
                            <span className="text-slate-500">
                              {t("admin.aiLogsTokenBreakdown")}:{" "}
                            </span>
                            <span className="font-mono text-slate-300">
                              {log.prompt_tokens ?? 0} /{" "}
                              {log.completion_tokens ?? 0} / {log.total_tokens}
                            </span>
                          </div>
                        )}
                      </div>

                      {log.error_message && (
                        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-200">
                          <div className="mb-1 font-semibold text-rose-300">
                            {t("admin.aiLogsErrorDetail")}
                          </div>
                          <pre className="whitespace-pre-wrap break-words font-mono">
                            {log.error_message}
                          </pre>
                        </div>
                      )}

                      {log.input_preview && (
                        <div>
                          <div className="mb-1 font-semibold text-slate-400">
                            {t("admin.aiLogsInput")}
                          </div>
                          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-slate-900 p-3 font-mono text-slate-200">
                            {log.input_preview}
                          </pre>
                        </div>
                      )}

                      {log.output_preview && (
                        <div>
                          <div className="mb-1 font-semibold text-slate-400">
                            {t("admin.aiLogsOutput")}
                          </div>
                          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-slate-900 p-3 font-mono text-emerald-200">
                            {log.output_preview}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
