"use client";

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
};

export type CriterionResult = {
  criterionKey: string;
  label: string;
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

export async function fetchCommunicationUnits(): Promise<StudentUnitSummary[]> {
  return apiClient.get<StudentUnitSummary[]>("v2/communication/units");
}

export async function fetchCommunicationUnit(slug: string): Promise<StudentUnitDetail> {
  return apiClient.get<StudentUnitDetail>(`v2/communication/units/${encodeURIComponent(slug)}`);
}

export async function markCommunicationLessonComplete(slug: string): Promise<StudentUnitDetail> {
  return apiClient.send<StudentUnitDetail>(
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
  contentType: string
): Promise<void> {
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
  durationSeconds: number
): Promise<AttemptResult> {
  return apiClient.send<AttemptResult>("post", `v2/communication/attempts/${attemptId}/submit`, {
    durationSeconds,
  });
}

export async function fetchCommunicationAttempt(attemptId: number): Promise<AttemptResult> {
  return apiClient.get<AttemptResult>(`v2/communication/attempts/${attemptId}`);
}
