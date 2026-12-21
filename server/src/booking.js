import { Refused } from './data.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const minutes = (hhmm) => {
  const [h, m] = hhmm.split(':');
  return h * 60 + +m;
};

/**
 * Refuse a visit that is in the past (new visits only) or outside the opening hours, in the clinic's time zone.
 * The rules are those of hoursFor() in src/core/select.js. Runs inside inClinic.
 * `appt` is { start (ms), dur (minutes), clinicianId }; `clinic` the clinic row.
 */
export async function assertBookable(db, clinic, { start, dur, clinicianId }, { isNew, now }) {
  // The form only offers future times; one slot of grace absorbs a clock that runs slow.
  if (isNew && start < now - clinic.slot_mins * 60000) throw new Refused(400, 'That time has already passed. Pick a later one.');
  // Weekday (0 = Sunday) and minutes after midnight on the clinic's clock.
  const { rows: [t] } = await db.query(
    'SELECT extract(dow FROM s)::int AS dow, (extract(hour FROM s) * 60 + extract(minute FROM s))::int AS at FROM (SELECT $1::timestamptz AT TIME ZONE $2 AS s) x',
    [new Date(start), clinic.timezone],
  );
  const day = clinic.hours[t.dow];
  if (!day || day.closed) throw new Refused(400, `The clinic is closed on ${WEEKDAYS[t.dow]}s.`);
  // An unknown clinician is left to the database's foreign key.
  const who = (await db.query('SELECT name, days FROM clinicians WHERE id = $1', [clinicianId])).rows[0];
  if (who && !who.days.includes(t.dow)) throw new Refused(400, `${who.name} doesn't work on ${WEEKDAYS[t.dow]}s.`);
  const [open, close, end] = [minutes(day.open), minutes(day.close), t.at + +dur];
  if (t.at < open) throw new Refused(400, `The clinic opens at ${day.open} (clinic time).`);
  if (end > close) throw new Refused(400, `The clinic closes at ${day.close} (clinic time).`);
  if (open < 12.5 * 60 && close > 13.5 * 60 && t.at < 13.5 * 60 && end > 12.5 * 60) throw new Refused(400, 'That time overlaps the lunch break, 12:30–13:30 (clinic time).');
}
