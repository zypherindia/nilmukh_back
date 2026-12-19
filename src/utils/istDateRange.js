/** India Standard Time — used for daybook / account transaction date filters. */
const IST_TZ = 'Asia/Kolkata';

/**
 * Map an ISO timestamp or Date to a calendar date string (YYYY-MM-DD) in IST.
 * Safe for PostgreSQL `(timestamptz AT TIME ZONE 'Asia/Kolkata')::date` comparisons.
 */
function toIstCalendarDate(input) {
  if (input == null) return null;
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;

  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function formatTimeInISTNoSeconds(input) {
  if (input == null) return null;
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;

  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function formatDateInIST(input) {
  if (input == null) return null;
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;

  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

function formatDateTimeInIST(input) {
  const date = formatDateInIST(input);
  const time = formatTimeInISTNoSeconds(input);
  if (!date || !time) return null;
  return `${date}, ${time}`;
}

module.exports = {
  IST_TZ,
  toIstCalendarDate,
  formatTimeInISTNoSeconds,
  formatDateInIST,
  formatDateTimeInIST,
};
