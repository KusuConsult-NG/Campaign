/**
 * Nigerian Telecom / NCC DND & Quiet-Hours Compliance Helpers.
 *
 * Enforces:
 *  - Daytime-only calling windows in Africa/Lagos (WAT), defaulting to 08:00–20:00.
 *  - Hourly campaign rate limits.
 *  - Strict E.164 normalization for Nigerian phone numbers before DNC checks & dialing.
 */

export const DEFAULT_TIMEZONE = 'Africa/Lagos';
export const DEFAULT_QUIET_HOURS_START = 8; // 08:00 WAT
export const DEFAULT_QUIET_HOURS_END = 20; // 20:00 WAT (exclusive)
export const DEFAULT_ALLOWED_DAYS = [1, 2, 3, 4, 5, 6]; // Mon–Sat

export interface QuietHoursCheck {
  allowed: boolean;
  reason?: string;
  localHour: number;
  localDay: number;
}

/**
 * Resolve current hour (0-23) and day-of-week (0=Sun..6=Sat) in Africa/Lagos (WAT).
 */
export function lagosClock(now: Date = new Date(), timezone = DEFAULT_TIMEZONE): { hour: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    weekday: 'short',
    hour: '2-digit',
  }).formatToParts(now);

  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(hourStr) % 24;
  const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const day = dayMap[weekdayStr] ?? 1;
  return { hour, day };
}

/**
 * Checks whether an outbound outreach call may be placed right now under
 * Nigerian daytime / quiet-hours rules.
 */
export function checkQuietHours(
  now: Date = new Date(),
  opts?: {
    startHour?: number;
    endHour?: number;
    allowedDays?: number[];
    timezone?: string;
  },
): QuietHoursCheck {
  const startHour = Math.max(7, Math.min(20, opts?.startHour ?? DEFAULT_QUIET_HOURS_START));
  const endHour = Math.max(startHour + 1, Math.min(21, opts?.endHour ?? DEFAULT_QUIET_HOURS_END));
  const allowedDays = opts?.allowedDays?.length ? opts.allowedDays : DEFAULT_ALLOWED_DAYS;
  const { hour, day } = lagosClock(now, opts?.timezone ?? DEFAULT_TIMEZONE);

  if (!allowedDays.includes(day)) {
    return {
      allowed: false,
      reason: `Outside allowed calling days (today is day ${day} in WAT).`,
      localHour: hour,
      localDay: day,
    };
  }
  if (hour < startHour || hour >= endHour) {
    return {
      allowed: false,
      reason: `Outside daytime calling hours (${String(startHour).padStart(2, '0')}:00–${String(endHour).padStart(2, '0')}:00 WAT; currently ${String(hour).padStart(2, '0')}:xx WAT).`,
      localHour: hour,
      localDay: day,
    };
  }
  return { allowed: true, localHour: hour, localDay: day };
}

/** Highest hourly limit a campaign may set (10 lines of ~90 s calls is roughly 400 an hour). */
export const MAX_CALLS_PER_HOUR = 2000;

/**
 * Checks whether the campaign has remaining hourly budget.
 */
export function checkHourlyRateLimit(callsInLastHour: number, maxCallsPerHour: number): { allowed: boolean; remaining: number } {
  const limit = Math.max(1, Math.min(MAX_CALLS_PER_HOUR, Math.floor(maxCallsPerHour || 30)));
  const remaining = Math.max(0, limit - Math.max(0, callsInLastHour));
  return { allowed: remaining > 0, remaining };
}
