"use server";

import { z } from "zod";
import { loadTripPage } from "@/server/web";
import { CheckAnchor, CheckGone, dismissCheck, restoreCheck } from "@/server/services/check-service";
import { DeadlineGone, DeadlineId, markDeadlineDone, restoreDeadline } from "@/server/services/deadline-service";
import { markAttentionSeen } from "@/server/services/attention-service";
import { AccessDenied } from "@/domain/visibility/project";

export interface CheckResult {
  ok: boolean;
}

const Input = z.object({ tripId: z.string().uuid(), anchor: CheckAnchor });

async function run(raw: unknown, act: typeof dismissCheck): Promise<CheckResult> {
  const input = Input.parse(raw);
  const { ctx, requester } = await loadTripPage(input.tripId);
  try {
    await act(ctx, input.tripId, requester, input.anchor);
    return { ok: true };
  } catch (e) {
    if (e instanceof CheckGone || e instanceof AccessDenied) return { ok: false };
    throw e;
  }
}

export async function dismissCheckAction(raw: unknown): Promise<CheckResult> {
  return run(raw, dismissCheck);
}

export async function restoreCheckAction(raw: unknown): Promise<CheckResult> {
  return run(raw, restoreCheck);
}

const DeadlineInput = z.object({ tripId: z.string().uuid(), deadlineId: DeadlineId });

async function runDeadline(raw: unknown, act: typeof markDeadlineDone): Promise<CheckResult> {
  const input = DeadlineInput.parse(raw);
  const { ctx, requester } = await loadTripPage(input.tripId);
  try {
    await act(ctx, input.tripId, requester, input.deadlineId);
    return { ok: true };
  } catch (e) {
    if (e instanceof DeadlineGone || e instanceof AccessDenied) return { ok: false };
    throw e;
  }
}

export async function markDeadlineDoneAction(raw: unknown): Promise<CheckResult> {
  return runDeadline(raw, markDeadlineDone);
}

export async function restoreDeadlineAction(raw: unknown): Promise<CheckResult> {
  return runDeadline(raw, restoreDeadline);
}

const SeenInput = z.object({ tripId: z.string().uuid() });

export interface SeenResult {
  ok: boolean;
  marked: number;
}

export async function markAttentionSeenAction(raw: unknown): Promise<SeenResult> {
  const input = SeenInput.parse(raw);
  const { ctx, requester } = await loadTripPage(input.tripId);
  try {
    return { ok: true, marked: await markAttentionSeen(ctx, input.tripId, requester) };
  } catch (e) {
    if (e instanceof AccessDenied) return { ok: false, marked: 0 };
    throw e;
  }
}
