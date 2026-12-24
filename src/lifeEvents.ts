/**
 * Life events that are really the start or end of time in a circle (v3.15). The Life events lane
 * keeps moments; these become bars instead:
 * - New job / Started school → an Employment / Education entry from that day.
 * - Retirement / Left job / Graduation → that day ends a current job or school (with a small
 *   labelled marker at the bar's end, and "Class of" set on a graduation).
 * - Moved → ends the current location(s) and starts the new one.
 */
import type { CircleLane } from './places';
import { isStudent, laneOfPlace } from './places';
import type { Database, TimelineItem } from './types';
import { laneOfItem } from './util';

export type Shortcut =
  | { kind: 'start'; lane: CircleLane; role: string; what: string }
  | { kind: 'end'; lane: CircleLane; label: string; what: string }
  | { kind: 'move' };

export function shortcutOf(eventType?: string): Shortcut | null {
  const e = (eventType || '').trim().toLowerCase();
  if (/^(new job|started (a )?(new )?job|first job|hired|started work(ing)?)$/.test(e)) return { kind: 'start', lane: 'lane-employment', role: 'Employee', what: 'workplace' };
  if (/^(started (school|college|university)|first day of (school|college)|enrolled)$/.test(e)) return { kind: 'start', lane: 'lane-education', role: 'Student', what: 'school' };
  if (/^(retire(ment|d)?)$/.test(e)) return { kind: 'end', lane: 'lane-employment', label: 'Retired', what: 'job' };
  if (/^(left (a |the |their |his |her )?job|quit( (a|the|their|his|her) job)?|laid off|job ended)$/.test(e)) return { kind: 'end', lane: 'lane-employment', label: 'Left', what: 'job' };
  if (/^(graduat(ion|ed))$/.test(e)) return { kind: 'end', lane: 'lane-education', label: 'Graduated', what: 'school' };
  if (/^(moved|moved (house|away|out|in)|relocated|new home)$/.test(e)) return { kind: 'move' };
  return null;
}

/** Someone's entries in a circle lane: open ones first (most recent start), then by latest end. */
export function stintsIn(db: Database, personId: string, lane: CircleLane): TimelineItem[] {
  const open = (t: TimelineItem) => !t.end || t.end === 'present';
  return db.timeline
    .filter((t) => t.personId === personId && t.placeId && laneOfItem(db, t) === lane)
    .sort((a, b) => Number(open(b)) - Number(open(a)) || (b.end === 'present' ? '9999' : b.end || b.start || '').localeCompare(a.end === 'present' ? '9999' : a.end || a.start || ''));
}

/** "Class of" to set when a graduation ends a school entry: the year, for a student (or no role yet). */
export const graduationCohort = (stint: TimelineItem, date: string) =>
  (!stint.role || isStudent(stint.role)) && /^\d{4}/.test(date) ? date.slice(0, 4) : undefined;

/** Old life events that a shortcut now covers, still sitting in Life events (for Tidy to fold in). */
export function foldableEvents(db: Database): { item: TimelineItem; sc: Shortcut }[] {
  const dismissed = new Set(db.dismissedTidy || []);
  return db.timeline.flatMap((item) => {
    if (item.laneId !== 'lane-events' || !item.start || dismissed.has(`fold:${item.id}`)) return [];
    const sc = shortcutOf(item.eventType);
    return sc ? [{ item, sc }] : [];
  });
}

/** Places a person could have moved to: locations first. */
export const locationNames = (db: Database) => db.places.filter((p) => laneOfPlace(p) === 'lane-locations').map((p) => p.name);

/**
 * The entry a Graduation / Retirement on `date` most likely ends: one going on that day (open, or
 * ending within a year of it), else the latest that started before it.
 */
export function likelyStint(stints: TimelineItem[], date: string): TimelineItem | undefined {
  const y = Number(date.slice(0, 4));
  const before = stints.filter((t) => !t.start || t.start <= date);
  return before.find((t) => !t.end || t.end === 'present' || Math.abs(Number(t.end.slice(0, 4)) - y) <= 1)
    || [...before].sort((a, b) => (b.start || '').localeCompare(a.start || ''))[0];
}
