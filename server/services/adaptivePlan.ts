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

export interface ScheduleValidationResult {
  valid: boolean;
  reason?: string;
}

export function validateAdaptiveSchedule(
  weeklyPlan: WeeklyPlanItem[],
  dailyMinutes: number,
  completedIds: Set<string> = new Set()
): ScheduleValidationResult {
  if (!Number.isInteger(dailyMinutes) || dailyMinutes < 10 || dailyMinutes > 600) {
    return { valid: false, reason: 'dailyMinutes must be an integer between 10 and 600.' };
  }
  if (weeklyPlan.length > 21) {
    return { valid: false, reason: 'weeklyPlan exceeds maximum allowed items.' };
  }

  const seenIds = new Set<string>();
  const perDayMinutes = new Map<string, number>();

  for (const item of weeklyPlan) {
    if (!item.id || seenIds.has(item.id)) {
      return { valid: false, reason: `Duplicate or empty weeklyPlan id: ${item.id}` };
    }
    if (completedIds.has(item.id)) {
      return { valid: false, reason: `Proposed id ${item.id} collides with completed work.` };
    }
    seenIds.add(item.id);

    const dayKey = item.day.trim().toLowerCase().slice(0, 3);
    if (!VALID_DAYS.has(item.day.trim().toLowerCase())) {
      return { valid: false, reason: `Invalid weekday: ${item.day}` };
    }

    if (!Number.isInteger(item.minutes) || item.minutes < 1) {
      return { valid: false, reason: `Invalid duration (${item.minutes}) for ${item.day}; must be >= 1 minute.` };
    }

    if (!item.completed) {
      const nextTotal = (perDayMinutes.get(dayKey) || 0) + item.minutes;
      if (nextTotal > dailyMinutes) {
        return {
          valid: false,
          reason: `Aggregate workload on ${item.day} (${nextTotal}m) exceeds daily budget (${dailyMinutes}m).`,
        };
      }
      perDayMinutes.set(dayKey, nextTotal);
    }
  }

  return { valid: true };
}
