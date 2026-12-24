import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Database, Person } from '../types';
import { divorcedPair, kinLinks } from '../kinship';
import { birthSurname, displayName } from '../util';
import { Avatar } from './ui';
import { PawIcon, RingIcon } from './icons';

/**
 * One family drawn as households: a bubble per couple (married, partners or divorced) or
 * single parent, holding their children. Lines run from the household someone grew up in to
 * the household they started, so you can see which families are joined by which marriage.
 */
export type Household = {
  key: string;
  partners: Person[];
  ex: boolean;
  /** parents are both linked to the children but not to each other */
  unlinked: boolean;
  children: Person[];
  pets: number;
  gen: number;
  name: string;
};
export type FamilyMapData = { households: Household[]; lines: { from: string; to: string }[]; others: Person[] };

/** The surname someone was born with: their first (oldest) previous name, else their name now. */
export { birthSurname };

/** "Rollin · Eklund": the name the couple kept first, then the married-in partner's birth name. */
export function householdName(partners: Person[]): string {
  const sorted = [...partners].sort((a, b) => Number(birthSurname(b) === b.lastName) - Number(birthSurname(a) === a.lastName));
  const names = [...new Set(sorted.map((p, i) => (i === 0 ? p.lastName || birthSurname(p) : birthSurname(p))).filter(Boolean))];
  return names.join(' · ') || displayName(partners[0]);
}

export function familyHouseholds(db: Database, people: Person[], gens: Map<string, number>): FamilyMapData {
  const humans = people.filter((p) => p.kind !== 'pet');
  const ids = new Set(humans.map((p) => p.id));
  const pets = new Set(people.filter((p) => p.kind === 'pet').map((p) => p.id));
  const byId = new Map(people.map((p) => [p.id, p]));
  const links = new Map(humans.map((p) => [p.id, kinLinks(db, p.id)]));
  const households = new Map<string, Household>();
  const coupleKey = (a: string, b: string) => [a, b].sort().join('+');
  const make = (pids: string[], ex = false, unlinked = false) => {
    const key = pids.length > 1 ? coupleKey(pids[0], pids[1]) : pids[0];
    let h = households.get(key);
    if (!h) {
      const partners = pids.map((id) => byId.get(id)!);
      h = { key, partners, ex, unlinked, children: [], pets: 0, gen: Math.min(...pids.map((id) => gens.get(id) ?? 0)), name: householdName(partners) };
      households.set(key, h);
    }
    return h;
  };
  // Couples, exes included: a marriage that ended still joins two families.
  const couplesOf = new Map<string, string[]>();
  for (const p of humans) {
    for (const l of links.get(p.id)!) {
      if (!ids.has(l.otherId) || !['spouse', 'partner', 'exspouse'].includes(l.kin)) continue;
      const k = coupleKey(p.id, l.otherId);
      if (!households.has(k)) make([p.id, l.otherId].sort((a, b) => (gens.get(a) ?? 0) - (gens.get(b) ?? 0) || (a < b ? -1 : 1)), l.kin === 'exspouse' || divorcedPair(db, p.id, l.otherId));
      couplesOf.set(p.id, [...new Set([...(couplesOf.get(p.id) || []), k])]);
    }
  }
  // Children go to their parents' household.
  const grewUpIn = new Map<string, string>();
  for (const c of humans) {
    const parents = links.get(c.id)!.filter((l) => l.kin === 'parent' && ids.has(l.otherId)).map((l) => l.otherId);
    if (!parents.length) continue;
    let h: Household | undefined;
    if (parents.length > 1) {
      for (let i = 0; i < parents.length && !h; i++) for (let j = i + 1; j < parents.length && !h; j++) h = households.get(coupleKey(parents[i], parents[j]));
      h ||= make(parents.slice(0, 2), false, true);
    } else {
      const own = couplesOf.get(parents[0]) || [];
      h = own.length === 1 ? households.get(own[0])! : make([parents[0]]);
    }
    h.children.push(c);
    grewUpIn.set(c.id, h.key);
  }
  // A divorced couple with no children together isn't a household of the family: each of them
  // still shows where they grew up (or with a later partner), just not as a couple.
  for (const [k, h] of [...households]) {
    if (!h.ex || h.children.length) continue;
    households.delete(k);
    for (const p of h.partners) couplesOf.set(p.id, (couplesOf.get(p.id) || []).filter((x) => x !== k));
  }
  for (const h of households.values()) {
    // Whoever grew up in this family first (Phil before Nanning).
    h.partners.sort((a, b) => Number(grewUpIn.has(b.id)) - Number(grewUpIn.has(a.id)));
    h.children.sort((a, b) => (a.birthday || '9').localeCompare(b.birthday || '9'));
    const owners = new Set(h.partners.map((p) => p.id));
    h.pets = [...pets].filter((pet) => kinLinks(db, pet).some((l) => owners.has(l.otherId))).length;
  }
  // A line from where each partner grew up to the household they started.
  const lines: FamilyMapData['lines'] = [];
  for (const h of households.values()) for (const p of h.partners) {
    const from = grewUpIn.get(p.id);
    if (from && from !== h.key) lines.push({ from, to: h.key });
  }
  const placed = new Set<string>();
  for (const h of households.values()) { h.partners.forEach((p) => placed.add(p.id)); h.children.forEach((p) => placed.add(p.id)); }
  // Someone whose only tie to this family is a divorce with no children (an uncle's ex) isn't shown.
  const onlyAnEx = (p: Person) => links.get(p.id)!.filter((l) => ids.has(l.otherId)).every((l) => l.kin === 'exspouse' || divorcedPair(db, p.id, l.otherId));
  const others = humans.filter((p) => !placed.has(p.id) && !onlyAnEx(p));
  return { households: [...households.values()], lines, others };
}

/** Rows by generation; each household sits under the household its partners grew up in. */
function arrange(data: FamilyMapData): Household[][] {
  const gens = [...new Set(data.households.map((h) => h.gen))].sort((a, b) => a - b);
  const rows = gens.map((g) => data.households.filter((h) => h.gen === g));
  const pos = new Map<string, number>();
  const parentsOf = (k: string) => data.lines.filter((l) => l.to === k).map((l) => l.from);
  const sharesPerson = (a: Household, b: Household) => a.partners.some((p) => b.partners.some((q) => q.id === p.id));
  rows.forEach((row, ri) => {
    const key = (h: Household): number => {
      const ps = parentsOf(h.key).filter((k) => pos.has(k));
      if (ps.length) return ps.reduce((s, k) => s + pos.get(k)!, 0) / ps.length;
      const twin = row.find((o) => o !== h && sharesPerson(o, h) && parentsOf(o.key).some((k) => pos.has(k)));
      return twin ? key(twin) + 0.01 : ri === 0 ? 0 : 1e6;
    };
    const keys = new Map(row.map((h) => [h.key, key(h)]));
    row.sort((a, b) => keys.get(a.key)! - keys.get(b.key)! || b.children.length - a.children.length);
    // Someone married twice: keep both households side by side.
    for (let i = 0; i < row.length; i++) {
      const j = row.findIndex((o, oi) => oi > i + 1 && sharesPerson(o, row[i]));
      if (j > 0) row.splice(i + 1, 0, ...row.splice(j, 1));
    }
    row.forEach((h, i) => pos.set(h.key, i / Math.max(1, row.length - 1)));
  });
  return rows;
}

export function FamilyMap({ data, colorBase = 0 }: { data: FamilyMapData; colorBase?: number }) {
  const rows = useMemo(() => arrange(data), [data]);
  const box = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ d: string; key: string }[]>([]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const base = el.getBoundingClientRect();
      const at = (k: string) => el.querySelector<HTMLElement>(`[data-hh="${CSS.escape(k)}"]`)?.getBoundingClientRect();
      const out: { d: string; key: string }[] = [];
      for (const l of data.lines) {
        const a = at(l.from), b = at(l.to);
        if (!a || !b) continue;
        const x1 = a.left + a.width / 2 - base.left, y1 = a.bottom - base.top;
        const x2 = b.left + b.width / 2 - base.left, y2 = b.top - base.top;
        const my = (y1 + y2) / 2;
        out.push({ key: l.from + '>' + l.to, d: `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}` });
      }
      setPaths(out);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [data, rows]);
  const colour = new Map<string, number>();
  let n = colorBase;
  rows.flat().forEach((h) => colour.set(h.key, n++ % 6));
  return (
    <div className="family-map" ref={box}>
      <svg className="fm-lines" aria-hidden="true">
        {paths.map((p) => <path key={p.key} d={p.d} />)}
      </svg>
      {rows.map((row, ri) => (
        <div className="fm-row" key={ri}>
          {row.map((h) => {
            const first = h.partners.map((p) => p.firstName || displayName(p));
            return (
              <a key={h.key} data-hh={h.key} href={`#/families/${h.partners[0].id}`}
                className={`fm-house fb-${colour.get(h.key)} ${h.ex ? 'ex' : ''}`}
                title={`${first.join(' & ')}${h.ex ? ' (divorced / separated)' : ''}${h.children.length ? ` · ${h.children.length} ${h.children.length === 1 ? 'child' : 'children'}` : ''} — open the tree`}>
                <span className="fm-name">{h.name}</span>
                <span className="fm-couple">
                  {h.partners.map((p, i) => (
                    <span key={p.id} className="fm-partner">
                      {i > 0 && <span className={`fm-join ${h.ex ? 'ex' : ''}`} title={h.ex ? 'Divorced / separated' : h.unlinked ? 'Parents together' : 'Married / partners'}>{h.unlinked ? '&' : h.ex ? '×' : <RingIcon size={14} />}</span>}
                      <Avatar person={p} size={34} />
                      <span>{first[i]}</span>
                    </span>
                  ))}
                </span>
                {h.ex && <span className="fm-ex">divorced / separated</span>}
                {(h.children.length > 0 || h.pets > 0) && (
                  <span className="fm-kids">
                    {h.children.map((c) => <span key={c.id} className="fm-kid" title={displayName(c)}><Avatar person={c} size={22} />{c.firstName || displayName(c)}</span>)}
                    {h.pets > 0 && <span className="fm-kid"><PawIcon size={13} /> {h.pets}</span>}
                  </span>
                )}
              </a>
            );
          })}
        </div>
      ))}
      {data.others.length > 0 && (
        <div className="fm-others muted small">
          Also in this family (no parents or partner linked yet):{' '}
          {data.others.map((p, i) => <span key={p.id}>{i > 0 && ', '}<a href={`#/families/${p.id}`}>{displayName(p)}</a></span>)}
        </div>
      )}
    </div>
  );
}
