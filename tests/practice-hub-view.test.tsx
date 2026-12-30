import { useEffect, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PracticeHubView } from "@/components/practice/PracticeHub";
import { practiceHub } from "./fixtures/practice-hub";
const mocks = vi.hoisted(() => ({
  fetchCommunicationUnits: vi.fn(),
}));
vi.mock("@/lib/communication", () => ({
  fetchCommunicationUnits: mocks.fetchCommunicationUnits,
  useCommunicationUnits: (enabled = true) => {
    const [data, setData] = useState<unknown[] | undefined>(undefined);
    useEffect(() => {
      if (!enabled) return;
      let cancelled = false;
      mocks.fetchCommunicationUnits().then((units: unknown[]) => {
        if (!cancelled) setData(units);
      });
      return () => {
        cancelled = true;
      };
    }, [enabled]);
    return { data };
  },
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a>,
}));
vi.mock("@/lib/posthog/tracking.utils", () => ({ trackButtonClick: vi.fn() }));
beforeEach(() => {
  mocks.fetchCommunicationUnits.mockReset();
  mocks.fetchCommunicationUnits.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());
function view(
  status: "ready" | "refreshing" | "loading" | "error",
  hub = practiceHub(),
  area: "mock" | "coaching" | "legacy" = "mock"
) {
  return <PracticeHubView hub={hub} status={status} name="Riya" onRefresh={vi.fn()} area={area} />;
}
describe("Mock interview entry", () => {
  it("shows server-confirmed progress and a mock-only resume action", () => {
    render(view("ready"));
    expect(screen.getByText(/2 of 5 answers are saved/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Continue mock interview" })).toHaveAttribute(
      "href",
      "/interview?interviewId=42&resumed=true&interviewMode=practice"
    );
  });
  it.each(["loading", "refreshing", "error"] as const)(
    "does not expose stale progress during %s",
    (status) => {
      render(view(status));
      expect(screen.queryByText(/2 of 5 answers are saved/)).toBeNull();
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(screen.queryByRole("link", { name: "Continue mock interview" })).toBeNull();
      expect(screen.queryByRole("link", { name: /Warm-up chat/ })).toBeNull();
    }
  );
  it("retries an unavailable plan without showing fictional zero activity", () => {
    const retry = vi.fn();
    render(<PracticeHubView status="error" hub={null} name="Riya" onRefresh={retry} area="mock" />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "Open Progress" })).toHaveAttribute("href", "/history");
    expect(screen.queryByText(/0 mocks/)).toBeNull();
  });
  it("handles question preparation without presenting 0 of 0 progress", () => {
    const hub = practiceHub();
    hub.resume!.answeredQuestions = 0;
    hub.resume!.totalQuestions = 0;
    hub.resume!.readiness = "preparing";
    render(view("ready", hub));
    expect(screen.getByRole("link", { name: "Open in Progress" })).toBeVisible();
    expect(screen.queryByText(/0 of 0/)).toBeNull();
  });
  it("removes an expired resume action while the page stays open", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-20T10:00:00Z"));
    const hub = practiceHub();
    hub.resume!.expiresAt = "2026-10-20T10:00:02Z";
    render(view("ready", hub));
    expect(screen.getByRole("link", { name: "Continue mock interview" })).toBeVisible();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByRole("link", { name: "Continue mock interview" })).toBeNull();
    expect(screen.getByText(/can no longer be continued/)).toBeVisible();
  });
});

it("shows personalised evidence guidance only in Coaching", () => {
  const hub = practiceHub();
  hub.focusEvidenceAnswerCount = 1;
  hub.focus = null;
  render(view("ready", hub, "coaching"));
  expect(screen.getByText(/more answers and we can suggest/)).toBeVisible();
});

it.each([
  "preparing",
  "enrollment_revoked",
  "enrollment_unverified",
  "plan_unavailable",
  undefined,
] as const)("keeps a %s session visible without offering unchecked continuation", (readiness) => {
  const hub = practiceHub();
  hub.resume!.readiness = readiness;
  if (readiness === "plan_unavailable") {
    hub.resume!.answeredQuestions = null;
    hub.resume!.totalQuestions = null;
  }
  const retry = vi.fn();
  render(<PracticeHubView hub={hub} status="ready" name="Riya" onRefresh={retry} area="mock" />);
  expect(screen.queryByRole("link", { name: "Continue mock interview" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Start mock interview" })).toBeNull();
  expect(screen.queryByText(/2 of 5 answers are saved/)).toBeNull();
  expect(screen.getByRole("link", { name: "Open in Progress" })).toHaveAttribute(
    "href",
    "/history"
  );
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  expect(retry).toHaveBeenCalledOnce();
});

it("keeps skills and assignments out of mock interviews while Coaching has no mock-start action", () => {
  const mockHub = practiceHub();
  mockHub.resume = null;
  render(view("ready", mockHub, "mock"));
  expect(screen.queryByRole("link", { name: "Warm-up chat" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Start mock interview" })).toBeInTheDocument();
  const coaching = render(view("ready", practiceHub(), "coaching"));
  expect(screen.getByRole("link", { name: /Warm-up chat/ })).toBeInTheDocument();
  expect(screen.queryAllByRole("link", { name: "Start mock interview" })).toHaveLength(1);
  coaching.unmount();
});

it("hides English Communication card when there are zero units and shows it when units exist (S8)", async () => {
  mocks.fetchCommunicationUnits.mockResolvedValueOnce([]);
  const emptyRender = render(view("ready", practiceHub(), "coaching"));
  await waitFor(() => {
    expect(mocks.fetchCommunicationUnits).toHaveBeenCalledTimes(1);
  });
  expect(emptyRender.queryByRole("link", { name: /English Communication/i })).toBeNull();
  emptyRender.unmount();

  mocks.fetchCommunicationUnits.mockResolvedValueOnce([
    {
      id: 1,
      position: 1,
      slug: "unit-1",
      title: "Self Introduction",
      progressStatus: "not_started",
      lessonCompleted: false,
      assessmentPassed: false,
      bestScore: null,
    },
  ]);
  const populatedRender = render(view("ready", practiceHub(), "coaching"));
  expect(
    await populatedRender.findByRole("link", { name: /English Communication/i })
  ).toBeVisible();
});
