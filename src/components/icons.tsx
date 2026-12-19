/**
 * Small, friendly, colourful icons. Chunky rounded shapes, a soft highlight and
 * the odd little face — deliberately not "office" pictograms.
 */
type P = { size?: number; className?: string };

function Svg({ size = 16, className, children }: P & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={`wh-icon ${className || ''}`}>
      {children}
    </svg>
  );
}

const INK = '#3b2a4a';

/** Birthday cake with a wiggly frosting and three flickering candles. */
export function CakeIcon({ size = 16, className }: P) {
  return (
    <Svg size={size} className={`cake-icon ${className || ''}`}>
      <path d="M7 2.6c.9 1 .9 2 0 2.7-.9-.7-.9-1.7 0-2.7zM12 1.6c1 1.1 1 2.2 0 3-1-.8-1-1.9 0-3zM17 2.6c.9 1 .9 2 0 2.7-.9-.7-.9-1.7 0-2.7z" fill="#ffb020" />
      <rect x="6.3" y="6" width="1.4" height="4.5" rx=".7" fill="#60a5fa" />
      <rect x="11.3" y="5.2" width="1.4" height="5.3" rx=".7" fill="#f472b6" />
      <rect x="16.3" y="6" width="1.4" height="4.5" rx=".7" fill="#4ade80" />
      <rect x="3" y="10" width="18" height="11" rx="4" fill="#ffd1dc" />
      <path d="M3 13.5c1.5 0 1.5 2 3 2s1.5-2 3-2 1.5 2 3 2 1.5-2 3-2 1.5 2 3 2 1.5-2 3-2V12a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2z" fill="#fb7aa0" />
      <circle cx="7" cy="18" r=".9" fill="#60a5fa" /><circle cx="12" cy="18.6" r=".9" fill="#facc15" /><circle cx="17" cy="18" r=".9" fill="#4ade80" />
    </Svg>
  );
}

/** Three heads of different heights huddled together, all smiling. */
export function FamilyIcon(p: P) {
  const face = (cx: number, cy: number, r: number, fill: string) => (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={fill} />
      <circle cx={cx - r * 0.35} cy={cy - r * 0.1} r={r * 0.13} fill={INK} />
      <circle cx={cx + r * 0.35} cy={cy - r * 0.1} r={r * 0.13} fill={INK} />
      <path d={`M${cx - r * 0.38} ${cy + r * 0.25}q${r * 0.38} ${r * 0.38} ${r * 0.76} 0`} fill="none" stroke={INK} strokeWidth={r * 0.14} strokeLinecap="round" />
    </g>
  );
  return (
    <Svg {...p}>
      <path d="M1.5 22c0-4 2.5-6.5 5.5-6.5s4 1.5 5 1.5 2-1.5 5-1.5 5.5 2.5 5.5 6.5z" fill="#86efac" />
      {face(6.5, 10, 4.2, '#fdba74')}
      {face(17.5, 10, 4.2, '#fcd34d')}
      {face(12, 15.2, 3.2, '#f9a8d4')}
    </Svg>
  );
}

/** A friendly bell with a little wobble line on each side. */
export function BellIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M2.5 8.5c.4-2 1.4-3.6 2.8-4.7M21.5 8.5c-.4-2-1.4-3.6-2.8-4.7" fill="none" stroke="#fb923c" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M12 3a6 6 0 0 1 6 6v4.5l1.6 2.6c.4.7-.1 1.4-.8 1.4H5.2c-.7 0-1.2-.7-.8-1.4L6 13.5V9a6 6 0 0 1 6-6z" fill="#fcd34d" />
      <path d="M8.3 8.6a3.8 3.8 0 0 1 2.4-3.2" fill="none" stroke="#fff7d1" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="12" cy="20.2" r="2" fill="#fb923c" />
      <circle cx="12" cy="2.4" r="1.2" fill="#fb923c" />
    </Svg>
  );
}

/** A plump map pin with a heart cut-out. */
export function PinIcon(p: P) {
  return (
    <Svg {...p}>
      <ellipse cx="12" cy="21.6" rx="4.5" ry="1.2" fill="#000" opacity=".12" />
      <path d="M12 1.8c4.4 0 7.6 3.2 7.6 7.4 0 4.8-5.2 9.6-7 11.2a.9.9 0 0 1-1.2 0c-1.8-1.6-7-6.4-7-11.2 0-4.2 3.2-7.4 7.6-7.4z" fill="#f87171" />
      <path d="M12 13.2s-3.4-2-3.4-4.2c0-1.2.9-2 1.9-2 .7 0 1.2.4 1.5.9.3-.5.8-.9 1.5-.9 1 0 1.9.8 1.9 2 0 2.2-3.4 4.2-3.4 4.2z" fill="#fff" />
      <path d="M7.2 6.4a5.4 5.4 0 0 1 2.6-2.6" fill="none" stroke="#fecaca" strokeWidth="1.3" strokeLinecap="round" />
    </Svg>
  );
}

/** A curly-corded retro handset. */
export function PhoneIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M6.4 2.6 9 2.2c.6-.1 1.1.3 1.3.8l1 3.1c.2.6 0 1.2-.5 1.5L9.4 8.8a11 11 0 0 0 5.8 5.8l1.2-1.4c.4-.5 1-.7 1.5-.5l3.1 1c.6.2.9.7.8 1.3l-.4 2.6c-.2 1.1-1.1 1.9-2.2 1.9C10.5 19.5 4.5 13.5 4.5 5c0-1.1.8-2 1.9-2.4z" fill="#4ade80" />
      <path d="M6.2 5.2c.2 2.6 1 4.8 2.3 6.6" fill="none" stroke="#dcfce7" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M15 3.5c1.6.4 3 1.6 3.6 3.2M14.4 6.2c.8.2 1.4.8 1.6 1.6" fill="none" stroke="#60a5fa" strokeWidth="1.5" strokeLinecap="round" />
    </Svg>
  );
}

/** An envelope with a little heart seal. */
export function MailIcon(p: P) {
  return (
    <Svg {...p}>
      <rect x="2" y="5" width="20" height="14.5" rx="3.5" fill="#93c5fd" />
      <path d="M2.6 6.6 12 13.4l9.4-6.8" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M12 16.8s-2.2-1.3-2.2-2.8c0-.8.6-1.3 1.2-1.3.5 0 .8.3 1 .6.2-.3.5-.6 1-.6.6 0 1.2.5 1.2 1.3 0 1.5-2.2 2.8-2.2 2.8z" fill="#f472b6" />
    </Svg>
  );
}

/** Two hands, a "nice to meet you" with a little sparkle. */
export function MeetIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M1.8 9.5 5.5 6l4.3 1.4-2 2.4c-.6.8-.4 1.9.5 2.3.7.3 1.5.1 2-.5l1.3-1.5 6 5.6c.6.6.6 1.5 0 2-.6.6-1.5.5-2-.1l.3.3c.6.6.5 1.5-.1 2-.6.4-1.4.3-1.9-.2l-.4-.4c.5.6.4 1.4-.2 1.8-.6.4-1.3.3-1.8-.2L4.5 13.6z" fill="#fdba74" />
      <path d="M22.2 9.5 18.5 6l-4.6 1.2-1.6.5-3.3 4c-.4.5-.2 1.2.4 1.4.5.2 1 0 1.4-.4l1.5-1.8 5.8 5.4 3.4-3.4z" fill="#fcd34d" />
      <path d="M20 1.5v3M18.5 3h3" stroke="#4ade80" strokeWidth="1.4" strokeLinecap="round" />
    </Svg>
  );
}

/** A happy paw print. */
export function PawIcon(p: P) {
  return (
    <Svg {...p}>
      <ellipse cx="5" cy="10" rx="2.2" ry="2.8" fill="#c4a484" />
      <ellipse cx="9.2" cy="5.6" rx="2.2" ry="2.9" fill="#c4a484" />
      <ellipse cx="14.8" cy="5.6" rx="2.2" ry="2.9" fill="#c4a484" />
      <ellipse cx="19" cy="10" rx="2.2" ry="2.8" fill="#c4a484" />
      <path d="M12 11c3.2 0 6 3.4 6 6.2 0 2.2-1.8 3.3-3.4 3.3-1.2 0-1.7-.6-2.6-.6s-1.4.6-2.6.6C7.8 20.5 6 19.4 6 17.2 6 14.4 8.8 11 12 11z" fill="#a47551" />
      <circle cx="10.4" cy="15.6" r=".8" fill={INK} /><circle cx="13.6" cy="15.6" r=".8" fill={INK} />
      <path d="M10.6 17.6q1.4 1.1 2.8 0" fill="none" stroke={INK} strokeWidth=".9" strokeLinecap="round" />
    </Svg>
  );
}

/** A ring with a sparkling gem. */
export function RingIcon(p: P) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="15" r="6.5" fill="none" stroke="#fbbf24" strokeWidth="2.6" />
      <path d="M9 4.5h6l1.8 2.3L12 11 7.2 6.8z" fill="#93c5fd" />
      <path d="M9 4.5 12 11l3-6.5" fill="none" stroke="#dbeafe" strokeWidth=".9" />
      <path d="M20 2v2.6M18.7 3.3h2.6" stroke="#f472b6" strokeWidth="1.3" strokeLinecap="round" />
    </Svg>
  );
}

/** A plump star with rosy cheeks. */
export function StarIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M12 2.2c.5 0 .9.3 1.1.7l2.3 4.7 5.1.8c1 .1 1.4 1.4.7 2.1l-3.7 3.6.9 5.1c.2 1-.9 1.7-1.8 1.3L12 18.1l-4.6 2.4c-.9.5-2-.3-1.8-1.3l.9-5.1-3.7-3.6c-.7-.7-.3-2 .7-2.1l5.1-.8 2.3-4.7c.2-.4.6-.7 1.1-.7z" fill="#fcd34d" />
      <circle cx="10.2" cy="11.4" r=".9" fill={INK} /><circle cx="13.8" cy="11.4" r=".9" fill={INK} />
      <path d="M10.6 13.6q1.4 1.1 2.8 0" fill="none" stroke={INK} strokeWidth=".9" strokeLinecap="round" />
    </Svg>
  );
}

/** A little "remembered" flower (forget-me-not). */
export function FlowerIcon(p: P) {
  return (
    <Svg {...p}>
      {[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cx="12" cy="6.3" rx="3.4" ry="4.2" fill="#a5b4fc" transform={`rotate(${a} 12 12)`} />)}
      <circle cx="12" cy="12" r="3" fill="#fcd34d" />
    </Svg>
  );
}
