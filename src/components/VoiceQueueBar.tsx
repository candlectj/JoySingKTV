import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckCircle2,
  Download,
  Loader2,
  Mic,
  Send,
  Sparkles,
  Square,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import type { VoiceQueueResponse } from "../api/types";

interface Props {
  singerName: string;
  aiConfigured: boolean;
  compact?: boolean;
}

type VoiceStatus =
  | { kind: "idle" }
  | { kind: "recording" }
  | { kind: "processing" }
  | { kind: "result"; response: VoiceQueueResponse }
  | { kind: "error"; message: string };

export function VoiceQueueBar({
  singerName,
  aiConfigured,
  compact = false,
}: Props) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<VoiceStatus>({ kind: "idle" });
  const [textInput, setTextInput] = useState("");
  const [showTextBox, setShowTextBox] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const clearTimerRef = useRef<number | null>(null);

  const canRecordMic =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  useEffect(() => {
    return () => {
      if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const scheduleStatusClear = (ms = 6000) => {
    if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
    clearTimerRef.current = window.setTimeout(() => {
      setStatus((prev) =>
        prev.kind === "result" || prev.kind === "error"
          ? { kind: "idle" }
          : prev
      );
    }, ms);
  };

  const stopTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const startRecording = async () => {
    if (!aiConfigured || !canRecordMic) return;
    if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        stopTracks();
        const blobType = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: blobType });
        chunksRef.current = [];
        if (blob.size < 256) {
          setStatus({ kind: "error", message: t("voice.tooShort") });
          scheduleStatusClear(4000);
          return;
        }
        setStatus({ kind: "processing" });
        try {
          const response = await api.voiceQueueAudio(blob, singerName);
          setStatus({ kind: "result", response });
          scheduleStatusClear(7000);
        } catch (err) {
          setStatus({
            kind: "error",
            message: err instanceof Error ? err.message : t("voice.failed"),
          });
          scheduleStatusClear(6000);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setStatus({ kind: "recording" });
    } catch (err) {
      stopTracks();
      setStatus({
        kind: "error",
        message: err instanceof Error ? err.message : t("voice.micDenied"),
      });
      scheduleStatusClear(5000);
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  };

  const handleMicToggle = () => {
    if (status.kind === "recording") {
      stopRecording();
    } else if (status.kind !== "processing") {
      void startRecording();
    }
  };

  const handleTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = textInput.trim();
    if (!trimmed || !aiConfigured || status.kind === "processing") return;
    if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);

    setStatus({ kind: "processing" });
    try {
      const response = await api.voiceQueueText(trimmed, singerName);
      setTextInput("");
      setStatus({ kind: "result", response });
      scheduleStatusClear(7000);
    } catch (err) {
      setStatus({
        kind: "error",
        message: err instanceof Error ? err.message : t("voice.failed"),
      });
      scheduleStatusClear(6000);
    }
  };

  const isBusy = status.kind === "processing";
  const isRecording = status.kind === "recording";

  return (
    <div
      className={`rounded-2xl border border-indigo-500/30 bg-indigo-950/25 ${
        compact ? "p-3" : "p-3.5"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {canRecordMic && (
          <button
            type="button"
            disabled={!aiConfigured || isBusy}
            onClick={handleMicToggle}
            title={
              !aiConfigured
                ? t("voice.aiNotConfigured")
                : isRecording
                ? t("voice.stopRecording")
                : t("voice.startRecording")
            }
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
              isRecording
                ? "animate-pulse bg-rose-600 text-white shadow-lg shadow-rose-500/30 hover:bg-rose-500"
                : "bg-indigo-600 text-white shadow-sm hover:bg-indigo-500"
            }`}
          >
            {isRecording ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                {t("voice.stopRecording")}
              </>
            ) : isBusy ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {t("voice.processing")}
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5" />
                {t("voice.button")}
              </>
            )}
          </button>
        )}

        {(!canRecordMic || showTextBox) && (
          <form
            onSubmit={handleTextSubmit}
            className="flex min-w-[200px] flex-1 items-center gap-1.5"
          >
            <div className="relative flex-1">
              <Sparkles className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-indigo-400" />
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                disabled={!aiConfigured || isBusy}
                placeholder={
                  aiConfigured
                    ? t("voice.textPlaceholder")
                    : t("voice.aiNotConfigured")
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-900/90 py-2 pl-8 pr-3 text-xs text-white placeholder-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              />
            </div>
            <button
              type="submit"
              disabled={!aiConfigured || isBusy || !textInput.trim()}
              aria-label={t("voice.sendText")}
              className="inline-flex items-center justify-center rounded-xl bg-indigo-600 p-2 text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
            </button>
          </form>
        )}

        {canRecordMic && (
          <button
            type="button"
            onClick={() => setShowTextBox((v) => !v)}
            className="ml-auto text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
          >
            {showTextBox ? t("voice.hideText") : t("voice.typeInstead")}
          </button>
        )}
      </div>

      {!aiConfigured && (
        <p className="mt-1.5 text-[11px] text-amber-300/90">
          {t("voice.aiNotConfigured")}
        </p>
      )}

      {aiConfigured && !canRecordMic && (
        <p className="mt-1.5 text-[11px] text-slate-400">
          {t("voice.httpMicHint")}
        </p>
      )}

      {status.kind === "recording" && (
        <p className="mt-2 text-xs font-medium text-rose-300">
          {t("voice.listeningHint")}
        </p>
      )}

      {status.kind === "processing" && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-indigo-200">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t("voice.processingHint")}
        </p>
      )}

      {status.kind === "result" && (
        <div className="mt-2 flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs">
          {status.response.status === "queued" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <Download className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-white">
              {status.response.status === "queued"
                ? t("voice.queuedSuccess", {
                    title: status.response.song.title,
                    singer: status.response.singer_name,
                  })
                : t("voice.downloadingFallback", {
                    title: status.response.download_job.title,
                    singer: status.response.singer_name,
                  })}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-slate-400">
              “{status.response.transcript}”
            </p>
          </div>
        </div>
      )}

      {status.kind === "error" && (
        <div className="mt-2 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{status.message}</span>
        </div>
      )}
    </div>
  );
}
