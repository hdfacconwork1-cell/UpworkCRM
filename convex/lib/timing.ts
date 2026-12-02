// Upwork timing rules (SRS §4.3). Defaults below; Owner/Admin can publish a new
// version from Settings (timingRules table, effective-dated). Platform
// confirmations from the verified ledger always override these forecasts.
export const DAY_MS = 24 * 60 * 60 * 1000;

export type Timing = {
  reviewDays: number; // fixed-price: client review window after submission
  holdDays: number; // security hold after a release before funds are available
  hourlyDays: number; // hourly: week start → available (Mon–Sun week, invoiced Monday, review to Friday, available Wednesday)
  staleDays: number; // a PM forecast older than this is flagged
};

export const DEFAULT_TIMING: Timing = { reviewDays: 14, holdDays: 5, hourlyDays: 16, staleDays: 14 };

// Kept for readability in tests and copy; live code reads Timing.
export const FIXED_REVIEW_DAYS = DEFAULT_TIMING.reviewDays;
export const SECURITY_HOLD_DAYS = DEFAULT_TIMING.holdDays;
export const HOURLY_AVAILABLE_AFTER_DAYS = DEFAULT_TIMING.hourlyDays;
export const STALE_FORECAST_DAYS = DEFAULT_TIMING.staleDays;
