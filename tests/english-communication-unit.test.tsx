import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import toast from "react-hot-toast";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EnglishCommunicationUnitPage from "@/app/(protected)/english-communication/[slug]/page";

const mocks = vi.hoisted(() => ({
  fetchCommunicationUnit: vi.fn(),
  fetchCommunicationUnits: vi.fn(),
  fetchCommunicationAttempt: vi.fn(),
  submitCommunicationAttempt: vi.fn(),
  createCommunicationAttempt: vi.fn(),
  uploadAudioToPresignedUrl: vi.fn(),
  markCommunicationLessonComplete: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "unit-1" }),
}));

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a>,
}));

vi.mock("react-hot-toast", () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/lib/audio-utils", () => ({
  cleanupAudioAnalysis: vi.fn(),
  createAudioAnalysisContext: vi.fn(() => ({ analyser: {} })),
  startWaveformAnimation: vi.fn(() => vi.fn()),
}));

vi.mock("@/lib/communication", async () => {
  const actual = await vi.importActual<typeof import("@/lib/communication")>("@/lib/communication");
  return {
    ...actual,
    fetchCommunicationUnit: mocks.fetchCommunicationUnit,
    fetchCommunicationUnits: mocks.fetchCommunicationUnits,
    fetchCommunicationAttempt: mocks.fetchCommunicationAttempt,
    submitCommunicationAttempt: mocks.submitCommunicationAttempt,
    createCommunicationAttempt: mocks.createCommunicationAttempt,
    uploadAudioToPresignedUrl: mocks.uploadAudioToPresignedUrl,
    markCommunicationLessonComplete: mocks.markCommunicationLessonComplete,
  };
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <EnglishCommunicationUnitPage />
    </QueryClientProvider>
  );
}

const baseUnit = {
  id: 1,
  position: 1,
  slug: "unit-1",
  title: "Self Introduction",
  progressStatus: "assessment_processing" as const,
  lessonCompleted: true,
  assessmentPassed: false,
  bestScore: null,
  introContent: "Introduce yourself clearly.",
  tipsJson: ["Speak slowly"],
  youtubeVideoId: null,
  videoRequired: false,
  assessmentInstructions: "Record a 30-second introduction.",
  minDurationSec: 10,
  maxDurationSec: 30,
  passingPercentage: 70,
  criteria: [],
  latestAttempt: {
    attemptId: 42,
    unitId: 1,
    status: "submitted" as const,
    failureCode: null,
    transcript: null,
    durationSeconds: 20,
    finalScore: null,
    passed: null,
    nextUnitUnlocked: false,
    criterionResults: [],
    createdAt: "2026-12-20T10:00:00Z",
    completedAt: null,
  },
};

describe("EnglishCommunicationUnitPage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    window.scrollTo = vi.fn();
    mocks.fetchCommunicationUnits.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows recoverable error after poll failures and returns to recorder on Re-record response", async () => {
    mocks.fetchCommunicationUnit.mockResolvedValue(baseUnit);
    mocks.fetchCommunicationAttempt.mockRejectedValue(new Error("Network error"));

    renderPage();

    // Let initial query resolve and initial poll run
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/Evaluating your response/i)).toBeInTheDocument();

    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    }

    expect(screen.getByText(/Evaluation delayed/i)).toBeInTheDocument();
    const reRecordBtn = screen.getByRole("button", {
      name: /Re-record response/i,
    });
    fireEvent.click(reRecordBtn);

    expect(screen.queryByText(/Evaluation delayed/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Start Recording/i })).toBeInTheDocument();
  });

  it("disables section switching while recording", async () => {
    mocks.fetchCommunicationUnit.mockResolvedValue({
      ...baseUnit,
      progressStatus: "in_progress",
      latestAttempt: null,
    });

    const mockStop = vi.fn();
    const mockStart = vi.fn();
    const mockTrackStop = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: mockTrackStop }],
        }),
      },
    });
    class MockMediaRecorder {
      static isTypeSupported = () => true;
      state = "inactive";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
        mockStart();
      }
      stop() {
        this.state = "inactive";
        mockStop();
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", MockMediaRecorder);

    renderPage();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByRole("button", { name: /2\. Assessment/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const startBtn = screen.getByRole("button", { name: /Start Recording/i });
    await act(async () => {
      fireEvent.click(startBtn);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mockStart).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /1\. Lesson & Video/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Back to Lesson/i })).toBeDisabled();
  });

  it("does not pass 0 durationSeconds when retrying evaluation with null duration", async () => {
    const nullDurationAttempt = {
      ...baseUnit.latestAttempt,
      durationSeconds: null,
    };
    mocks.fetchCommunicationUnit.mockResolvedValue({
      ...baseUnit,
      latestAttempt: nullDurationAttempt,
    });
    mocks.fetchCommunicationAttempt.mockRejectedValue(new Error("Network error"));
    mocks.submitCommunicationAttempt.mockResolvedValue(nullDurationAttempt);

    renderPage();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    }

    const retryBtn = screen.getByRole("button", { name: /Retry evaluation/i });
    await act(async () => {
      fireEvent.click(retryBtn);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mocks.submitCommunicationAttempt).toHaveBeenCalledWith(42, null);
  });

  it("shows server-side failure message instead of blaming microphone for unknown errors (S1)", async () => {
    mocks.fetchCommunicationUnit.mockResolvedValue({
      ...baseUnit,
      latestAttempt: {
        ...baseUnit.latestAttempt,
        status: "failed",
        failureCode: "LLM_SERVICE_DOWN",
      },
    });

    renderPage();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      screen.getByText(/Something went wrong on our side, please record again/i)
    ).toBeInTheDocument();
  });

  it("shows locked screen only for UNIT_LOCKED 403 and not generic 403 (S5)", async () => {
    mocks.fetchCommunicationUnit.mockRejectedValueOnce({
      response: { status: 403, data: { detail: { code: "FORBIDDEN" } } },
    });

    const { unmount } = renderPage();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.queryByText(/This unit is locked/i)).not.toBeInTheDocument();
    unmount();

    mocks.fetchCommunicationUnit.mockRejectedValueOnce({
      response: { status: 403, data: { detail: { code: "UNIT_LOCKED" } } },
    });

    renderPage();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText(/This unit is locked/i)).toBeInTheDocument();
  });

  it("renders STAR and formula breakdowns and hides Continue to Unit when nextUnitUnlocked is false (S4, S6)", async () => {
    mocks.fetchCommunicationUnits.mockResolvedValue([
      {
        id: 1,
        position: 1,
        slug: "unit-1",
        title: "Self Introduction",
        progressStatus: "completed",
        lessonCompleted: true,
        assessmentPassed: true,
        bestScore: 85,
      },
      {
        id: 2,
        position: 2,
        slug: "unit-2",
        title: "STAR Story",
        progressStatus: "locked",
        lessonCompleted: false,
        assessmentPassed: false,
        bestScore: null,
      },
    ]);
    mocks.fetchCommunicationUnit.mockResolvedValue({
      ...baseUnit,
      latestAttempt: {
        ...baseUnit.latestAttempt,
        status: "scored",
        finalScore: 85,
        passed: true,
        nextUnitUnlocked: false,
        criterionResults: [
          {
            criterionKey: "star_story",
            label: "STAR Storytelling",
            evaluationType: "llm_star",
            evaluatorKind: "star",
            weightSnapshot: 60,
            score: 82,
            weightedScore: 49.2,
            feedback: "Good structure overall.",
            rawValueJson: {
              framework: "star",
              framework_version: 1,
              star_breakdown: {
                situation: {
                  score: 90,
                  weight: 20,
                  weighted_score: 18,
                  feedback: "Clear context.",
                  evidence_quotes: ["During my internship"],
                },
                task: {
                  score: 80,
                  weight: 20,
                  weighted_score: 16,
                  feedback: "Task stated.",
                  evidence_quotes: [],
                },
                action: {
                  score: 85,
                  weight: 35,
                  weighted_score: 29.75,
                  feedback: "Detailed steps.",
                  evidence_quotes: [],
                },
                result: {
                  score: 75,
                  weight: 25,
                  weighted_score: 18.75,
                  feedback: "Outcome mentioned.",
                  evidence_quotes: [],
                },
              },
            },
          },
          {
            criterionKey: "wpm",
            label: "Speaking Pace",
            evaluationType: "formula_wpm",
            evaluatorKind: null,
            weightSnapshot: 40,
            score: 90,
            weightedScore: 36,
            feedback: "Great pace.",
            rawValueJson: {
              wpm: 128,
              ideal_min_wpm: 110,
              ideal_max_wpm: 150,
              word_count: 45,
            },
          },
        ],
      },
    });

    renderPage();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText("Situation")).toBeInTheDocument();
    expect(screen.getByText("Clear context.")).toBeInTheDocument();
    expect(screen.getByText(/During my internship/)).toBeInTheDocument();
    expect(screen.getByText("128 WPM")).toBeInTheDocument();
    expect(screen.getByText("110–150 WPM")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Continue to Unit 2/i })).not.toBeInTheDocument();
  });

  it("classifies NotAllowedError, NotFoundError, and cleans up stream on MediaRecorder failure (S7)", async () => {
    mocks.fetchCommunicationUnit.mockResolvedValue({
      ...baseUnit,
      progressStatus: "in_progress",
      latestAttempt: null,
    });

    const mockTrackStop = vi.fn();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("Denied"), { name: "NotAllowedError" }))
      .mockRejectedValueOnce(Object.assign(new Error("Missing"), { name: "NotFoundError" }))
      .mockResolvedValueOnce({ getTracks: () => [{ stop: mockTrackStop }] });

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    class FailingStartRecorder {
      static isTypeSupported = () => true;
      state = "inactive";
      ondataavailable = null;
      onstop = null;
      start() {
        throw new Error("Unsupported codec");
      }
      stop() {}
    }
    vi.stubGlobal("MediaRecorder", FailingStartRecorder);

    renderPage();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByRole("button", { name: /2\. Assessment/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const startBtn = screen.getByRole("button", { name: /Start Recording/i });

    await act(async () => {
      fireEvent.click(startBtn);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(toast.error).toHaveBeenLastCalledWith(
      "Microphone access was denied. Please allow mic permissions and try again."
    );

    await act(async () => {
      fireEvent.click(startBtn);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(toast.error).toHaveBeenLastCalledWith(
      "No microphone was found. Please connect a microphone and try again."
    );

    await act(async () => {
      fireEvent.click(startBtn);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(toast.error).toHaveBeenLastCalledWith(
      "Could not start audio recording in this browser. Please try again."
    );
    expect(mockTrackStop).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: /Start Recording/i })).toBeInTheDocument();
    expect(screen.queryByText(/Listening…/i)).not.toBeInTheDocument();
  });
});
