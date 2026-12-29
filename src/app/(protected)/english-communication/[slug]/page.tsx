"use client";

import {
  ArrowLeftIcon,
  ArrowPathIcon,
  ArrowRightIcon,
  BookOpenIcon,
  CheckCircleIcon,
  DocumentChartBarIcon,
  ExclamationTriangleIcon,
  LockClosedIcon,
  MicrophoneIcon,
  StopIcon,
} from "@heroicons/react/24/solid";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import PageHeading from "@/components/studio/PageHeading";
import { extractApiErrorMessage } from "@/lib/api-config/src/client";
import {
  type AudioAnalysisContext,
  cleanupAudioAnalysis,
  createAudioAnalysisContext,
  startWaveformAnimation,
} from "@/lib/audio-utils";
import {
  type AttemptResult,
  type CriterionResult,
  type StarAttributeKey,
  createCommunicationAttempt,
  fetchCommunicationAttempt,
  fetchCommunicationUnit,
  fetchCommunicationUnits,
  markCommunicationLessonComplete,
  parseStarResult,
  submitCommunicationAttempt,
  uploadAudioToPresignedUrl,
} from "@/lib/communication";

interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type UnitView = "learn" | "assessment" | "report";

function formatClock(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type.split(";")[0];
    }
  }
  return "audio/webm";
}

const DEFAULT_FAILURE_MESSAGE = "Something went wrong on our side, please record again.";

const FAILURE_MESSAGES: Record<string, string> = {
  NO_USABLE_SPEECH:
    "We could not detect clear speech in your recording. Please check your microphone and speak clearly.",
  AUDIO_EMPTY: "Your recording appears to be empty. Please check your microphone and record again.",
  DURATION_OUT_OF_RANGE:
    "Your recording length was outside the allowed duration range for this unit. Please record again.",
  TRANSCRIPTION_ERROR: "Speech transcription hit a temporary issue. Please try recording again.",
  MISSING_CRITERIA: DEFAULT_FAILURE_MESSAGE,
  INVALID_CRITERION_CONFIG: DEFAULT_FAILURE_MESSAGE,
  UNSUPPORTED_CRITERION_METHOD: DEFAULT_FAILURE_MESSAGE,
};

const STAR_LABELS: Record<StarAttributeKey, string> = {
  situation: "Situation",
  task: "Task",
  action: "Action",
  result: "Result",
};

function getFormulaMetrics(cr: CriterionResult): Array<{ label: string; value: string }> {
  const raw = cr.rawValueJson;
  if (!raw || typeof raw !== "object") return [];
  const num = (key: string) =>
    typeof raw[key] === "number" && Number.isFinite(raw[key] as number)
      ? (raw[key] as number)
      : null;

  if (cr.evaluationType === "formula_wpm" || "wpm" in raw) {
    const metrics: Array<{ label: string; value: string }> = [];
    const wpm = num("wpm");
    const minWpm = num("ideal_min_wpm");
    const maxWpm = num("ideal_max_wpm");
    const words = num("word_count");
    if (wpm !== null) metrics.push({ label: "Speed", value: `${wpm} WPM` });
    if (minWpm !== null && maxWpm !== null) {
      metrics.push({ label: "Target", value: `${Math.round(minWpm)}–${Math.round(maxWpm)} WPM` });
    }
    if (words !== null) metrics.push({ label: "Words", value: String(words) });
    return metrics;
  }

  if (cr.evaluationType === "formula_pacing" || "long_pause_count" in raw) {
    const metrics: Array<{ label: string; value: string }> = [];
    const pauses = num("long_pause_count");
    const longest = num("longest_pause_sec");
    const idealPct = num("ideal_pace_pct");
    if (pauses !== null) metrics.push({ label: "Long pauses", value: String(pauses) });
    if (longest !== null && longest > 0)
      metrics.push({ label: "Longest pause", value: `${longest}s` });
    if (idealPct !== null)
      metrics.push({ label: "Steady pace", value: `${Math.round(idealPct)}%` });
    return metrics;
  }

  if (cr.evaluationType === "formula_filler" || "total_fillers" in raw) {
    const metrics: Array<{ label: string; value: string }> = [];
    const total = num("total_fillers");
    const perMin = num("fillers_per_minute");
    if (total !== null) metrics.push({ label: "Fillers", value: String(total) });
    if (perMin !== null) metrics.push({ label: "Rate", value: `${perMin}/min` });
    if (raw.detected_terms && typeof raw.detected_terms === "object") {
      const top = Object.entries(raw.detected_terms as Record<string, unknown>)
        .filter(([, count]) => typeof count === "number" && Number.isFinite(count) && count > 0)
        .slice(0, 3)
        .map(([term, count]) => `"${term}" (${count}x)`);
      if (top.length > 0) metrics.push({ label: "Words", value: top.join(", ") });
    }
    return metrics;
  }

  return [];
}

export default function CommunicationUnitPage() {
  const params = useParams<{ slug: string }>();
  const slug = decodeURIComponent(params.slug);
  const queryClient = useQueryClient();

  const unitQuery = useQuery({
    queryKey: ["student-communication-unit", slug],
    queryFn: () => fetchCommunicationUnit(slug),
    retry: false,
  });

  const roadmapQuery = useQuery({
    queryKey: ["student-communication-units"],
    queryFn: fetchCommunicationUnits,
  });

  const unit = unitQuery.data;

  const nextUnit = useMemo(() => {
    if (!unit || !roadmapQuery.data) return null;
    return (
      [...roadmapQuery.data]
        .sort((a, b) => a.position - b.position)
        .find((u) => u.position > unit.position) ?? null
    );
  }, [unit, roadmapQuery.data]);

  const [step, setStep] = useState<UnitView>("learn");
  const [markingRead, setMarkingRead] = useState(false);
  const initializedRef = useRef(false);

  // Audio recording state
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioMimeType, setAudioMimeType] = useState("audio/webm");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [waveformBars, setWaveformBars] = useState<number[]>(Array(20).fill(8));
  const [caption, setCaption] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [activeAttemptId, setActiveAttemptId] = useState<number | null>(null);
  const [attemptResult, setAttemptResult] = useState<AttemptResult | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [pollRetryNonce, setPollRetryNonce] = useState(0);
  const [retryingEvaluation, setRetryingEvaluation] = useState(false);
  const [abandonedAttemptId, setAbandonedAttemptId] = useState<number | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startMsRef = useRef<number>(0);
  const actualDurationSecRef = useRef<number>(0);
  const analysisRef = useRef<AudioAnalysisContext | null>(null);
  const animationRef = useRef<(() => void) | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const pendingSubmissionIdRef = useRef<string | null>(null);
  const pendingAttemptRef = useRef<{
    attemptId: number;
    uploadUrl: string;
    uploaded: boolean;
  } | null>(null);

  const stopVisuals = () => {
    animationRef.current?.();
    animationRef.current = null;
    cleanupAudioAnalysis(analysisRef.current);
    analysisRef.current = null;
    const recognition = recognitionRef.current;
    if (recognition) {
      recognition.onend = null;
      recognition.onerror = null;
      recognition.onresult = null;
      try {
        recognition.stop();
      } catch {
        /* recognition may already have stopped */
      }
    }
    recognitionRef.current = null;
  };

  // Initialize default section when unit loads:
  // If student already attempted this unit, open Report (or resume polling if processing).
  useEffect(() => {
    if (!unit || initializedRef.current) return;
    initializedRef.current = true;
    const latest = unit.latestAttempt;
    if (latest) {
      setAttemptResult(latest);
      if (latest.status === "submitted" || latest.status === "processing") {
        setActiveAttemptId(latest.attemptId);
        setStep("assessment");
      } else {
        setStep("report");
      }
    } else {
      setStep("learn");
    }
  }, [unit]);

  // Clean up object URLs & media streams on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      stopVisuals();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  // Poll evaluation result while submitted / processing, then redirect to Report
  useEffect(() => {
    if (!activeAttemptId) return;
    let cancelled = false;
    let consecutiveErrors = 0;
    const startedAt = Date.now();
    const MAX_POLL_MS = 90_000;
    const MAX_CONSECUTIVE_ERRORS = 5;

    setPollError(null);

    const stopWithError = (message: string) => {
      cancelled = true;
      clearInterval(id);
      setPollError(message);
    };

    const poll = async () => {
      if (Date.now() - startedAt >= MAX_POLL_MS) {
        stopWithError(
          "Evaluation is taking longer than expected. You can retry evaluation or re-record your response."
        );
        return;
      }

      try {
        const res = await fetchCommunicationAttempt(activeAttemptId);
        if (cancelled) return;
        consecutiveErrors = 0;
        setPollError(null);
        setAttemptResult(res);
        if (res.status === "scored" || res.status === "failed") {
          setActiveAttemptId(null);
          setStep("report");
          window.scrollTo({ top: 0, behavior: "smooth" });
          await queryClient.invalidateQueries({
            queryKey: ["student-communication-unit", slug],
          });
          await queryClient.invalidateQueries({
            queryKey: ["student-communication-units"],
          });
        }
      } catch {
        if (cancelled) return;
        consecutiveErrors += 1;
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          stopWithError(
            "Could not reach the evaluation server. Please retry evaluation or re-record your response."
          );
        }
      }
    };

    const id = setInterval(() => void poll(), 2000);
    void poll();
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [activeAttemptId, pollRetryNonce, queryClient, slug]);

  const handleRetryEvaluation = async () => {
    if (!activeAttemptId) return;
    setRetryingEvaluation(true);
    try {
      const res = await submitCommunicationAttempt(activeAttemptId, attemptResult?.durationSeconds);
      setAttemptResult(res);
      setPollError(null);
      setPollRetryNonce((n) => n + 1);
      toast.success("Retrying evaluation...");
    } catch (err) {
      toast.error(extractApiErrorMessage(err, "Evaluation queue is still unavailable."));
    } finally {
      setRetryingEvaluation(false);
    }
  };

  const handleAbandonEvaluation = () => {
    const abandonedId =
      activeAttemptId ?? attemptResult?.attemptId ?? unit?.latestAttempt?.attemptId ?? null;
    setAbandonedAttemptId(abandonedId);
    setActiveAttemptId(null);
    setAttemptResult(null);
    setPollError(null);
    handleResetRecording();
  };

  const handleStepChange = (nextStep: UnitView) => {
    if (recording) {
      toast.error("Stop recording before switching sections.");
      return;
    }
    setStep(nextStep);
  };

  const handleProceedToAssessment = async () => {
    if (unit && !unit.lessonCompleted) {
      setMarkingRead(true);
      try {
        await markCommunicationLessonComplete(slug);
        await queryClient.invalidateQueries({
          queryKey: ["student-communication-unit", slug],
        });
        await queryClient.invalidateQueries({
          queryKey: ["student-communication-units"],
        });
      } catch (err) {
        toast.error(extractApiErrorMessage(err, "Could not update progress"));
        setMarkingRead(false);
        return;
      } finally {
        setMarkingRead(false);
      }
    }
    setStep("assessment");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const stopRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (startMsRef.current > 0) {
      const rawSec = (Date.now() - startMsRef.current) / 1000;
      const clampedSec =
        unit && rawSec > unit.maxDurationSec && rawSec <= unit.maxDurationSec + 1.5
          ? unit.maxDurationSec
          : rawSec;
      actualDurationSecRef.current = Math.round(clampedSec * 10) / 10;
      setElapsedSec(
        unit ? Math.min(Math.round(clampedSec), unit.maxDurationSec) : Math.round(clampedSec)
      );
    }
    stopVisuals();
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  const startRecording = async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error("Audio recording is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickSupportedMimeType();
      setAudioMimeType(mimeType);
      chunksRef.current = [];
      setCaption("");
      setWaveformBars(Array(20).fill(8));

      const recorder = new MediaRecorder(stream, { mimeType });
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stopVisuals();
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setAudioBlob(blob);
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        setAudioUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      };

      setAudioBlob(null);
      pendingSubmissionIdRef.current = null;
      pendingAttemptRef.current = null;
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
        setAudioUrl(null);
      }

      try {
        analysisRef.current = createAudioAnalysisContext(stream);
        let lastUpdate = 0;
        animationRef.current = startWaveformAnimation(analysisRef.current.analyser, (bars) => {
          if (Date.now() - lastUpdate >= 50) {
            lastUpdate = Date.now();
            setWaveformBars(bars);
          }
        });
      } catch {
        /* waveform is optional */
      }

      const browser = window as typeof window & {
        SpeechRecognition?: new () => Recognition;
        webkitSpeechRecognition?: new () => Recognition;
      };
      const RecognitionClass = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
      if (RecognitionClass) {
        try {
          const recognition = new RecognitionClass();
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.lang = "en-IN";
          recognition.onresult = (event) =>
            setCaption(
              Array.from(event.results, (result) => result[0]?.transcript.trim() ?? "").join(" ")
            );
          recognitionRef.current = recognition;
          recognition.start();
        } catch {
          /* live captions are optional */
        }
      }

      startMsRef.current = Date.now();
      actualDurationSecRef.current = 0;
      setElapsedSec(0);
      recorder.start(250);
      setRecording(true);

      timerRef.current = setInterval(() => {
        const elapsedMs = Date.now() - startMsRef.current;
        const secs = Math.floor(elapsedMs / 1000);
        setElapsedSec(unit ? Math.min(secs, unit.maxDurationSec) : secs);
        if (unit && elapsedMs >= unit.maxDurationSec * 1000) {
          stopRecording();
        }
      }, 250);
    } catch (err) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      stopVisuals();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      recorderRef.current = null;
      setRecording(false);
      const errName = err instanceof Error ? err.name : (err as { name?: string })?.name;
      if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
        toast.error("Microphone access was denied. Please allow mic permissions and try again.");
      } else if (errName === "NotFoundError") {
        toast.error("No microphone was found. Please connect a microphone and try again.");
      } else {
        toast.error("Could not start audio recording in this browser. Please try again.");
      }
    }
  };

  const handleResetRecording = () => {
    stopVisuals();
    setAudioBlob(null);
    pendingSubmissionIdRef.current = null;
    pendingAttemptRef.current = null;
    setCaption("");
    setWaveformBars(Array(20).fill(8));
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }
    actualDurationSecRef.current = 0;
    setElapsedSec(0);
  };

  const handleRedoAssessment = () => {
    handleResetRecording();
    setStep("assessment");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSubmitAttempt = async () => {
    if (!audioBlob || !unit) return;
    const recordedSec = actualDurationSecRef.current || elapsedSec;
    if (recordedSec < unit.minDurationSec) {
      toast.error(
        `Please record at least ${unit.minDurationSec} seconds (recorded ${Math.floor(recordedSec)}s).`
      );
      return;
    }
    if (recordedSec > unit.maxDurationSec + 1) {
      toast.error(
        `Recording exceeds ${unit.maxDurationSec} seconds. Please re-record a shorter response.`
      );
      return;
    }

    setSubmitting(true);
    try {
      if (!pendingSubmissionIdRef.current) {
        pendingSubmissionIdRef.current = crypto.randomUUID();
      }
      const submissionId = pendingSubmissionIdRef.current;

      if (!pendingAttemptRef.current?.uploaded) {
        const start = await createCommunicationAttempt(slug, submissionId, audioMimeType);
        pendingAttemptRef.current = {
          attemptId: start.attemptId,
          uploadUrl: start.uploadUrl,
          uploaded: false,
        };
        await uploadAudioToPresignedUrl(
          start.uploadUrl,
          audioBlob,
          audioMimeType,
          start.uploadFields,
          start.maxAudioBytes
        );
        pendingAttemptRef.current.uploaded = true;
      }

      const attemptId = pendingAttemptRef.current.attemptId;
      const submitted = await submitCommunicationAttempt(
        attemptId,
        Math.min(recordedSec, unit.maxDurationSec)
      );
      setAbandonedAttemptId(null);
      setAttemptResult(submitted);
      setActiveAttemptId(attemptId);
      handleResetRecording();
      toast.success("Audio submitted! Evaluating your response...");
    } catch (err) {
      toast.error(extractApiErrorMessage(err, "Could not submit assessment"));
    } finally {
      setSubmitting(false);
    }
  };

  if (unitQuery.isLoading) {
    return (
      <div className="w-full space-y-6">
        <div className="h-16 animate-pulse rounded-2xl bg-slate-100" />
        <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />
      </div>
    );
  }

  const errResponse = (
    unitQuery.error as {
      response?: { status?: number; data?: { detail?: { code?: string } } };
    }
  )?.response;
  const errStatus = errResponse?.status;
  const errCode = errResponse?.data?.detail?.code;

  if (errStatus === 403 && errCode === "UNIT_LOCKED") {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center sm:px-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <LockClosedIcon className="mx-auto h-10 w-10 text-slate-400" />
          <h1 className="mt-3 text-xl font-bold text-slate-900">This unit is locked</h1>
          <p className="mt-1 text-sm text-slate-600">
            Complete the previous unit&apos;s lesson and pass its audio assessment to unlock this
            unit.
          </p>
          <Link
            href="/english-communication"
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            Back to Roadmap
          </Link>
        </div>
      </div>
    );
  }

  if (unitQuery.isError || !unit) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center sm:px-6">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6">
          <p className="text-sm font-medium text-red-800">
            {extractApiErrorMessage(unitQuery.error, "Could not load this communication unit.")}
          </p>
          <Link
            href="/english-communication"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-800 ring-1 ring-slate-200 hover:bg-slate-50"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            Back to Roadmap
          </Link>
        </div>
      </div>
    );
  }

  const candidateAttempt = attemptResult ?? unit.latestAttempt;
  const reportData =
    candidateAttempt && candidateAttempt.attemptId === abandonedAttemptId ? null : candidateAttempt;
  const hasReport = Boolean(
    reportData && (reportData.status === "scored" || reportData.status === "failed")
  );
  const isEvaluating = reportData?.status === "submitted" || reportData?.status === "processing";

  return (
    <div className="w-full space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/english-communication"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeftIcon className="h-4 w-4" />
          Back to Roadmap
        </Link>
        <div className="flex items-center gap-2 text-xs font-semibold">
          <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">
            Pass: {unit.passingPercentage}%
          </span>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">
            Duration: {unit.minDurationSec}s – {unit.maxDurationSec}s
          </span>
        </div>
      </div>

      <PageHeading
        title={`Unit ${unit.position}: ${unit.title}`}
        description={
          step === "learn"
            ? "Read the introduction, review the tips, and watch the lesson video."
            : step === "assessment"
              ? "Record and submit your spoken response for evaluation."
              : "Review your assessment score and per-category feedback."
        }
      />

      {/* Clean 3-Section Switcher */}
      <div
        className={`grid gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-1.5 ${
          hasReport ? "grid-cols-3" : "grid-cols-2"
        }`}
      >
        <button
          type="button"
          disabled={recording || submitting}
          onClick={() => handleStepChange("learn")}
          className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
            step === "learn"
              ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          {unit.lessonCompleted ? (
            <CheckCircleIcon className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <BookOpenIcon className="h-4 w-4 shrink-0" />
          )}
          <span>1. Lesson &amp; Video</span>
        </button>

        <button
          type="button"
          onClick={() => void handleProceedToAssessment()}
          disabled={markingRead || recording || submitting}
          className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
            step === "assessment"
              ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          {unit.assessmentPassed ? (
            <CheckCircleIcon className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <MicrophoneIcon className="h-4 w-4 shrink-0" />
          )}
          <span>2. Assessment</span>
        </button>

        {hasReport && (
          <button
            type="button"
            disabled={recording || submitting}
            onClick={() => handleStepChange("report")}
            className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
              step === "report"
                ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <DocumentChartBarIcon className="h-4 w-4 shrink-0" />
            <span>3. Report</span>
          </button>
        )}
      </div>

      {/* SECTION 1: Lesson & Video */}
      {step === "learn" && (
        <div className="space-y-5">
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">Introduction</h2>
            <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
              {unit.introContent}
            </p>
          </section>

          {unit.tipsJson.length > 0 && (
            <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-bold text-slate-900">Tips &amp; Examples</h2>
              <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
                {unit.tipsJson.map((tip) => (
                  <li key={tip}>{tip}</li>
                ))}
              </ul>
            </section>
          )}

          {unit.youtubeVideoId && (
            <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-bold text-slate-900">Watch &amp; Learn</h2>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-black">
                <iframe
                  title={`Lesson video for ${unit.title}`}
                  src={`https://www.youtube-nocookie.com/embed/${unit.youtubeVideoId}?rel=0`}
                  className="aspect-video w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            </section>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
            {hasReport && (
              <button
                type="button"
                onClick={() => setStep("report")}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                View Report
              </button>
            )}
            <button
              type="button"
              disabled={markingRead}
              onClick={() => void handleProceedToAssessment()}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
            >
              {markingRead ? "Saving progress..." : "Next: Go to Assessment"}
              <ArrowRightIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* SECTION 2: Dedicated Speaking Assessment */}
      {step === "assessment" && (
        <section className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-slate-900">Speaking Assessment</h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
                {unit.assessmentInstructions}
              </p>
            </div>
            <button
              type="button"
              disabled={recording || submitting}
              onClick={() => handleStepChange("learn")}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowLeftIcon className="h-3.5 w-3.5" />
              Back to Lesson
            </button>
          </div>

          {unit.criteria.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Evaluation Categories
              </p>
              <div className="flex flex-wrap gap-2">
                {unit.criteria.map((c) => (
                  <span
                    key={c.criterionKey}
                    className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800 ring-1 ring-indigo-200/80"
                  >
                    {c.label}
                    <span className="text-indigo-500">({c.weight}%)</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {isEvaluating ? (
            pollError ? (
              <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-red-200 bg-red-50/70 px-6 py-10 text-center">
                <div>
                  <p className="text-base font-bold text-red-950">Evaluation delayed</p>
                  <p className="mt-1 max-w-md text-xs text-red-800">{pollError}</p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={retryingEvaluation}
                    onClick={() => void handleRetryEvaluation()}
                    className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-50"
                  >
                    {retryingEvaluation ? "Retrying..." : "Retry evaluation"}
                  </button>
                  <button
                    type="button"
                    disabled={retryingEvaluation}
                    onClick={handleAbandonEvaluation}
                    className="inline-flex items-center rounded-xl border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-800 hover:bg-red-100/60 disabled:opacity-50"
                  >
                    Re-record response
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-6 py-10 text-center">
                <span className="h-8 w-8 animate-spin rounded-full border-4 border-amber-600 border-t-transparent" />
                <div>
                  <p className="text-base font-bold text-amber-950">Evaluating your response...</p>
                  <p className="mt-1 text-xs text-amber-800">
                    We are transcribing your audio, analyzing pacing, and scoring your rubric. You
                    will be redirected to your report automatically.
                  </p>
                </div>
              </div>
            )
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
              {recording ? (
                <div className="flex flex-col items-center gap-4">
                  <div className="flex w-full items-center justify-between gap-4">
                    <div>
                      <h3 className="text-lg font-semibold text-slate-900">Listening…</h3>
                      <p className="text-xs text-slate-500">
                        Target length: {unit.minDurationSec}s – {unit.maxDurationSec}s
                      </p>
                    </div>
                    <span className="rounded-lg bg-white px-3 py-1.5 font-mono text-sm font-bold text-slate-800 ring-1 ring-slate-200">
                      {formatClock(elapsedSec)}
                    </span>
                  </div>

                  <div
                    className="my-4 flex h-20 w-full items-center justify-center gap-1"
                    aria-hidden="true"
                  >
                    {waveformBars.map((height, index) => (
                      <span
                        key={index}
                        className="w-2 rounded bg-indigo-500 transition-[height] duration-75"
                        style={{ height: `${height}%` }}
                      />
                    ))}
                  </div>

                  {caption && (
                    <div className="w-full rounded-lg border border-slate-200 bg-white p-4 text-left">
                      <p className="text-sm leading-relaxed text-slate-800">{caption}</p>
                      <p className="mt-2 text-xs text-slate-500">
                        Live preview only; your final transcript may differ.
                      </p>
                    </div>
                  )}

                  <div className="flex w-full justify-end">
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-red-700"
                    >
                      <StopIcon className="h-4 w-4" />
                      Done
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {audioBlob ? "Recording ready to submit" : "Record your spoken response"}
                      </p>
                      <p className="text-xs text-slate-500">
                        Target length: {unit.minDurationSec}s – {unit.maxDurationSec}s
                      </p>
                    </div>
                    <span className="rounded-lg bg-white px-3 py-1.5 font-mono text-sm font-bold text-slate-800 ring-1 ring-slate-200">
                      {formatClock(elapsedSec)}
                    </span>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    {!audioBlob && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void startRecording()}
                        className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <MicrophoneIcon className="h-4 w-4" />
                        Start Recording
                      </button>
                    )}

                    {audioBlob && (
                      <>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleSubmitAttempt()}
                          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {submitting ? "Uploading & Submitting..." : "Submit Assessment"}
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleResetRecording}
                          className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          Re-record
                        </button>
                      </>
                    )}
                  </div>

                  {audioUrl && (
                    <div className="mt-4">
                      {/* biome-ignore lint/a11y/useMediaCaption: Student's own recorded audio playback */}
                      <audio controls src={audioUrl} className="w-full" />
                    </div>
                  )}

                  {audioBlob && caption && (
                    <div className="mt-4 rounded-lg border border-slate-200 bg-white p-4 text-left">
                      <p className="text-sm leading-relaxed text-slate-800">{caption}</p>
                      <p className="mt-2 text-xs text-slate-500">
                        Live preview only; your final transcript may differ.
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </section>
      )}

      {/* SECTION 3: Dedicated Report View */}
      {step === "report" && reportData && (
        <section className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {reportData.status === "failed" ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
                <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                <div>
                  <p className="font-semibold">Evaluation could not complete</p>
                  <p className="mt-0.5">
                    {FAILURE_MESSAGES[reportData.failureCode ?? ""] ?? DEFAULT_FAILURE_MESSAGE}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleRedoAssessment}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  <ArrowPathIcon className="h-4 w-4" />
                  Redo Assessment
                </button>
                <button
                  type="button"
                  onClick={() => setStep("learn")}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Review Lesson
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Your Assessment Report
                  </p>
                  <div className="mt-1 flex items-center gap-3">
                    <span className="text-3xl font-extrabold text-slate-900">
                      {Math.round(reportData.finalScore ?? 0)}%
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
                        reportData.passed
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {reportData.passed ? "Passed" : `Needs ${unit.passingPercentage}% to pass`}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStep("learn")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Review Lesson
                  </button>
                  <button
                    type="button"
                    onClick={handleRedoAssessment}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <ArrowPathIcon className="h-4 w-4" />
                    Redo Assessment
                  </button>
                  {reportData.passed && reportData.nextUnitUnlocked && nextUnit && (
                    <Link
                      href={`/english-communication/${encodeURIComponent(nextUnit.slug)}`}
                      className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
                    >
                      Continue to Unit {nextUnit.position}
                      <ArrowRightIcon className="h-4 w-4" />
                    </Link>
                  )}
                </div>
              </div>

              {reportData.transcript && (
                <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200/80">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Your Transcript
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                    {reportData.transcript}
                  </p>
                </div>
              )}

              {reportData.criterionResults.length > 0 && (
                <div className="space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Category Breakdown
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {reportData.criterionResults.map((cr) => {
                      const starResult = parseStarResult(cr.rawValueJson);
                      const formulaMetrics = starResult ? [] : getFormulaMetrics(cr);
                      return (
                        <div
                          key={cr.criterionKey}
                          className={`rounded-xl border border-slate-200 bg-white p-4 ${
                            starResult ? "sm:col-span-2" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-bold text-slate-900">
                              {cr.label}
                              <span className="ml-1.5 text-xs font-normal text-slate-500">
                                ({cr.weightSnapshot}%)
                              </span>
                            </p>
                            <span className="text-sm font-extrabold text-indigo-600">
                              {Math.round(cr.score ?? 0)}%
                            </span>
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                            {cr.feedback}
                          </p>

                          {formulaMetrics.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {formulaMetrics.map((metric) => (
                                <span
                                  key={metric.label}
                                  className="inline-flex items-center gap-1 rounded-lg bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200/80"
                                >
                                  <span className="text-slate-500">{metric.label}:</span>
                                  <span className="font-semibold text-slate-900">
                                    {metric.value}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}

                          {starResult && (
                            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                              {(Object.keys(STAR_LABELS) as StarAttributeKey[]).map((key) => {
                                const comp = starResult.star_breakdown[key];
                                return (
                                  <div
                                    key={key}
                                    className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <p className="text-xs font-bold text-slate-900">
                                        {STAR_LABELS[key]}
                                        <span className="ml-1 font-normal text-slate-500">
                                          ({comp.weight}%)
                                        </span>
                                      </p>
                                      <span className="text-xs font-bold text-indigo-600">
                                        {Math.round(comp.score)}%
                                      </span>
                                    </div>
                                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                      {comp.feedback}
                                    </p>
                                    {comp.evidence_quotes.length > 0 && (
                                      <div className="mt-1.5 space-y-1">
                                        {comp.evidence_quotes.map((quote, idx) => (
                                          <p
                                            key={idx}
                                            className="border-l-2 border-indigo-200 pl-2 text-[11px] italic text-slate-500"
                                          >
                                            &ldquo;{quote}&rdquo;
                                          </p>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
