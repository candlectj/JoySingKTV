import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Loader2,
  Mic,
  Send,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import type {
  DownloadJobView,
  QueueItemView,
  Singer,
  Song,
  VoiceQueueIntent,
  VoiceQueueResponse,
  YoutubeSearchResult,
} from "../api/types";
import { formatTime } from "../components/PlaybackControls";

const SINGER_STORAGE_KEY = "project-ktv-singer";
const CHAT_STORAGE_KEY = "project-ktv-assistant-chat";
const MAX_STORED_MESSAGES = 50;

interface Props {
  singers: Singer[];
  downloads: DownloadJobView[];
  settings: Record<string, string>;
  embedded?: boolean;
  externalSingerName?: string;
  onSingerNameChange?: (name: string) => void;
}

type ChatMessage =
  | {
      id: string;
      role: "user";
      createdAt: number;
      text: string;
      viaVoice?: boolean;
    }
  | {
      id: string;
      role: "assistant";
      createdAt: number;
      kind: "queued";
      singerName: string;
      intent: VoiceQueueIntent;
      song: Song;
      queueItem: QueueItemView;
    }
  | {
      id: string;
      role: "assistant";
      createdAt: number;
      kind: "candidates";
      singerName: string;
      intent: VoiceQueueIntent;
      candidates: YoutubeSearchResult[];
      recommendedIndex: number;
      chosenUrl?: string;
      dismissed?: boolean;
      downloadJobId?: string;
      initialJob?: DownloadJobView;
    }
  | {
      id: string;
      role: "assistant";
      createdAt: number;
      kind: "downloading";
      singerName: string;
      downloadJobId: string;
      initialJob: DownloadJobView;
    }
  | {
      id: string;
      role: "assistant";
      createdAt: number;
      kind: "error";
      message: string;
    };

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function loadStoredMessages(): ChatMessage[] {
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function Assistant({
  singers,
  downloads,
  settings,
  embedded = false,
  externalSingerName,
  onSingerNameChange,
}: Props) {
  const { t } = useTranslation();
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const [internalSingerName, setInternalSingerName] = useState(
    () => window.localStorage.getItem(SINGER_STORAGE_KEY) ?? ""
  );
  const singerName = externalSingerName ?? internalSingerName;
  const [messages, setMessages] = useState<ChatMessage[]>(loadStoredMessages);
  const [textInput, setTextInput] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [confirmingMsgId, setConfirmingMsgId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const aiConfigured = Boolean(
    settings.ai_base_url?.trim() && settings.ai_model?.trim()
  );

  const canRecordMic =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  useEffect(() => {
    try {
      const trimmed = messages.slice(-MAX_STORED_MESSAGES);
      window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore storage quota errors
    }
  }, [messages]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isProcessing]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const handleSingerChange = (value: string) => {
    setInternalSingerName(value);
    onSingerNameChange?.(value);
    const trimmed = value.trim();
    if (trimmed) {
      window.localStorage.setItem(SINGER_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(SINGER_STORAGE_KEY);
    }
  };

  const appendResponse = (
    resp: VoiceQueueResponse,
    userText: string,
    viaVoice: boolean
  ) => {
    const now = Date.now();
    const userMsg: ChatMessage = {
      id: makeId(),
      role: "user",
      createdAt: now,
      text: resp.transcript || userText,
      viaVoice,
    };

    let assistantMsg: ChatMessage;
    if (resp.status === "queued") {
      assistantMsg = {
        id: makeId(),
        role: "assistant",
        createdAt: now + 1,
        kind: "queued",
        singerName: resp.singer_name,
        intent: resp.intent,
        song: resp.song,
        queueItem: resp.queue_item,
      };
    } else if (resp.status === "needs_selection") {
      assistantMsg = {
        id: makeId(),
        role: "assistant",
        createdAt: now + 1,
        kind: "candidates",
        singerName: resp.singer_name,
        intent: resp.intent,
        candidates: resp.candidates,
        recommendedIndex: resp.recommended_index ?? 0,
      };
    } else {
      assistantMsg = {
        id: makeId(),
        role: "assistant",
        createdAt: now + 1,
        kind: "downloading",
        singerName: resp.singer_name,
        downloadJobId: resp.download_job.job_id,
        initialJob: resp.download_job,
      };
    }

    setMessages((prev) =>
      [...prev, userMsg, assistantMsg].slice(-MAX_STORED_MESSAGES)
    );
  };

  const appendError = (message: string, userText?: string, viaVoice?: boolean) => {
    const now = Date.now();
    const additions: ChatMessage[] = [];
    if (userText) {
      additions.push({
        id: makeId(),
        role: "user",
        createdAt: now,
        text: userText,
        viaVoice,
      });
    }
    additions.push({
      id: makeId(),
      role: "assistant",
      createdAt: now + 1,
      kind: "error",
      message,
    });
    setMessages((prev) => [...prev, ...additions].slice(-MAX_STORED_MESSAGES));
  };

  const stopTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const startRecording = async () => {
    if (!aiConfigured || !canRecordMic || isProcessing) return;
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
        setIsRecording(false);
        const blobType = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: blobType });
        chunksRef.current = [];
        if (blob.size < 256) {
          appendError(t("voice.tooShort"));
          return;
        }
        setIsProcessing(true);
        try {
          const resp = await api.voiceQueueAudio(
            blob,
            singerName.trim() || undefined
          );
          appendResponse(resp, resp.transcript, true);
        } catch (err) {
          appendError(err instanceof Error ? err.message : t("voice.failed"));
        } finally {
          setIsProcessing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch (err) {
      stopTracks();
      setIsRecording(false);
      appendError(err instanceof Error ? err.message : t("voice.micDenied"));
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  };

  const handleMicToggle = () => {
    if (isRecording) {
      stopRecording();
    } else if (!isProcessing) {
      void startRecording();
    }
  };

  const sendTextPrompt = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || !aiConfigured || isProcessing) return;
    setTextInput("");
    setIsProcessing(true);
    try {
      const resp = await api.voiceQueueText(
        trimmed,
        singerName.trim() || undefined
      );
      appendResponse(resp, trimmed, false);
    } catch (err) {
      appendError(
        err instanceof Error ? err.message : t("voice.failed"),
        trimmed,
        false
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendTextPrompt(textInput);
  };

  const handleSelectCandidate = async (
    msgId: string,
    candidate: YoutubeSearchResult,
    intent: VoiceQueueIntent,
    targetSinger: string
  ) => {
    if (confirmingMsgId) return;
    setConfirmingMsgId(msgId);
    try {
      const resp = await api.voiceConfirmDownload({
        url: candidate.url,
        title: candidate.title,
        uploader: candidate.uploader,
        intent_title: intent.title,
        intent_artist: intent.artist,
        singer_name: targetSinger,
        key_shift: intent.key_shift,
        insert_next: intent.insert_next,
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.role === "assistant" && m.kind === "candidates"
            ? {
                ...m,
                chosenUrl: candidate.url,
                downloadJobId: resp.download_job.job_id,
                initialJob: resp.download_job,
              }
            : m
        )
      );
    } catch (err) {
      appendError(err instanceof Error ? err.message : t("voice.failed"));
    } finally {
      setConfirmingMsgId(null);
    }
  };

  const handleDismissCandidates = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.role === "assistant" && m.kind === "candidates"
          ? { ...m, dismissed: true }
          : m
      )
    );
  };

  const handleClearChat = () => {
    setMessages([]);
    window.localStorage.removeItem(CHAT_STORAGE_KEY);
  };

  const renderDownloadStatus = (
    jobId: string,
    fallbackJob: DownloadJobView,
    targetSinger: string
  ) => {
    const liveJob = downloads.find((d) => d.job_id === jobId) ?? fallbackJob;
    const isFailed = liveJob.status === "failed";
    const isCompleted = liveJob.status === "completed";
    const pct = Math.max(0, Math.min(100, Math.round(liveJob.percent)));

    return (
      <div
        className={`mt-2 rounded-xl border p-3 ${
          isFailed
            ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
            : isCompleted
            ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200"
            : "border-sky-500/40 bg-sky-950/30 text-sky-100"
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-semibold">
          <span className="flex items-center gap-1.5 truncate">
            {isFailed ? (
              <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : isCompleted ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <Download className="h-4 w-4 shrink-0 animate-bounce text-sky-400" />
            )}
            <span className="truncate">{liveJob.title}</span>
          </span>
          <span className="shrink-0 font-mono text-[11px] opacity-80">
            {isFailed
              ? t("assistant.downloadFailed")
              : isCompleted
              ? t("assistant.downloadComplete", { singer: targetSinger })
              : `${pct}%`}
          </span>
        </div>
        {!isFailed && !isCompleted && (
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-sky-400 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
        {isFailed && liveJob.error && (
          <p className="mt-1 text-xs text-rose-300">{liveJob.error}</p>
        )}
      </div>
    );
  };

  const hasCustomSinger =
    singerName.trim() !== "" &&
    !singers.some(
      (s) => s.name.toLowerCase() === singerName.trim().toLowerCase()
    );

  return (
    <div
      className={
        embedded
          ? "flex h-[calc(100vh-14.5rem)] min-h-[420px] flex-col"
          : "mx-auto flex h-[calc(100vh-4rem)] max-w-4xl flex-col px-4 py-4 sm:px-6"
      }
    >
      {/* Top Bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 px-4 py-3">
        <div className="flex items-center gap-3">
          {!isTauri && !embedded && (
            <Link
              to="/"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700"
              title={t("assistant.backToQueue")}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {t("assistant.backToQueue")}
              </span>
            </Link>
          )}
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-300 ring-1 ring-indigo-500/30">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-white sm:text-base">
              {t("assistant.title")}
            </h1>
            <p className="text-[11px] text-slate-400">
              {t("assistant.statelessHint")}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!embedded && (
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5">
              <User className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={singerName}
                onChange={(e) => handleSingerChange(e.target.value)}
                aria-label={t("assistant.singerLabel")}
                className="bg-transparent text-xs font-semibold text-slate-200 focus:outline-none"
              >
                <option value="" className="bg-slate-900 text-slate-200">
                  {t("mobile.guestSinger")}
                </option>
                {hasCustomSinger && (
                  <option
                    value={singerName.trim()}
                    className="bg-slate-900 text-slate-200"
                  >
                    {singerName.trim()}
                  </option>
                )}
                {singers.map((sg) => (
                  <option
                    key={sg.id}
                    value={sg.name}
                    className="bg-slate-900 text-slate-200"
                  >
                    {sg.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition-colors hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200"
              title={t("assistant.clearChat")}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {t("assistant.clearChat")}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* AI Not Configured Warning */}
      {!aiConfigured && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
          <span>{t("voice.aiNotConfigured")}</span>
          {isTauri && (
            <Link
              to="/admin"
              className="shrink-0 rounded-lg bg-amber-500/20 px-3 py-1 font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              {t("nav.admin")}
            </Link>
          )}
        </div>
      )}

      {/* Chat Messages Area */}
      <div className="flex-1 space-y-4 overflow-y-auto rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-10 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600/20 text-indigo-300 ring-1 ring-indigo-500/30">
              <Sparkles className="h-6 w-6" />
            </div>
            <h2 className="text-base font-bold text-white">
              {t("assistant.emptyTitle")}
            </h2>
            <p className="mt-1 max-w-md text-xs text-slate-400">
              {t("assistant.emptySubtitle")}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {[
                t("assistant.example1"),
                t("assistant.example2"),
                t("assistant.example3"),
              ].map((example) => (
                <button
                  key={example}
                  type="button"
                  disabled={!aiConfigured || isProcessing}
                  onClick={() => void sendTextPrompt(example)}
                  className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-indigo-500/50 hover:bg-indigo-950/50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  “{example}”
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === "user") {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2.5 text-sm text-white shadow-md shadow-indigo-950/40">
                    <div className="flex items-center gap-2">
                      {msg.viaVoice && (
                        <Mic className="h-3.5 w-3.5 shrink-0 text-indigo-200" />
                      )}
                      <span>{msg.text}</span>
                    </div>
                  </div>
                </div>
              );
            }

            if (msg.kind === "queued") {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="max-w-[88%] rounded-2xl rounded-bl-sm border border-emerald-500/30 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-100">
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      <div>
                        <p className="font-semibold">
                          {t("voice.queuedSuccess", {
                            title: msg.song.title,
                            singer: msg.singerName,
                          })}
                        </p>
                        {msg.song.artist && (
                          <p className="mt-0.5 text-xs text-emerald-300/80">
                            {msg.song.artist}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            }

            if (msg.kind === "downloading") {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="w-full max-w-[88%] rounded-2xl rounded-bl-sm border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-100">
                    <p className="text-xs font-medium text-slate-300">
                      {t("voice.downloadingFallback", {
                        title: msg.initialJob.title,
                        singer: msg.singerName,
                      })}
                    </p>
                    {renderDownloadStatus(
                      msg.downloadJobId,
                      msg.initialJob,
                      msg.singerName
                    )}
                  </div>
                </div>
              );
            }

            if (msg.kind === "candidates") {
              const isConfirmingThis = confirmingMsgId === msg.id;
              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="w-full max-w-[92%] rounded-2xl rounded-bl-sm border border-slate-700/90 bg-slate-900 px-4 py-3 text-sm text-slate-100">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-white">
                          {t("assistant.notInLibraryTitle", {
                            title: msg.intent.title || msg.intent.youtube_query,
                          })}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {t("assistant.pickYoutubeSubtitle", {
                            singer: msg.singerName,
                          })}
                        </p>
                      </div>
                      {!msg.chosenUrl && !msg.dismissed && (
                        <button
                          type="button"
                          onClick={() => handleDismissCandidates(msg.id)}
                          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                          title={t("assistant.dismissCandidates")}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    {msg.dismissed ? (
                      <p className="mt-2 text-xs italic text-slate-500">
                        {t("assistant.candidatesDismissed")}
                      </p>
                    ) : msg.downloadJobId && msg.initialJob ? (
                      renderDownloadStatus(
                        msg.downloadJobId,
                        msg.initialJob,
                        msg.singerName
                      )
                    ) : (
                      <div className="mt-3 space-y-2">
                        {msg.candidates.map((cand, idx) => {
                          const isRecommended = idx === msg.recommendedIndex;
                          return (
                            <button
                              key={cand.id || cand.url}
                              type="button"
                              disabled={Boolean(confirmingMsgId)}
                              onClick={() =>
                                void handleSelectCandidate(
                                  msg.id,
                                  cand,
                                  msg.intent,
                                  msg.singerName
                                )
                              }
                              className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                                isRecommended
                                  ? "border-indigo-500/50 bg-indigo-950/35 hover:bg-indigo-950/60"
                                  : "border-slate-800 bg-slate-950/70 hover:border-slate-600 hover:bg-slate-800/70"
                              }`}
                            >
                              {cand.thumbnail ? (
                                <img
                                  src={cand.thumbnail}
                                  alt={cand.title}
                                  className="h-12 w-20 shrink-0 rounded-lg object-cover bg-slate-800"
                                />
                              ) : (
                                <div className="flex h-12 w-20 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-500">
                                  <Download className="h-4 w-4" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  {isRecommended && (
                                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-indigo-500/25 px-2 py-0.5 text-[10px] font-bold text-indigo-200 ring-1 ring-indigo-400/40">
                                      <Sparkles className="h-2.5 w-2.5" />
                                      {t("assistant.recommendedPick")}
                                    </span>
                                  )}
                                  <span className="truncate text-xs font-semibold text-white">
                                    {cand.title}
                                  </span>
                                </div>
                                <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
                                  <span className="truncate">
                                    {cand.uploader || "YouTube"}
                                  </span>
                                  {cand.duration_sec > 0 && (
                                    <>
                                      <span>·</span>
                                      <span className="font-mono">
                                        {formatTime(cand.duration_sec)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                              <span className="shrink-0 rounded-lg bg-indigo-600/90 px-2.5 py-1.5 text-[11px] font-bold text-white">
                                {isConfirmingThis ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  t("assistant.selectAndDownload")
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex justify-start">
                <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-rose-500/30 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200">
                  <div className="flex items-center gap-2">
                    <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    <span>{msg.message}</span>
                  </div>
                </div>
              </div>
            );
          })
        )}

        {isProcessing && (
          <div className="flex justify-start">
            <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs text-slate-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
              <span>{t("voice.processingHint")}</span>
            </div>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Bottom Composer */}
      <form
        onSubmit={handleFormSubmit}
        className="mt-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-2.5"
      >
        <div className="flex items-center gap-2">
          {canRecordMic && (
            <button
              type="button"
              disabled={!aiConfigured || isProcessing}
              onClick={handleMicToggle}
              title={
                isRecording
                  ? t("voice.stopRecording")
                  : t("voice.startRecording")
              }
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                isRecording
                  ? "animate-pulse bg-rose-600 text-white shadow-lg shadow-rose-600/30 hover:bg-rose-500"
                  : "bg-indigo-600 text-white hover:bg-indigo-500"
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span className="hidden sm:inline">
                    {t("voice.stopRecording")}
                  </span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  <span className="hidden sm:inline">{t("voice.button")}</span>
                </>
              )}
            </button>
          )}

          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            disabled={!aiConfigured || isProcessing || isRecording}
            placeholder={t("voice.textPlaceholder")}
            className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />

          <button
            type="submit"
            disabled={
              !aiConfigured || isProcessing || isRecording || !textInput.trim()
            }
            aria-label={t("voice.sendText")}
            className="inline-flex shrink-0 items-center justify-center rounded-xl bg-indigo-600 px-3.5 py-2.5 text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isProcessing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </div>

        {isRecording && (
          <p className="mt-2 px-1 text-[11px] text-rose-300">
            {t("voice.listeningHint")}
          </p>
        )}
        {!canRecordMic && aiConfigured && (
          <p className="mt-2 px-1 text-[11px] text-slate-400">
            {t("voice.httpMicHint")}
          </p>
        )}
      </form>
    </div>
  );
}
