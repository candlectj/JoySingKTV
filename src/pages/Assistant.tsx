import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Disc3,
  Download,
  Film,
  Keyboard,
  Loader2,
  Mic,
  Play,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
  X,
  XCircle,
  Zap,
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
import { Pagination } from "../components/Pagination";
import { formatTime } from "../components/PlaybackControls";
import { YoutubePreviewModal } from "../components/YoutubePreviewModal";

const SINGER_STORAGE_KEY = "project-ktv-singer";
const CHAT_STORAGE_KEY = "project-ktv-assistant-chat";
const MAX_STORED_MESSAGES = 50;
const CANDIDATES_PER_PAGE = 5;

interface Props {
  singers: Singer[];
  downloads: DownloadJobView[];
  settings: Record<string, string>;
  embedded?: boolean;
  externalSingerName?: string;
  onSingerNameChange?: (name: string) => void;
  messages?: ChatMessage[];
  onMessagesChange?: Dispatch<SetStateAction<ChatMessage[]>>;
}

export type ChatMessage =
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
  messages: controlledMessages,
  onMessagesChange,
}: Props) {
  const { t } = useTranslation();
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const [internalSingerName, setInternalSingerName] = useState(
    () => window.localStorage.getItem(SINGER_STORAGE_KEY) ?? ""
  );
  const singerName = externalSingerName ?? internalSingerName;
  const [internalMessages, setInternalMessages] = useState<ChatMessage[]>(() =>
    embedded ? [] : loadStoredMessages()
  );
  const messages = controlledMessages ?? internalMessages;
  const setMessages = onMessagesChange ?? setInternalMessages;
  const [textInput, setTextInput] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isHandsFree, setIsHandsFree] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isCancelling, setIsCancelling] = useState(false);
  const [micHint, setMicHint] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [confirmingMsgId, setConfirmingMsgId] = useState<string | null>(null);
  const [candidatePages, setCandidatePages] = useState<Record<string, number>>(
    {}
  );
  const [previewState, setPreviewState] = useState<{
    msgId: string;
    item: YoutubeSearchResult;
    intent: VoiceQueueIntent;
    singerName: string;
  } | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const micButtonRef = useRef<HTMLButtonElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isHoldingRef = useRef(false);
  const isHandsFreeRef = useRef(false);
  const shouldSendOnStopRef = useRef(false);
  const recordStartTimeRef = useRef<number>(0);

  const aiConfigured = Boolean(
    settings.ai_base_url?.trim() && settings.ai_model?.trim()
  );

  const canRecordMic =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  const [showTextComposer, setShowTextComposer] = useState(
    () => !embedded || !canRecordMic
  );

  useEffect(() => {
    if (embedded) return;
    try {
      const trimmed = messages.slice(-MAX_STORED_MESSAGES);
      window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore storage quota errors
    }
  }, [messages, embedded]);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    listEndRef.current?.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }, [messages, isProcessing]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!textInput) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [textInput]);

  useEffect(() => {
    if (!isRecording) {
      setRecordingSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecordingSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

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

  const triggerHaptic = (ms = 15) => {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(ms);
    }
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
      if (!isHoldingRef.current && !isHandsFreeRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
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
        isHandsFreeRef.current = false;
        setIsRecording(false);
        setIsHandsFree(false);
        setIsCancelling(false);
        const shouldSend = shouldSendOnStopRef.current;
        shouldSendOnStopRef.current = false;
        const blobType = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: blobType });
        chunksRef.current = [];
        if (!shouldSend) {
          return;
        }
        if (blob.size < 256) {
          setMicHint(t("voice.tooShort"));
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
      isHoldingRef.current = false;
      isHandsFreeRef.current = false;
      shouldSendOnStopRef.current = false;
      setIsRecording(false);
      setIsHandsFree(false);
      setIsCancelling(false);
      appendError(err instanceof Error ? err.message : t("voice.micDenied"));
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  };

  const handleMicPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (!aiConfigured || !canRecordMic || isProcessing) return;
    e.preventDefault();
    if (isRecording && isHandsFreeRef.current) {
      isHandsFreeRef.current = false;
      setIsHandsFree(false);
      shouldSendOnStopRef.current = true;
      triggerHaptic(15);
      stopRecording();
      return;
    }
    if (isRecording) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if pointer capture is unsupported
    }
    isHoldingRef.current = true;
    isHandsFreeRef.current = false;
    shouldSendOnStopRef.current = true;
    recordStartTimeRef.current = Date.now();
    setIsCancelling(false);
    setMicHint(null);
    triggerHaptic(15);
    void startRecording();
  };

  const handleMicPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isHoldingRef.current || isHandsFreeRef.current || !micButtonRef.current) return;
    const rect = micButtonRef.current.getBoundingClientRect();
    const margin = 36;
    const outside =
      e.clientX < rect.left - margin ||
      e.clientX > rect.right + margin ||
      e.clientY < rect.top - margin ||
      e.clientY > rect.bottom + margin;
    shouldSendOnStopRef.current = !outside;
    setIsCancelling(outside);
  };

  const handleMicPointerUp = () => {
    if (!isHoldingRef.current) return;
    isHoldingRef.current = false;
    if (!shouldSendOnStopRef.current) {
      setIsCancelling(false);
      triggerHaptic(10);
      stopRecording();
      return;
    }
    setIsCancelling(false);
    const heldMs = Date.now() - recordStartTimeRef.current;
    if (heldMs < 250) {
      isHandsFreeRef.current = true;
      setIsHandsFree(true);
      shouldSendOnStopRef.current = true;
      return;
    }
    triggerHaptic(15);
    stopRecording();
  };

  const handleMicPointerCancel = () => {
    if (!isHoldingRef.current || isHandsFreeRef.current) return;
    isHoldingRef.current = false;
    shouldSendOnStopRef.current = false;
    setIsCancelling(false);
    stopRecording();
  };

  const handleCancelHandsFree = () => {
    if (!isRecording) return;
    isHoldingRef.current = false;
    isHandsFreeRef.current = false;
    shouldSendOnStopRef.current = false;
    setIsHandsFree(false);
    setIsCancelling(false);
    triggerHaptic(10);
    stopRecording();
  };

  const handleSendHandsFree = () => {
    if (!isRecording) return;
    isHoldingRef.current = false;
    isHandsFreeRef.current = false;
    shouldSendOnStopRef.current = true;
    setIsHandsFree(false);
    setIsCancelling(false);
    triggerHaptic(15);
    stopRecording();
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
    if (!embedded) {
      window.localStorage.removeItem(CHAT_STORAGE_KEY);
    }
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
        className={`mt-2.5 rounded-2xl border p-3.5 backdrop-blur-md transition-colors ${
          isFailed
            ? "border-rose-400/30 bg-rose-950/30 text-rose-200"
            : isCompleted
            ? "border-emerald-400/30 bg-emerald-950/30 text-emerald-100"
            : "border-sky-400/30 bg-slate-900/70 text-sky-100"
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-semibold">
          <span className="flex items-center gap-2 truncate">
            {isFailed ? (
              <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : isCompleted ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30">
                <Download className="h-3.5 w-3.5 animate-bounce" />
              </span>
            )}
            <span className="truncate">{liveJob.title}</span>
          </span>
          <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 font-mono text-[11px] font-bold">
            {isFailed
              ? t("assistant.downloadFailed")
              : isCompleted
              ? t("assistant.downloadComplete", { singer: targetSinger })
              : `${pct}%`}
          </span>
        </div>
        {!isFailed && !isCompleted && (
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800/90">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-400 via-indigo-400 to-violet-400 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
        {isFailed && liveJob.error && (
          <p className="mt-1.5 text-xs text-rose-300">{liveJob.error}</p>
        )}
      </div>
    );
  };

  const hasCustomSinger =
    singerName.trim() !== "" &&
    !singers.some(
      (s) => s.name.toLowerCase() === singerName.trim().toLowerCase()
    );

  const renderAiHeader = () => (
    <div className="mb-1.5 flex items-center gap-2">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500/30 to-violet-500/30 text-indigo-300 ring-1 ring-indigo-400/40 shadow-sm shadow-indigo-500/20">
        <Sparkles className="h-3.5 w-3.5" />
      </span>
      <span className="text-xs font-semibold tracking-wide text-slate-300">
        {t("assistant.title")}
      </span>
    </div>
  );

  const exampleCards = [
    {
      text: t("assistant.example1"),
      icon: Disc3,
      accent: "text-indigo-300 bg-indigo-500/15 ring-indigo-400/30",
    },
    {
      text: t("assistant.example2"),
      icon: Zap,
      accent: "text-amber-300 bg-amber-500/15 ring-amber-400/30",
    },
    {
      text: t("assistant.example3"),
      icon: SlidersHorizontal,
      accent: "text-violet-300 bg-violet-500/15 ring-violet-400/30",
    },
  ];

  const composerHasText = textInput.trim().length > 0;
  const isDesktopPage = !embedded && isTauri;

  const chatBody = (
    <>
      {/* Subtle Ambient Glow */}
      {!embedded && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-6 h-56 bg-[radial-gradient(ellipse_at_top,_rgba(99,102,241,0.16),_rgba(139,92,246,0.05)_50%,_transparent_75%)]"
        />
      )}

      {/* Top Bar (embedded or mobile browser) */}
      {!isDesktopPage && (!embedded || messages.length > 0) && (
        <div
          className={`relative z-10 flex shrink-0 flex-wrap items-center gap-3 ${
            embedded
              ? "justify-end px-3 pt-2 pb-1"
              : "mb-3 justify-between rounded-2xl border border-white/10 bg-slate-900/60 px-4 py-2.5 backdrop-blur-md"
          }`}
        >
          {!embedded && (
            <div className="flex items-center gap-3">
              <Link
                to="/"
                className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-slate-800/70 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700/80"
                title={t("assistant.backToQueue")}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {t("assistant.backToQueue")}
                </span>
              </Link>
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/30 to-violet-500/20 text-indigo-300 ring-1 ring-indigo-400/30">
                  <Sparkles className="h-3.5 w-3.5" />
                </span>
                <span className="text-sm font-bold text-white">
                  {t("assistant.title")}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            {!embedded && (
              <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/70 px-2.5 py-1.5">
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
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-300 backdrop-blur-md transition-colors hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200"
                title={t("assistant.clearChat")}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t("assistant.clearChat")}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* AI Not Configured Warning */}
      {!aiConfigured && (
        <div
          className={`relative z-10 mb-2 flex shrink-0 items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-200 backdrop-blur-md ${
            embedded ? "mx-3 mt-2" : ""
          }`}
        >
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

      {/* Borderless Chat Messages Stream */}
      <div className="relative z-10 flex-1 space-y-4 overflow-y-auto px-3 pt-3 pb-3 sm:space-y-5 sm:px-4 sm:pb-4">
        {messages.length === 0 ? (
          <div
            className={`flex min-h-full flex-col items-center justify-center text-center ${
              embedded ? "py-3" : "py-6"
            }`}
          >
            {/* Ambient AI Orb (desktop / standalone only) */}
            {!embedded && (
              <div className="relative mb-4">
                <div
                  aria-hidden="true"
                  className="absolute -inset-3 rounded-full bg-indigo-500/25 blur-xl"
                />
                <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/30 via-violet-500/20 to-slate-900 text-indigo-200 ring-1 ring-indigo-400/40 shadow-lg shadow-indigo-500/20">
                  <Sparkles className="h-6 w-6" />
                </div>
              </div>
            )}

            {!embedded && singerName.trim() && (
              <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-slate-900/60 px-3 py-1 text-[11px] font-medium text-indigo-200 backdrop-blur-md">
                <User className="h-3 w-3 text-indigo-300" />
                <span>{singerName.trim()}</span>
              </div>
            )}

            <h2 className="text-lg font-bold tracking-tight text-white">
              {t("assistant.emptyTitle")}
            </h2>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
              {t("assistant.emptySubtitle")}
            </p>

            {/* Tap-to-Send Glass Prompt Cards */}
            <div
              className={`grid w-full max-w-md grid-cols-1 gap-2 text-left sm:gap-2.5 ${
                embedded ? "mt-4" : "mt-6"
              }`}
            >
              {exampleCards.map(({ text, icon: Icon, accent }) => (
                <button
                  key={text}
                  type="button"
                  disabled={!aiConfigured || isProcessing}
                  onClick={() => void sendTextPrompt(text)}
                  className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-slate-900/85 px-3.5 py-3 transition-all hover:border-indigo-400/40 hover:bg-indigo-950/35 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:bg-slate-900/55 sm:backdrop-blur-md"
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ring-1 ${accent}`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 text-xs font-medium text-slate-200 group-hover:text-white">
                    “{text}”
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === "user") {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[82%] rounded-2xl rounded-br-md bg-gradient-to-br from-indigo-600 to-violet-600 px-4 py-2.5 text-sm leading-relaxed text-white shadow-lg shadow-indigo-950/40 ring-1 ring-white/10">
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
                <div key={msg.id} className="flex flex-col items-start">
                  {!embedded && renderAiHeader()}
                  <div
                    className={
                      embedded
                        ? "w-full max-w-[92%]"
                        : "w-full max-w-[92%] pl-8 sm:max-w-[85%]"
                    }
                  >
                    <div className="rounded-2xl border border-emerald-400/25 bg-emerald-950/25 p-3.5 backdrop-blur-md">
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-emerald-50">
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
                </div>
              );
            }

            if (msg.kind === "downloading") {
              return (
                <div key={msg.id} className="flex flex-col items-start">
                  {!embedded && renderAiHeader()}
                  <div
                    className={
                      embedded
                        ? "w-full max-w-[92%]"
                        : "w-full max-w-[92%] pl-8 sm:max-w-[85%]"
                    }
                  >
                    <p className="text-sm leading-relaxed text-slate-200">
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
                <div key={msg.id} className="flex flex-col items-start">
                  {!embedded && renderAiHeader()}
                  <div
                    className={
                      embedded ? "w-full" : "w-full pl-8 sm:max-w-[92%]"
                    }
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-white">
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
                          className="rounded-full p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-slate-200"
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
                      (() => {
                        const totalCandidatePages = Math.max(
                          1,
                          Math.ceil(msg.candidates.length / CANDIDATES_PER_PAGE)
                        );
                        const currentPage = Math.min(
                          candidatePages[msg.id] ?? 1,
                          totalCandidatePages
                        );
                        const startIdx = (currentPage - 1) * CANDIDATES_PER_PAGE;
                        const pagedCandidates = msg.candidates.slice(
                          startIdx,
                          startIdx + CANDIDATES_PER_PAGE
                        );
                        return (
                          <div className="mt-2.5 space-y-2">
                            <ul className="space-y-2">
                              {pagedCandidates.map((cand, localIdx) => {
                                const globalIdx = startIdx + localIdx;
                                const isRecommended =
                                  globalIdx === msg.recommendedIndex;
                                return (
                                  <li
                                    key={cand.id || cand.url}
                                    className={`rounded-xl border p-2.5 transition-colors ${
                                      isRecommended
                                        ? "border-indigo-400/45 bg-indigo-950/30"
                                        : "border-white/10 bg-slate-900/75"
                                    }`}
                                  >
                                    <div className="flex items-start gap-2.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPreviewState({
                                            msgId: msg.id,
                                            item: cand,
                                            intent: msg.intent,
                                            singerName: msg.singerName,
                                          })
                                        }
                                        aria-label={t("admin.preview")}
                                        className="group relative aspect-video w-24 shrink-0 overflow-hidden rounded-lg bg-slate-800 sm:w-28"
                                      >
                                        {cand.thumbnail ? (
                                          <img
                                            src={cand.thumbnail}
                                            alt=""
                                            className="h-full w-full object-cover"
                                          />
                                        ) : (
                                          <div className="flex h-full w-full items-center justify-center text-slate-500">
                                            <Film className="h-4 w-4" />
                                          </div>
                                        )}
                                        <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition group-hover:bg-black/45">
                                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white shadow">
                                            <Play className="ml-0.5 h-3 w-3 fill-current" />
                                          </span>
                                        </span>
                                        {cand.duration_sec > 0 && (
                                          <span className="absolute right-1 bottom-1 rounded bg-black/80 px-1 py-0.5 text-[10px] font-medium text-slate-100 tabular-nums">
                                            {formatTime(cand.duration_sec)}
                                          </span>
                                        )}
                                      </button>

                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-start gap-1.5">
                                          {isRecommended && (
                                            <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-bold text-indigo-200 ring-1 ring-indigo-400/40">
                                              <Sparkles className="h-2.5 w-2.5" />
                                              {t("assistant.recommendedPick")}
                                            </span>
                                          )}
                                          <p className="line-clamp-2 text-xs font-semibold leading-snug text-white sm:text-sm">
                                            {cand.title}
                                          </p>
                                        </div>
                                        <p className="mt-1 truncate text-[11px] text-slate-400">
                                          {cand.uploader || "YouTube"}
                                        </p>
                                        <div className="mt-2">
                                          <button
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
                                            className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55"
                                          >
                                            {isConfirmingThis ? (
                                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            ) : (
                                              <Download className="h-3.5 w-3.5" />
                                            )}
                                            <span>
                                              {t("assistant.selectAndDownload")}
                                            </span>
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                            <Pagination
                              page={currentPage}
                              totalPages={totalCandidatePages}
                              totalItems={msg.candidates.length}
                              pageSize={CANDIDATES_PER_PAGE}
                              onPageChange={(nextPage) =>
                                setCandidatePages((prev) => ({
                                  ...prev,
                                  [msg.id]: nextPage,
                                }))
                              }
                              size="sm"
                            />
                          </div>
                        );
                      })()
                    )}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex flex-col items-start">
                {!embedded && renderAiHeader()}
                <div
                  className={
                    embedded
                      ? "max-w-[92%]"
                      : "max-w-[90%] pl-8 sm:max-w-[85%]"
                  }
                >
                  <div className="rounded-2xl border border-rose-400/30 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200 backdrop-blur-md">
                    <div className="flex items-center gap-2">
                      <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                      <span>{msg.message}</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}

        {isProcessing && (
          <div className="flex flex-col items-start">
            {!embedded && renderAiHeader()}
            <div className={embedded ? "" : "pl-8"}>
              <div className="inline-flex items-center gap-2.5 rounded-2xl border border-white/10 bg-slate-900/60 px-3.5 py-2 text-xs text-slate-300 backdrop-blur-md">
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.3s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.15s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400" />
                </span>
                <span>{t("voice.processingHint")}</span>
              </div>
            </div>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      <div
        className={`relative z-20 shrink-0 bg-gradient-to-t from-slate-950 via-slate-950/90 to-transparent pt-2 ${
          embedded ? "px-3 pb-2.5" : "pb-1"
        }`}
      >
        {embedded && canRecordMic && !showTextComposer ? (
          <div className="flex flex-col items-center gap-2.5 pb-1">
            {isRecording && (
              <div
                className={`flex items-center gap-2.5 rounded-full border px-3.5 py-1.5 backdrop-blur-xl transition-colors ${
                  isCancelling
                    ? "border-amber-400/50 bg-amber-950/60 text-amber-200"
                    : "border-rose-400/50 bg-rose-950/50 text-rose-100"
                }`}
              >
                <div className="flex items-center gap-1" aria-hidden="true">
                  <span
                    className={`h-2.5 w-1 animate-pulse rounded-full ${
                      isCancelling ? "bg-amber-400" : "bg-rose-400"
                    }`}
                  />
                  <span
                    className={`h-4 w-1 animate-pulse rounded-full [animation-delay:150ms] ${
                      isCancelling ? "bg-amber-400" : "bg-rose-400"
                    }`}
                  />
                  <span
                    className={`h-3 w-1 animate-pulse rounded-full [animation-delay:300ms] ${
                      isCancelling ? "bg-amber-400" : "bg-rose-400"
                    }`}
                  />
                </div>
                <span className="font-mono text-xs font-bold tabular-nums">
                  {formatTime(recordingSeconds)}
                </span>
                <span className="text-xs font-medium">
                  {isCancelling
                    ? t("voice.releaseToCancel")
                    : isHandsFree
                    ? t("voice.handsFreeListening")
                    : t("voice.listeningHint")}
                </span>
              </div>
            )}

            <div className="flex w-full items-center justify-center gap-6">
              {isRecording && isHandsFree ? (
                <>
                  <button
                    type="button"
                    onClick={handleCancelHandsFree}
                    aria-label={t("voice.cancelRecording")}
                    title={t("voice.cancelRecording")}
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/15 bg-slate-900/90 text-slate-300 shadow-lg transition-all hover:border-rose-400/40 hover:bg-rose-950/60 hover:text-rose-200 active:scale-95"
                  >
                    <X className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleSendHandsFree}
                    aria-label={t("voice.sendVoice")}
                    title={t("voice.sendVoice")}
                    className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-rose-500 to-indigo-600 text-white shadow-xl shadow-rose-500/35 ring-4 ring-rose-500/20 transition-all hover:brightness-110 active:scale-95"
                  >
                    <Send className="h-6 w-6" />
                  </button>

                  <div className="w-12 shrink-0" aria-hidden="true" />
                </>
              ) : (
                <>
                  <div className="w-11 shrink-0" aria-hidden="true" />

                  <button
                    ref={micButtonRef}
                    type="button"
                    disabled={!aiConfigured || isProcessing}
                    onPointerDown={handleMicPointerDown}
                    onPointerMove={handleMicPointerMove}
                    onPointerUp={handleMicPointerUp}
                    onPointerCancel={handleMicPointerCancel}
                    onContextMenu={(e) => e.preventDefault()}
                    title={
                      isRecording
                        ? t("voice.stopRecording")
                        : t("voice.startRecording")
                    }
                    aria-label={
                      isRecording
                        ? t("voice.stopRecording")
                        : t("voice.startRecording")
                    }
                    className={`flex h-16 w-16 shrink-0 select-none touch-none items-center justify-center rounded-full transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                      isRecording
                        ? isCancelling
                          ? "scale-105 bg-amber-500 text-white shadow-xl shadow-amber-500/40 ring-4 ring-amber-400/30"
                          : "scale-110 animate-pulse bg-rose-500 text-white shadow-xl shadow-rose-500/40 ring-4 ring-rose-400/30"
                        : "bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-xl shadow-indigo-500/35 ring-4 ring-indigo-500/20 hover:brightness-110 active:scale-95"
                    }`}
                  >
                    {isProcessing ? (
                      <Loader2 className="h-7 w-7 animate-spin" />
                    ) : (
                      <Mic className="h-7 w-7" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isRecording}
                    onClick={() => {
                      setShowTextComposer(true);
                      window.requestAnimationFrame(() => {
                        textareaRef.current?.focus();
                      });
                    }}
                    aria-label={t("voice.typeInstead")}
                    title={t("voice.typeInstead")}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-slate-900/85 text-slate-300 shadow-md transition-all hover:bg-slate-800 hover:text-white active:scale-95 disabled:opacity-35"
                  >
                    <Keyboard className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            {!isRecording && (
              <p className="text-[11px] font-medium text-slate-400">
                {t("voice.tapOrHoldToSpeak")}
              </p>
            )}
          </div>
        ) : (
          <form
            onSubmit={handleFormSubmit}
            className={`flex items-end gap-2 rounded-[26px] border p-1.5 pl-4 shadow-2xl shadow-slate-950/80 transition-colors sm:backdrop-blur-xl ${
              isRecording
                ? isCancelling
                  ? "border-amber-400/50 bg-amber-950/90 sm:bg-amber-950/50"
                  : "border-rose-400/50 bg-rose-950/90 sm:bg-rose-950/40"
                : "border-white/15 bg-slate-900/95 focus-within:border-indigo-400/50 sm:bg-slate-900/80"
            }`}
          >
            {isRecording ? (
              <div className="flex min-h-[40px] flex-1 items-center gap-2.5 py-1.5">
                <div className="flex items-center gap-1" aria-hidden="true">
                  <span
                    className={`h-3 w-1 animate-pulse rounded-full ${
                      isCancelling ? "bg-amber-400" : "bg-rose-400"
                    }`}
                  />
                  <span
                    className={`h-5 w-1 animate-pulse rounded-full [animation-delay:150ms] ${
                      isCancelling ? "bg-amber-400" : "bg-rose-400"
                    }`}
                  />
                  <span
                    className={`h-3.5 w-1 animate-pulse rounded-full [animation-delay:300ms] ${
                      isCancelling ? "bg-amber-400" : "bg-rose-400"
                    }`}
                  />
                  <span
                    className={`h-4 w-1 animate-pulse rounded-full [animation-delay:450ms] ${
                      isCancelling ? "bg-amber-400" : "bg-rose-400"
                    }`}
                  />
                </div>
                <span className="font-mono text-xs font-bold tabular-nums text-white/90">
                  {formatTime(recordingSeconds)}
                </span>
                <span
                  className={`truncate text-xs font-semibold ${
                    isCancelling ? "text-amber-200" : "text-rose-200"
                  }`}
                >
                  {isCancelling
                    ? t("voice.releaseToCancel")
                    : isHandsFree
                    ? t("voice.handsFreeListening")
                    : t("voice.listeningHint")}
                </span>
              </div>
            ) : (
              <textarea
                ref={textareaRef}
                rows={1}
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (aiConfigured && !isProcessing && textInput.trim()) {
                      void sendTextPrompt(textInput);
                    }
                  }
                }}
                disabled={!aiConfigured || isProcessing}
                placeholder={t("voice.textPlaceholder")}
                className="max-h-28 min-h-[40px] min-w-0 flex-1 resize-none bg-transparent py-2 text-base leading-snug text-white placeholder-slate-400 focus:outline-none disabled:opacity-50 sm:py-2.5 sm:text-sm"
              />
            )}

            <div className="flex shrink-0 items-center gap-1.5">
              {isRecording && isHandsFree ? (
                <>
                  <button
                    type="button"
                    onClick={handleCancelHandsFree}
                    aria-label={t("voice.cancelRecording")}
                    title={t("voice.cancelRecording")}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-slate-800/90 text-slate-200 hover:bg-rose-950/60 hover:text-rose-200 active:scale-95"
                  >
                    <X className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleSendHandsFree}
                    aria-label={t("voice.sendVoice")}
                    title={t("voice.sendVoice")}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-rose-500 to-indigo-600 text-white shadow-md shadow-rose-500/30 hover:brightness-110 active:scale-95"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <>
                  {canRecordMic && embedded && !composerHasText ? (
                    <button
                      type="button"
                      onClick={() => setShowTextComposer(false)}
                      aria-label={t("voice.switchToVoice")}
                      title={t("voice.switchToVoice")}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-500/30 hover:brightness-110 active:scale-95"
                    >
                      <Mic className="h-4 w-4" />
                    </button>
                  ) : (
                    canRecordMic && (
                      <button
                        ref={micButtonRef}
                        type="button"
                        disabled={!aiConfigured || isProcessing}
                        onPointerDown={handleMicPointerDown}
                        onPointerMove={handleMicPointerMove}
                        onPointerUp={handleMicPointerUp}
                        onPointerCancel={handleMicPointerCancel}
                        onContextMenu={(e) => e.preventDefault()}
                        title={
                          isRecording
                            ? t("voice.stopRecording")
                            : t("voice.startRecording")
                        }
                        aria-label={
                          isRecording
                            ? t("voice.stopRecording")
                            : t("voice.startRecording")
                        }
                        className={`flex h-10 w-10 shrink-0 select-none touch-none items-center justify-center rounded-full transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                          isRecording
                            ? isCancelling
                              ? "scale-105 bg-amber-500 text-white shadow-lg shadow-amber-500/40"
                              : "scale-110 animate-pulse bg-rose-500 text-white shadow-lg shadow-rose-500/40"
                            : composerHasText
                            ? "border border-white/10 bg-slate-800/90 text-slate-200 hover:bg-slate-700 active:scale-95"
                            : "bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-500/30 hover:brightness-110 active:scale-95"
                        }`}
                      >
                        <Mic className="h-4 w-4" />
                      </button>
                    )
                  )}

                  {!isRecording && (!embedded || !canRecordMic || composerHasText) && (
                    <button
                      type="submit"
                      disabled={!aiConfigured || isProcessing || !composerHasText}
                      aria-label={t("voice.sendText")}
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
                        composerHasText || !canRecordMic
                          ? "bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-500/30 hover:brightness-110"
                          : "border border-white/10 bg-slate-800/80 text-slate-400"
                      }`}
                    >
                      {isProcessing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                    </button>
                  )}
                </>
              )}
            </div>
          </form>
        )}

        {!isRecording && micHint && (
          <p className="mt-1.5 px-3 text-center text-[11px] text-amber-300">
            {micHint}
          </p>
        )}
        {!canRecordMic && aiConfigured && (
          <p className="mt-1.5 px-3 text-center text-[11px] text-slate-400">
            {t("voice.httpMicHint")}
          </p>
        )}
      </div>

      <YoutubePreviewModal
        item={previewState?.item ?? null}
        onClose={() => setPreviewState(null)}
        actionLabel={t("assistant.selectAndDownload")}
        actionDisabled={Boolean(confirmingMsgId)}
        onAction={(item) => {
          if (!previewState) return;
          void handleSelectCandidate(
            previewState.msgId,
            item,
            previewState.intent,
            previewState.singerName
          );
        }}
      />
    </>
  );

  if (isDesktopPage) {
    return (
      <main className="flex min-h-0 w-full flex-1 flex-col gap-4 p-4">
        {/* Page Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
                <Sparkles className="h-5 w-5" />
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-white">
                {t("assistant.title")}
              </h1>
            </div>
            <p className="text-sm text-slate-400">
              {t("assistant.emptyTitle")}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2">
              <User className="h-4 w-4 text-slate-400" />
              <select
                value={singerName}
                onChange={(e) => handleSingerChange(e.target.value)}
                aria-label={t("assistant.singerLabel")}
                className="bg-transparent text-sm font-semibold text-slate-200 focus:outline-none"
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

            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleClearChat}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-semibold text-slate-300 transition-colors hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200"
                title={t("assistant.clearChat")}
              >
                <Trash2 className="h-4 w-4" />
                <span>{t("assistant.clearChat")}</span>
              </button>
            )}
          </div>
        </div>

        {/* Main Chat Surface */}
        <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-lg">
          {chatBody}
        </section>
      </main>
    );
  }

  return (
    <div
      className={
        embedded
          ? "flex h-full min-h-0 flex-col"
          : "relative flex h-[calc(100dvh-4.5rem)] w-full flex-col p-4"
      }
    >
      {chatBody}
    </div>
  );
}
