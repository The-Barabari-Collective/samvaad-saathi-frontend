"use client";

import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-config/src/instance";

export type ProgressStatus =
  | "locked"
  | "not_started"
  | "in_progress"
  | "assessment_processing"
  | "completed";

export type AttemptStatus =
  | "started"
  | "audio_uploaded"
  | "submitted"
  | "processing"
  | "scored"
  | "failed";

export type StudentUnitSummary = {
  id: number;
  position: number;
  slug: string;
  title: string;
  progressStatus: ProgressStatus;
  lessonCompleted: boolean;
  assessmentPassed: boolean;
  bestScore: number | null;
};

export type StudentCriterion = {
  criterionKey: string;
  label: string;
  weight: number;
};

export type StudentUnitDetail = {
  id: number;
  position: number;
  slug: string;
  title: string;
  introContent: string;
  tipsJson: string[];
  youtubeVideoId: string | null;
  videoRequired: boolean;
  assessmentInstructions: string;
  minDurationSec: number;
  maxDurationSec: number;
  passingPercentage: number;
  progressStatus: ProgressStatus;
  lessonCompleted: boolean;
  assessmentPassed: boolean;
  bestScore: number | null;
  criteria: StudentCriterion[];
  latestAttempt: AttemptResult | null;
};

export type StartAttemptResponse = {
  attemptId: number;
  status: AttemptStatus;
  audioObjectKey: string;
  uploadUrl: string;
  uploadFields?: Record<string, string>;
  maxAudioBytes?: number;
};

export type EvaluationType =
  | "llm_rubric"
  | "llm_star"
  | "formula_wpm"
  | "formula_pacing"
  | "formula_filler";

export type EvaluatorKind = "rubric" | "star";

export type StarAttributeKey = "situation" | "task" | "action" | "result";

export type StarComponentResult = {
  score: number;
  weight: number;
  weighted_score: number;
  feedback: string;
  evidence_quotes: string[];
};

export type StarResult = {
  framework: "star";
  framework_version: 1;
  star_breakdown: Record<StarAttributeKey, StarComponentResult>;
};

const STAR_KEYS: readonly StarAttributeKey[] = ["situation", "task", "action", "result"];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStarComponentResult(value: unknown): value is StarComponentResult {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    isFiniteNumber(obj.score) &&
    isFiniteNumber(obj.weight) &&
    isFiniteNumber(obj.weighted_score) &&
    typeof obj.feedback === "string" &&
    Array.isArray(obj.evidence_quotes) &&
    obj.evidence_quotes.every((q) => typeof q === "string")
  );
}

/** Validate rawValueJson against the snake_case STAR payload returned by the backend. */
export function isStarResult(raw: unknown): raw is StarResult {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  if (obj.framework !== "star" || obj.framework_version !== 1) return false;
  if (!obj.star_breakdown || typeof obj.star_breakdown !== "object") return false;
  const breakdown = obj.star_breakdown as Record<string, unknown>;
  return STAR_KEYS.every((key) => isStarComponentResult(breakdown[key]));
}

/** Safely parse a STAR breakdown from CriterionResult.rawValueJson, returning null if malformed or legacy. */
export function parseStarResult(raw: unknown): StarResult | null {
  return isStarResult(raw) ? raw : null;
}

export type CriterionResult = {
  criterionKey: string;
  label: string;
  evaluationType?: EvaluationType | null;
  evaluatorKind?: EvaluatorKind | null;
  weightSnapshot: number;
  score: number;
  weightedScore: number;
  feedback: string;
  rawValueJson: Record<string, unknown>;
};

export type AttemptResult = {
  attemptId: number;
  unitId: number;
  status: AttemptStatus;
  failureCode: string | null;
  transcript: string | null;
  durationSeconds: number | null;
  finalScore: number | null;
  passed: boolean | null;
  nextUnitUnlocked: boolean;
  criterionResults: CriterionResult[];
  createdAt: string;
  completedAt: string | null;
};

export type StudentProgressResponse = {
  unitId: number;
  status: ProgressStatus;
  lessonCompleted: boolean;
  assessmentPassed: boolean;
  bestScore: number | null;
};

export async function fetchCommunicationUnits(): Promise<StudentUnitSummary[]> {
  return apiClient.get<StudentUnitSummary[]>("v2/communication/units");
}

export const COMMUNICATION_UNITS_QUERY_KEY = ["student-communication-units"] as const;

export function useCommunicationUnits(enabled = true) {
  return useQuery({
    queryKey: COMMUNICATION_UNITS_QUERY_KEY,
    queryFn: fetchCommunicationUnits,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export async function fetchCommunicationUnit(slug: string): Promise<StudentUnitDetail> {
  return apiClient.get<StudentUnitDetail>(`v2/communication/units/${encodeURIComponent(slug)}`);
}

export async function markCommunicationLessonComplete(
  slug: string
): Promise<StudentProgressResponse> {
  return apiClient.send<StudentProgressResponse>(
    "post",
    `v2/communication/units/${encodeURIComponent(slug)}/progress`,
    { lessonCompleted: true }
  );
}

export async function createCommunicationAttempt(
  slug: string,
  clientSubmissionId: string,
  contentType: string
): Promise<StartAttemptResponse> {
  return apiClient.send<StartAttemptResponse>(
    "post",
    `v2/communication/units/${encodeURIComponent(slug)}/attempts`,
    { clientSubmissionId, contentType }
  );
}

export async function uploadAudioToPresignedUrl(
  uploadUrl: string,
  audioBlob: Blob,
  contentType: string,
  uploadFields?: Record<string, string>,
  maxAudioBytes?: number
): Promise<void> {
  if (maxAudioBytes && audioBlob.size > maxAudioBytes) {
    const maxMb = Math.round(maxAudioBytes / (1024 * 1024));
    throw new Error(`Recording exceeds the ${maxMb} MB upload limit.`);
  }
  if (uploadFields && Object.keys(uploadFields).length > 0) {
    const formData = new FormData();
    for (const [key, value] of Object.entries(uploadFields)) {
      formData.append(key, value);
    }
    formData.append("file", audioBlob);
    const res = await fetch(uploadUrl, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      throw new Error(`Audio upload failed (${res.status})`);
    }
    return;
  }
  const res = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: audioBlob,
  });
  if (!res.ok) {
    throw new Error(`Audio upload failed (${res.status})`);
  }
}

export async function submitCommunicationAttempt(
  attemptId: number,
  durationSeconds?: number | null
): Promise<AttemptResult> {
  const body =
    typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0
      ? { durationSeconds }
      : {};
  return apiClient.send<AttemptResult>(
    "post",
    `v2/communication/attempts/${attemptId}/submit`,
    body
  );
}

export async function fetchCommunicationAttempt(attemptId: number): Promise<AttemptResult> {
  return apiClient.get<AttemptResult>(`v2/communication/attempts/${attemptId}`);
}
