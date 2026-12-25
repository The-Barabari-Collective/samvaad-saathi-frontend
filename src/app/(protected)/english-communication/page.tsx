"use client";

import {
  CheckCircleIcon,
  ClockIcon,
  LockClosedIcon,
  PlayIcon,
  SparklesIcon,
} from "@heroicons/react/24/solid";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import PageHeading from "@/components/studio/PageHeading";
import {
  fetchCommunicationUnits,
  type ProgressStatus,
  type StudentUnitSummary,
} from "@/lib/communication";

const STATUS_META: Record<ProgressStatus, { label: string; badgeClass: string; cta: string }> = {
  completed: {
    label: "Completed",
    badgeClass: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
    cta: "Review unit",
  },
  in_progress: {
    label: "In progress",
    badgeClass: "bg-blue-50 text-blue-700 ring-1 ring-blue-200",
    cta: "Continue unit",
  },
  assessment_processing: {
    label: "Evaluating audio",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
    cta: "View status",
  },
  not_started: {
    label: "Available",
    badgeClass: "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200",
    cta: "Start unit",
  },
  locked: {
    label: "Locked",
    badgeClass: "bg-slate-100 text-slate-500 ring-1 ring-slate-200",
    cta: "Locked",
  },
};

export default function EnglishCommunicationRoadmapPage() {
  const {
    data: units = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["student-communication-units"],
    queryFn: fetchCommunicationUnits,
  });

  const sortedUnits = [...units].sort((a, b) => a.position - b.position);
  const completedCount = sortedUnits.filter((u) => u.progressStatus === "completed").length;
  const totalCount = sortedUnits.length;
  const completionPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-6 sm:px-6">
      <PageHeading
        title="English Communication"
        description="Master spoken English step by step. Complete each unit's lesson and pass the audio assessment to unlock the next milestone."
      />

      {/* Overall Roadmap Progress Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <SparklesIcon className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-semibold text-slate-900">Your Speaking Roadmap</p>
              <p className="text-xs text-slate-500">
                {totalCount === 0
                  ? "No published units yet"
                  : `${completedCount} of ${totalCount} units completed`}
              </p>
            </div>
          </div>
          <span className="text-lg font-bold tabular-nums text-indigo-600">{completionPct}%</span>
        </div>
        <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-indigo-600 transition-all duration-500"
            style={{ width: `${completionPct}%` }}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-slate-50"
            />
          ))}
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
          <p className="text-sm font-medium text-red-800">
            Could not load your English Communication roadmap.
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-3 inline-flex items-center rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
          >
            Try again
          </button>
        </div>
      ) : sortedUnits.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-base font-semibold text-slate-900">No units published yet</p>
          <p className="mt-1 text-sm text-slate-500">
            Your facilitator will publish Unit 1 soon. Check back shortly!
          </p>
        </div>
      ) : (
        <div className="relative pl-4 sm:pl-6">
          {/* Vertical milestone connector line */}
          <div
            aria-hidden
            className="absolute top-6 bottom-6 left-9 w-0.5 bg-slate-200 sm:left-11"
          />

          <ol className="space-y-5">
            {sortedUnits.map((unit: StudentUnitSummary, idx: number) => {
              const meta = STATUS_META[unit.progressStatus];
              const isLocked = unit.progressStatus === "locked";
              const isCompleted = unit.progressStatus === "completed";
              const isProcessing = unit.progressStatus === "assessment_processing";
              const isCurrent =
                unit.progressStatus === "not_started" || unit.progressStatus === "in_progress";

              const prevUnit = idx > 0 ? sortedUnits[idx - 1] : null;

              return (
                <li key={unit.id} className="relative flex items-start gap-4">
                  {/* Milestone Node */}
                  <div
                    className={`relative z-10 mt-4 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 shadow-sm ${
                      isCompleted
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : isCurrent
                          ? "border-indigo-600 bg-white text-indigo-600 ring-4 ring-indigo-100"
                          : isProcessing
                            ? "border-amber-500 bg-amber-50 text-amber-600"
                            : "border-slate-300 bg-slate-100 text-slate-400"
                    }`}
                  >
                    {isCompleted ? (
                      <CheckCircleIcon className="h-6 w-6" />
                    ) : isLocked ? (
                      <LockClosedIcon className="h-4 w-4" />
                    ) : isProcessing ? (
                      <ClockIcon className="h-5 w-5" />
                    ) : (
                      <PlayIcon className="h-4 w-4" />
                    )}
                  </div>

                  {/* Milestone Card */}
                  <div
                    className={`flex-1 rounded-2xl border p-5 transition ${
                      isLocked
                        ? "border-slate-200 bg-slate-50/80 opacity-75"
                        : isCurrent
                          ? "border-indigo-200 bg-white shadow-md ring-1 ring-indigo-100"
                          : "border-slate-200 bg-white shadow-sm hover:border-slate-300"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                            Unit {unit.position}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          {unit.bestScore !== null && (
                            <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                              Best: {Math.round(unit.bestScore)}%
                            </span>
                          )}
                        </div>
                        <h2 className="text-base font-bold text-slate-900 sm:text-lg">
                          {unit.title}
                        </h2>
                        {isLocked && (
                          <p className="text-xs text-slate-500">
                            {prevUnit
                              ? `Complete Unit ${prevUnit.position} (${prevUnit.title}) to unlock.`
                              : "Complete the previous unit to unlock."}
                          </p>
                        )}
                      </div>

                      {!isLocked && (
                        <Link
                          href={`/english-communication/${encodeURIComponent(unit.slug)}`}
                          className={`inline-flex items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold transition ${
                            isCurrent
                              ? "bg-indigo-600 text-white shadow-sm hover:bg-indigo-700"
                              : "border border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                          }`}
                        >
                          {meta.cta}
                        </Link>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
