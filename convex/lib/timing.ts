// Upwork timing defaults (SRS §4.3). Configurable in Phase 6; platform
// confirmations from the verified ledger always override these forecasts.
export const DAY_MS = 24 * 60 * 60 * 1000;
export const FIXED_REVIEW_DAYS = 14;
export const SECURITY_HOLD_DAYS = 5;
// Hourly: Mon–Sun UTC week → invoiced Monday → review to Friday → available
// the following Wednesday = week start + 16 days.
export const HOURLY_AVAILABLE_AFTER_DAYS = 16;
export const STALE_FORECAST_DAYS = 14;
