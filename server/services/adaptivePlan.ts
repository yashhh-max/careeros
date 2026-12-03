import { z } from 'zod';
import { WeeklyPlanItem } from '../../src/shared/types.js';

const VALID_DAYS = new Set([
  'mon', 'monday',
  'tue', 'tuesday',
  'wed', 'wednesday',
  'thu', 'thursday',
  'fri', 'friday',
  'sat', 'saturday',
  'sun', 'sunday',
]);

export const WEEKLY_PLAN_MODULES = ['Learning', 'Projects', 'Roadmap', 'Applications'] as const;
const VALID_MODULES = new Set<string>(WEEKLY_PLAN_MODULES);

export const MAX_WEEKLY_ID_LENGTH = 128;
export const MAX_WEEKLY_DAY_LENGTH = 32;
export const MAX_WEEKLY_FOCUS_LENGTH = 500;
export const MIN_WEEKLY_MINUTES = 1;
export const MAX_WEEKLY_MINUTES = 600;

export function isValidWeekday(day: string): boolean {
  return VALID_DAYS.has(day.trim().toLowerCase());
}

const WeeklyPlanItemBaseFields = {
  id: z.string().trim().min(1).max(MAX_WEEKLY_ID_LENGTH),
  day: z
    .string()
    .trim()
    .min(1)
    .max(MAX_WEEKLY_DAY_LENGTH)
    .refine(isValidWeekday, { message: 'Invalid weekday' }),
  focus: z.string().trim().min(1).max(MAX_WEEKLY_FOCUS_LENGTH),
  minutes: z.number().int().min(MIN_WEEKLY_MINUTES).max(MAX_WEEKLY_MINUTES),
  module: z.enum(WEEKLY_PLAN_MODULES),
};

export const GeneratedWeeklyPlanItemSchema = z.object({
  ...WeeklyPlanItemBaseFields,
  completed: z.literal(false).default(false),
});

export const SavedWeeklyPlanItemSchema = z.object({
  ...WeeklyPlanItemBaseFields,
  completed: z.boolean(),
});

export interface ScheduleValidationResult {
  valid: boolean;
  reason?: string;
}

export function validateWeeklyItemShape(item: unknown): { valid: boolean; reason?: string; dayKey?: string } {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { valid: false, reason: 'weeklyPlan item must be an object.' };
  }
  const candidate = item as Record<string, unknown>;
  if (
    typeof candidate.id !== 'string' ||
    !candidate.id.trim() ||
    candidate.id.trim().length > MAX_WEEKLY_ID_LENGTH
  ) {
    return { valid: false, reason: 'weeklyPlan item must have a non-empty string id.' };
  }
  if (
    typeof candidate.day !== 'string' ||
    candidate.day.trim().length > MAX_WEEKLY_DAY_LENGTH ||
    !isValidWeekday(candidate.day)
  ) {
    return { valid: false, reason: `Invalid weekday: ${String(candidate.day)}` };
  }
  if (
    typeof candidate.focus !== 'string' ||
    !candidate.focus.trim() ||
    candidate.focus.trim().length > MAX_WEEKLY_FOCUS_LENGTH
  ) {
    return { valid: false, reason: `Invalid focus for ${candidate.day}.` };
  }
  if (
    typeof candidate.minutes !== 'number' ||
    !Number.isInteger(candidate.minutes) ||
    candidate.minutes < MIN_WEEKLY_MINUTES ||
    candidate.minutes > MAX_WEEKLY_MINUTES
  ) {
    return {
      valid: false,
      reason: `Invalid duration (${String(candidate.minutes)}) for ${candidate.day}; must be a positive integer between ${MIN_WEEKLY_MINUTES} and ${MAX_WEEKLY_MINUTES}.`,
    };
  }
  if (typeof candidate.module !== 'string' || !VALID_MODULES.has(candidate.module)) {
    return { valid: false, reason: `Invalid module: ${String(candidate.module)}` };
  }
  if (typeof candidate.completed !== 'boolean') {
    return { valid: false, reason: `Invalid completed flag for ${candidate.id}.` };
  }
  return { valid: true, dayKey: candidate.day.trim().toLowerCase().slice(0, 3) };
}

export function validateAdaptiveSchedule(
  weeklyPlan: WeeklyPlanItem[],
  dailyMinutes: number,
  completedIds: Set<string> = new Set()
): ScheduleValidationResult {
  if (!Number.isInteger(dailyMinutes) || dailyMinutes < 10 || dailyMinutes > 600) {
    return { valid: false, reason: 'dailyMinutes must be an integer between 10 and 600.' };
  }
  if (!Array.isArray(weeklyPlan) || weeklyPlan.length > 21) {
    return { valid: false, reason: 'weeklyPlan exceeds maximum allowed items.' };
  }

  const seenIds = new Set<string>();
  const perDayMinutes = new Map<string, number>();

  for (const item of weeklyPlan) {
    const shape = validateWeeklyItemShape(item);
    if (!shape.valid || !shape.dayKey) {
      return { valid: false, reason: shape.reason };
    }
    if (seenIds.has(item.id)) {
      return { valid: false, reason: `Duplicate or empty weeklyPlan id: ${item.id}` };
    }
    if (completedIds.has(item.id)) {
      return { valid: false, reason: `Proposed id ${item.id} collides with completed work.` };
    }
    seenIds.add(item.id);

    if (!item.completed) {
      const nextTotal = (perDayMinutes.get(shape.dayKey) || 0) + item.minutes;
      if (nextTotal > dailyMinutes) {
        return {
          valid: false,
          reason: `Aggregate workload on ${item.day} (${nextTotal}m) exceeds daily budget (${dailyMinutes}m).`,
        };
      }
      perDayMinutes.set(shape.dayKey, nextTotal);
    }
  }

  return { valid: true };
}

export function validateWeeklyPlanState(weeklyPlan: WeeklyPlanItem[], dailyMinutes: number): ScheduleValidationResult {
  if (!Array.isArray(weeklyPlan) || weeklyPlan.length > 30) {
    return { valid: false, reason: 'weeklyPlan must be an array of at most 30 items.' };
  }
  const seenAllIds = new Set<string>();
  const completedIds = new Set<string>();
  const pendingItems: WeeklyPlanItem[] = [];

  for (const item of weeklyPlan) {
    const shape = validateWeeklyItemShape(item);
    if (!shape.valid) {
      return { valid: false, reason: shape.reason };
    }
    if (seenAllIds.has(item.id)) {
      return { valid: false, reason: `Duplicate weeklyPlan id: ${item.id}` };
    }
    seenAllIds.add(item.id);
    if (item.completed) {
      completedIds.add(item.id);
    } else {
      pendingItems.push(item);
    }
  }

  return validateAdaptiveSchedule(pendingItems, dailyMinutes, completedIds);
}
