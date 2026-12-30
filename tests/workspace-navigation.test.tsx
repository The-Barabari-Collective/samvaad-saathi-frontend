import { useEffect, useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StudentShell from "@/components/workspace/StudentShell";
const fixture = vi.hoisted(() => ({ path: "/home", bulk: false }));
const commMocks = vi.hoisted(() => ({ fetchCommunicationUnits: vi.fn() }));
vi.mock("@/lib/communication", () => ({
  fetchCommunicationUnits: commMocks.fetchCommunicationUnits,
  useCommunicationUnits: (enabled = true) => {
    const [data, setData] = useState<unknown[] | undefined>(undefined);
    useEffect(() => {
      if (!enabled) return;
      let cancelled = false;
      commMocks.fetchCommunicationUnits().then((units: unknown[]) => {
        if (!cancelled) setData(units);
      });
      return () => {
        cancelled = true;
      };
    }, [enabled]);
    return { data };
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => fixture.path }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a>,
}));
vi.mock("next/image", () => ({
  default: ({ src, alt, width, height }: React.ComponentProps<"img">) => (
    <img src={src} alt={alt} width={width} height={height} />
  ),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ user: { userId: 1, authorizedUser: { canUseBulkAts: fixture.bulk } } }),
}));
vi.mock("@/lib/posthog/tracking.utils", () => ({ trackBottomNavClick: vi.fn() }));
vi.mock("@/components/workspace/NextStep", () => ({
  useToday: () => ({ data: null, isError: true }),
  parseToday: () => null,
}));
beforeEach(() => {
  commMocks.fetchCommunicationUnits.mockReset();
  commMocks.fetchCommunicationUnits.mockResolvedValue([]);
  const records = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => records.set(key, value),
  });
  fixture.path = "/home";
  fixture.bulk = false;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => vi.unstubAllGlobals());
it("keeps icon navigation named and identifies the current page", () => {
  render(
    <StudentShell>
      <h1>Home</h1>
    </StudentShell>
  );
  const nav = screen.getByRole("navigation", { name: "Student navigation" });
  expect(within(nav).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  expect(within(nav).getByRole("link", { name: "Assessments" })).toHaveAttribute(
    "href",
    "/assessments"
  );
  expect(screen.queryByRole("link", { name: "Bulk ATS" })).toBeNull();
  expect(screen.getByRole("button", { name: "Collapse navigation" })).toHaveAttribute(
    "aria-expanded",
    "true"
  );
  fireEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));
  expect(screen.getByRole("button", { name: "Expand navigation" })).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  expect(localStorage.getItem("samvaad-navigation-compact")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
  expect(screen.getByRole("button", { name: "Collapse navigation" })).toHaveAttribute(
    "aria-expanded",
    "true"
  );
});
it("offers a deterministic Coaching parent when a drill is opened directly", () => {
  fixture.path = "/pronunciation-practice";
  render(
    <StudentShell>
      <h1>Pronunciation</h1>
    </StudentShell>
  );
  expect(
    within(screen.getByRole("main")).getByRole("link", { name: "Back to Coaching" })
  ).toHaveAttribute("href", "/coaching");
  const header = screen.getByRole("banner");
  expect(within(header).queryByRole("link", { name: "Back to Coaching" })).toBeNull();
  expect(within(header).queryByRole("button", { name: "Collapse navigation" })).toBeNull();
  expect(within(header).getByRole("link", { name: "Samvaad Saathi home" })).toHaveTextContent(
    "Samvaad Saathi"
  );
  expect(
    within(screen.getByRole("complementary", { name: "Student workspace" })).getByRole("button", {
      name: "Collapse navigation",
    })
  ).toBeInTheDocument();
});
it("makes every destination available through the mobile menu and closes after selection", () => {
  render(
    <StudentShell>
      <h1>Home</h1>
    </StudentShell>
  );
  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  const dialog = screen.getByRole("dialog", { name: "Your workspace" });
  expect(within(dialog).getByRole("link", { name: "Assessments" })).toHaveAttribute(
    "href",
    "/assessments"
  );
  fireEvent.click(within(dialog).getByRole("link", { name: "Home" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("does not add a route-away back link inside a live interview", () => {
  fixture.path = "/interview";
  render(
    <StudentShell>
      <h1>Interview</h1>
    </StudentShell>
  );
  expect(screen.queryByRole("navigation", { name: "Student navigation" })).toBeNull();
  expect(screen.queryByRole("link", { name: /^Back to/ })).toBeNull();
  expect(screen.getByRole("main")).toHaveAttribute("id", "student-content");
});

it("restores the saved rail preference", () => {
  localStorage.setItem("samvaad-navigation-compact", "true");
  render(
    <StudentShell>
      <h1>Home</h1>
    </StudentShell>
  );
  expect(screen.getByRole("button", { name: "Expand navigation" })).toHaveAttribute(
    "aria-expanded",
    "false"
  );
});
it("keeps navigation usable when saving the preference is blocked", () => {
  const setter = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  render(
    <StudentShell>
      <h1>Home</h1>
    </StudentShell>
  );
  fireEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));
  expect(screen.getByRole("button", { name: "Expand navigation" })).toBeInTheDocument();
  setter.mockRestore();
});
it("opens all features from the bottom bar and resets expanded state on close", () => {
  render(
    <StudentShell>
      <h1>Home</h1>
    </StudentShell>
  );
  const more = screen.getByRole("button", { name: "More features" });
  fireEvent.click(more);
  expect(more).toHaveAttribute("aria-expanded", "true");
  const dialog = screen.getByRole("dialog", { name: "Your workspace" });
  expect(dialog).toHaveAttribute("id", more.getAttribute("aria-controls"));
  expect(within(dialog).getByRole("link", { name: "Resume" })).toHaveAttribute(
    "href",
    "/ai-resume"
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Close navigation" }));
  expect(more).toHaveAttribute("aria-expanded", "false");
});

it.each([
  ["/pronunciation-practice", "Practice"],
  ["/human-interviews", "Assessments"],
  ["/report-summary", "Progress"],
])("keeps the parent section selected on %s", (path, label) => {
  fixture.path = path;
  render(
    <StudentShell>
      <h1>Task</h1>
    </StudentShell>
  );
  const nav = screen.getByRole("navigation", { name: "Student navigation" });
  expect(within(nav).getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
  const bottom = screen.getByRole("navigation", { name: "Bottom Navigation" });
  if (path === "/human-interviews") {
    // Human interviews belong to Assessments, which now has its own bar item.
    expect(within(bottom).getByRole("link", { name: "Go to assessments" })).toHaveAttribute(
      "aria-current",
      "page"
    );
  } else {
    expect(
      within(bottom).getByRole("link", { name: `Go to ${label.toLowerCase()}` })
    ).toHaveAttribute("aria-current", "page");
  }
});

it("keeps assessment setup outside mock interviews while mock setup has a clear parent page", () => {
  fixture.path = "/interview-start";
  render(
    <StudentShell>
      <h1>Interview setup</h1>
    </StudentShell>
  );
  const nav = screen.getByRole("navigation", { name: "Student navigation" });
  expect(within(nav).getByRole("link", { name: "Practice" })).not.toHaveAttribute(
    "aria-current",
    "page"
  );
  expect(
    within(screen.getByRole("main")).getByRole("link", { name: "Back to Home" })
  ).toHaveAttribute("href", "/home");
});

it("hides English Communication nav entry with zero units and shows it when units exist (S8)", async () => {
  commMocks.fetchCommunicationUnits.mockResolvedValueOnce([]);
  const emptyShell = render(
    <StudentShell>
      <h1>Home</h1>
    </StudentShell>
  );
  await waitFor(() => {
    expect(commMocks.fetchCommunicationUnits).toHaveBeenCalledTimes(1);
  });
  const emptyNav = screen.getByRole("navigation", { name: "Student navigation" });
  expect(within(emptyNav).queryByRole("link", { name: "English Communication" })).toBeNull();
  emptyShell.unmount();

  commMocks.fetchCommunicationUnits.mockResolvedValueOnce([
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
  render(
    <StudentShell>
      <h1>Home</h1>
    </StudentShell>
  );
  const populatedNav = screen.getByRole("navigation", { name: "Student navigation" });
  expect(
    await within(populatedNav).findByRole("link", { name: "English Communication" })
  ).toHaveAttribute("href", "/english-communication");
});
