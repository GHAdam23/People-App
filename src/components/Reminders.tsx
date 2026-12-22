import { saveTimelineItem } from '../actions';
import { useDB } from '../store';
import { daysUntilAnniversary, displayName, dueText, dueToReachOut, todayISO, uid, yearlyBirthday } from '../util';
import { CakeIcon } from './Timeline';
import { Avatar } from './ui';

/**
 * Who to reach out to: only people you chose "Keep in touch" for, when they're due.
 * `compact` = the strip at the top of the people list on phones (also shows birthdays this week).
 */
export function ReachOut({ compact = false }: { compact?: boolean }) {
  const db = useDB();
  const due = dueToReachOut(db);
  const contacted = (personId: string) => {
    const last = db.timeline
      .filter((t) => t.personId === personId && t.eventType === 'Last contacted')
      .sort((a, b) => b.start.localeCompare(a.start))[0];
    saveTimelineItem(last ? { ...last, start: todayISO() }
      : { id: uid(), personId, laneId: 'lane-events', start: todayISO(), end: '', eventType: 'Last contacted', note: '' });
  };
  const birthdays = compact
    ? db.people.map((p) => ({ p, days: daysUntilAnniversary(yearlyBirthday(p)) })).filter((x) => x.days !== null && x.days <= 7).sort((a, b) => a.days! - b.days!)
    : [];
  const anyCadence = db.people.some((p) => p.keepInTouch);

  if (compact && !due.length && !birthdays.length) return null;
  return (
    <div className={compact ? 'reach-strip' : ''}>
      {!compact && <h3>Time to reach out</h3>}
      {!compact && !due.length && (
        <p className="muted small">
          {anyCadence ? 'Nobody’s due right now.' : 'Choose 🔔 “Keep in touch” on someone’s page (every month, every 3 months…) and they’ll show up here when it’s been too long. Everyone else stays quiet.'}
        </p>
      )}
      <ul className="mini-list reach-list">
        {due.map(({ person, dueIn }) => (
          <li key={person.id}>
            <a href={`#/person/${person.id}`}><Avatar person={person} size={24} /> {displayName(person)}</a>
            <span className={`small ${dueIn < 0 ? 'overdue' : 'muted'}`}>{dueText(dueIn)}</span>
            <button className="small" onClick={() => contacted(person.id)} title="Log that you were in touch today">✓ Done</button>
          </li>
        ))}
        {birthdays.map(({ p, days }) => (
          <li key={`b${p.id}`}>
            <a href={`#/person/${p.id}`}><Avatar person={p} size={24} /> {displayName(p)}</a>
            <span className="small muted"><CakeIcon size={13} /> {days === 0 ? 'birthday today' : `birthday in ${days} day${days === 1 ? '' : 's'}`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
