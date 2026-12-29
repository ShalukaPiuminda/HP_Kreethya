'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/lib/theme';

export type DayPart = 'morning' | 'afternoon' | 'evening' | 'night';

export function dayPartFor(date: Date): DayPart {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 16) return 'afternoon';
  if (hour >= 16 && hour < 20) return 'evening';
  return 'night';
}

const COPY: Record<DayPart, { greeting: string; line: string }> = {
  morning: { greeting: 'Good morning', line: 'Here is how the branch is starting the day.' },
  afternoon: { greeting: 'Good afternoon', line: 'Here is how today is going so far.' },
  evening: { greeting: 'Good evening', line: 'Here is how the day went.' },
  night: { greeting: 'Good night', line: 'Working late? Here is the latest picture.' },
};

/**
 * Each sky is a natural vertical gradient plus one soft, heavily blurred light
 * source (low warm sun, high midday sun, setting sun, moonlight). No outlines or
 * shapes, so it reads as atmosphere rather than illustration.
 */
const SKY: Record<
  DayPart,
  { sky: string; light: string; lightPosition: string; haze: string; text: 'dark' | 'light' }
> = {
  morning: {
    sky: 'linear-gradient(180deg, #d9e4f1 0%, #ebe6ea 45%, #f6e3d3 100%)',
    light: 'radial-gradient(closest-side, rgba(255, 206, 150, 0.85), rgba(255, 196, 140, 0.35) 55%, transparent)',
    lightPosition: 'right-[7%] -bottom-[60%] h-[150%] w-[38%]',
    haze: 'radial-gradient(60% 80% at 15% 100%, rgba(236, 190, 185, 0.35), transparent 70%)',
    text: 'dark',
  },
  afternoon: {
    sky: 'linear-gradient(180deg, #c9dcf0 0%, #dce8f4 55%, #edf3f9 100%)',
    light: 'radial-gradient(closest-side, rgba(255, 250, 230, 0.95), rgba(255, 244, 214, 0.45) 50%, transparent)',
    lightPosition: 'right-[15%] -top-[70%] h-[160%] w-[34%]',
    haze: 'radial-gradient(70% 90% at 0% 0%, rgba(186, 214, 240, 0.45), transparent 70%)',
    text: 'dark',
  },
  evening: {
    sky: 'linear-gradient(180deg, #3c3f66 0%, #6d5876 40%, #b5747a 75%, #e0a07f 100%)',
    light: 'radial-gradient(closest-side, rgba(255, 180, 120, 0.8), rgba(240, 140, 110, 0.35) 55%, transparent)',
    lightPosition: '-left-[4%] -bottom-[70%] h-[160%] w-[40%]',
    haze: 'radial-gradient(60% 80% at 100% 0%, rgba(40, 44, 90, 0.45), transparent 70%)',
    text: 'light',
  },
  night: {
    sky: 'linear-gradient(180deg, #0c1322 0%, #141d36 55%, #1f2a4d 100%)',
    light: 'radial-gradient(closest-side, rgba(196, 208, 245, 0.28), rgba(150, 165, 220, 0.1) 60%, transparent)',
    lightPosition: 'right-[11%] -top-[40%] h-[140%] w-[30%]',
    haze: 'radial-gradient(70% 90% at 0% 100%, rgba(67, 56, 202, 0.25), transparent 70%)',
    text: 'light',
  },
};

/**
 * Dark-theme skies for the after-dark parts of the day. Morning and afternoon keep
 * their bright daylight skies in the dark theme too (a dark sky always reads as
 * night); the banner mask dissolves them into the dark page from the bottom.
 *  - evening: violet dusk over a smouldering sunset on the left
 *  - night: near-black sky, moonlight and a faint aurora
 */
type DarkPart = 'evening' | 'night';
const isDarkPart = (part: DayPart): part is DarkPart => part === 'evening' || part === 'night';

const DARK_SKY: Record<DarkPart, { sky: string; light: string; lightPosition: string; haze: string }> = {
  evening: {
    sky: 'linear-gradient(180deg, #100d26 0%, #241839 42%, #4a2343 76%, #763b3a 100%)',
    light: 'radial-gradient(closest-side, rgba(255, 140, 90, 0.5), rgba(220, 90, 90, 0.2) 55%, transparent)',
    lightPosition: '-left-[4%] -bottom-[70%] h-[160%] w-[40%]',
    haze: 'radial-gradient(60% 80% at 100% 0%, rgba(30, 30, 80, 0.5), transparent 70%)',
  },
  night: {
    sky: 'linear-gradient(180deg, #050914 0%, #0a1124 55%, #111a35 100%)',
    light: 'radial-gradient(closest-side, rgba(196, 208, 245, 0.22), rgba(150, 165, 220, 0.08) 60%, transparent)',
    lightPosition: 'right-[11%] -top-[40%] h-[140%] w-[30%]',
    haze:
      'radial-gradient(50% 70% at 20% 0%, rgba(45, 212, 191, 0.12), transparent 70%), radial-gradient(60% 80% at 45% 10%, rgba(99, 102, 241, 0.16), transparent 70%)',
  },
};

// Sparse, faint stars for the night sky (x%, y%, size px, delay s).
const STARS: [number, number, number, number][] = [
  [8, 18, 1.5, 0], [17, 42, 1, 1.4], [26, 12, 1, 2.6], [38, 30, 1.5, 0.8], [47, 10, 1, 3.1],
  [55, 38, 1, 1.9], [63, 16, 1.5, 0.3], [71, 44, 1, 2.2], [93, 34, 1, 1.1], [33, 52, 1, 2.9],
];

const dateFormat = new Intl.DateTimeFormat('en-LK', { weekday: 'long', day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat('en-LK', { hour: 'numeric', minute: '2-digit' });

/**
 * Compact time-of-day greeting that bleeds to the edges of the content area and
 * fades into the page. The clock is read on the client only.
 * Preview a scene with /dashboard?greeting=morning|afternoon|evening|night.
 */
export function GreetingHero({
  name,
  badges,
  actions,
  topSlot,
}: {
  name?: string;
  badges?: string[];
  actions?: React.ReactNode;
  /** Shown above the greeting, on top of the sky (e.g. the open cashier session banner). */
  topSlot?: React.ReactNode;
}) {
  const [now, setNow] = useState<Date | null>(null);
  const [preview, setPreview] = useState<DayPart | null>(null);

  useEffect(() => {
    const first = window.setTimeout(() => {
      setNow(new Date());
      const value = new URLSearchParams(window.location.search).get('greeting');
      if (value && value in COPY) setPreview(value as DayPart);
    }, 0);
    const tick = window.setInterval(() => setNow(new Date()), 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(tick);
    };
  }, []);

  // Bleed to the edges of the scrolling <main>, not just the max-width content column,
  // and pad the text back so it lines up with the page content below.
  const sectionRef = useRef<HTMLElement>(null);
  const [bleed, setBleed] = useState<{ left: number; right: number } | null>(null);
  useEffect(() => {
    const section = sectionRef.current;
    const column = section?.parentElement;
    const main = section?.closest('main');
    if (!section || !column || !main) return;

    const measure = () => {
      const mainRect = main.getBoundingClientRect();
      const columnRect = column.getBoundingClientRect();
      // clientWidth excludes the vertical scrollbar.
      const left = Math.max(0, Math.round(columnRect.left - mainRect.left));
      const right = Math.max(0, Math.round(mainRect.left + main.clientWidth - columnRect.right));
      setBleed((current) => (current?.left === left && current?.right === right ? current : { left, right }));
    };
    const frame = window.requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    observer.observe(column);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  const part = now ? preview ?? dayPartFor(now) : null;
  const darkTheme = useTheme().resolved === 'dark';
  // In the dark theme only evening and night swap to their dark skies; daylight
  // skies stay bright (with dark text) and fade into the dark page below.
  const darkScene = darkTheme && part !== null && isDarkPart(part);
  const scene = part ? (darkScene && isDarkPart(part) ? DARK_SKY[part] : SKY[part]) : null;
  const light = part ? darkScene || SKY[part].text === 'light' : false;
  const stars = part ? (darkScene && isDarkPart(part) ? DARK_STARS[part] : part === 'night' ? 1 : 0) : 0;

  return (
    <section
      ref={sectionRef}
      className={`greeting-hero relative -mt-4 sm:-mt-6 lg:-mt-8 ${bleed ? '' : '-mx-4 sm:-mx-6 lg:-mx-8'}`}
      style={bleed ? { marginLeft: -bleed.left, marginRight: -bleed.right } : undefined}
      aria-label="Greeting"
    >
      {/* Sky layers, masked so they dissolve into the page background below. Only this
          layer clips, so popovers in `actions` (e.g. the period menu) can extend past the hero. */}
      <div className={`gh-mask absolute inset-0 overflow-hidden ${darkTheme && part && !darkScene ? 'gh-mask-late' : ''}`} aria-hidden>
        {part && scene && (
          // Keyed by theme so switching themes fades the new sky in.
          <div key={darkScene ? 'dark' : 'light'} className={`gh-fade-in absolute inset-0 ${darkTheme && !darkScene ? 'gh-day-on-dark' : ''}`}>
            <div className="absolute inset-0" style={{ background: scene.sky }} />
            <div className="absolute inset-0" style={{ background: scene.haze }} />
            <div
              className={`gh-breathe absolute rounded-full blur-2xl ${scene.lightPosition}`}
              style={{ background: scene.light }}
            />
            {stars > 0 && (
              <div className="absolute inset-0" style={{ opacity: stars }}>
                {STARS.map(([x, y, size, delay]) => (
                  <span
                    key={`${x}-${y}`}
                    className="gh-twinkle absolute rounded-full bg-[#fff]"
                    style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, animationDelay: `${delay}s` }}
                  />
                ))}
              </div>
            )}
            <SkyDetails
              body={darkScene && isDarkPart(part) ? DARK_BODIES[part] : BODIES[part]}
              clouds={darkScene && isDarkPart(part) ? DARK_CLOUDS[part] : CLOUDS[part]}
            />
          </div>
        )}
      </div>

      {/* Above the actions row (z-20) so menus opened here, e.g. the branch pickers, are not covered by it. */}
      {topSlot && (
        <div
          className={`relative z-30 pt-4 empty:hidden sm:pt-5 ${bleed ? '' : 'px-4 sm:px-6 lg:px-8'}`}
          style={bleed ? { paddingLeft: bleed.left, paddingRight: bleed.right } : undefined}
        >
          {topSlot}
        </div>
      )}
      <div
        className={`relative flex flex-col gap-4 pb-10 pt-6 lg:flex-row lg:items-start lg:justify-between lg:pb-12 lg:pt-7 ${bleed ? '' : 'px-4 sm:px-6 lg:px-8'}`}
        style={bleed ? { paddingLeft: bleed.left, paddingRight: bleed.right } : undefined}
      >
        {/* Dark text on daylight skies uses literal colours: the dark theme remaps the
            slate palette, which would turn it light against the bright sky. */}
        <div className={`min-w-0 transition-opacity duration-700 ${part ? 'opacity-100' : 'opacity-0'}`}>
          <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-medium ${light ? 'text-white/75' : 'text-[#475569]'}`}>
            {now && (
              <span>
                {dateFormat.format(now)} · {timeFormat.format(now)}
              </span>
            )}
            {badges?.map((badge) => (
              <span
                key={badge}
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset backdrop-blur-sm ${
                  light ? 'bg-white/10 text-white/90 ring-white/20' : 'bg-[rgb(255_255_255/0.55)] text-[#334155] ring-[rgb(15_23_42/0.06)]'
                }`}
              >
                {badge}
              </span>
            ))}
          </div>
          <h1 className={`mt-2 text-2xl font-semibold tracking-tight sm:text-[1.75rem] ${light ? 'text-white' : 'text-[#0f172a]'}`}>
            {part ? COPY[part].greeting : 'Welcome'}
            {name ? <span className={light ? 'text-white/80' : 'text-[#475569]'}>, {name}</span> : null}
          </h1>
          <p className={`mt-1 text-sm ${light ? 'text-white/70' : 'text-[#475569]'}`}>{part ? COPY[part].line : ' '}</p>
        </div>
        {actions && <div className="relative z-20 flex flex-wrap items-end gap-2">{actions}</div>}
      </div>
    </section>
  );
}

/* ── Sun, moon and clouds ──────────────────────────────────────────────── */

type Body = {
  kind: 'sun' | 'moon';
  /** Centre of the disc as a share of the banner (stays visible at any width). */
  left: string;
  top: string;
  r: number;
  core: string;
  edge: string;
  bloom: string;
};

type CloudSpec = { x: number; y: number; w: number; h: number; opacity: number; slow?: boolean };

const BODIES: Record<DayPart, Body> = {
  // Low, warm sun just above the horizon, right of centre.
  morning: { kind: 'sun', left: '74%', top: '68%', r: 24, core: '#fffaf0', edge: '#ffd9a0', bloom: '255, 205, 140' },
  // High, bright, nearly white sun, clear of the period picker.
  afternoon: { kind: 'sun', left: '68%', top: '20%', r: 22, core: '#ffffff', edge: '#fff1c9', bloom: '255, 246, 214' },
  // Large, deep orange sun sinking on the left.
  evening: { kind: 'sun', left: '16%', top: '78%', r: 28, core: '#ffe6c4', edge: '#ff9f62', bloom: '255, 160, 100' },
  night: { kind: 'moon', left: '74%', top: '26%', r: 16, core: '#f4f6fb', edge: '#cfd6e6', bloom: '200, 212, 245' },
};

const CLOUDS: Record<DayPart, { color: string; shade: string; items: CloudSpec[] }> = {
  morning: {
    color: '#ffffff',
    shade: '#f3d9d2',
    items: [
      { x: 240, y: 70, w: 230, h: 34, opacity: 0.7 },
      { x: 560, y: 40, w: 170, h: 24, opacity: 0.5, slow: true },
      { x: 1040, y: 60, w: 200, h: 26, opacity: 0.55 },
    ],
  },
  afternoon: {
    color: '#ffffff',
    shade: '#dfe8f3',
    items: [
      { x: 180, y: 60, w: 260, h: 40, opacity: 0.85 },
      { x: 520, y: 100, w: 220, h: 32, opacity: 0.7, slow: true },
      { x: 1000, y: 120, w: 200, h: 28, opacity: 0.7 },
    ],
  },
  evening: {
    color: '#f7c3a8',
    shade: '#7a5878',
    items: [
      { x: 480, y: 70, w: 280, h: 30, opacity: 0.55 },
      { x: 860, y: 40, w: 220, h: 24, opacity: 0.45, slow: true },
      { x: 360, y: 120, w: 200, h: 20, opacity: 0.4 },
    ],
  },
  night: {
    color: '#8d97bd',
    shade: '#1b2442',
    items: [
      { x: 420, y: 80, w: 260, h: 26, opacity: 0.18, slow: true },
      { x: 760, y: 120, w: 220, h: 22, opacity: 0.14 },
    ],
  },
};

// Dark theme: the after-dark bodies, warmer and dimmer so they glow rather than glare.
const DARK_BODIES: Record<DarkPart, Body> = {
  evening: { kind: 'sun', left: '16%', top: '80%', r: 28, core: '#ffc79a', edge: '#e5603e', bloom: '240, 110, 70' },
  night: { kind: 'moon', left: '74%', top: '26%', r: 16, core: '#eef1f8', edge: '#c3cbe0', bloom: '190, 205, 245' },
};

// Dark theme: thin, moonlit clouds that barely separate from the sky.
const DARK_CLOUDS: Record<DarkPart, { color: string; shade: string; items: CloudSpec[] }> = {
  evening: {
    color: '#a05a60',
    shade: '#2c1a38',
    items: [
      { x: 480, y: 70, w: 280, h: 30, opacity: 0.4 },
      { x: 860, y: 40, w: 220, h: 24, opacity: 0.32, slow: true },
      { x: 360, y: 120, w: 200, h: 20, opacity: 0.3 },
    ],
  },
  night: {
    color: '#6c78a3',
    shade: '#121a33',
    items: [
      { x: 420, y: 80, w: 260, h: 26, opacity: 0.14, slow: true },
      { x: 760, y: 120, w: 220, h: 22, opacity: 0.1 },
    ],
  },
};

/** How visible the stars are in each dark-theme sky (0 hides them). */
const DARK_STARS: Record<DarkPart, number> = { evening: 0.3, night: 1 };

/** Sun or moon (percentage-positioned) plus a full-width layer of soft clouds. */
function SkyDetails({ body, clouds }: { body: Body; clouds: { color: string; shade: string; items: CloudSpec[] } }) {
  return (
    <>
      <Clouds clouds={clouds} />
      <CelestialBody body={body} />
    </>
  );
}

function CelestialBody({ body }: { body: Body }) {
  const bloomR = body.r * (body.kind === 'sun' ? 6 : 5);
  const size = bloomR * 2;
  const c = bloomR;

  return (
    <svg
      className="absolute -translate-x-1/2 -translate-y-1/2"
      style={{ left: body.left, top: body.top, width: size, height: size }}
      viewBox={`0 0 ${size} ${size}`}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <radialGradient id="gh-body" cx="0.42" cy="0.4" r="0.6">
          <stop offset="0%" stopColor={body.core} />
          <stop offset="70%" stopColor={body.core} stopOpacity="0.96" />
          <stop offset="100%" stopColor={body.edge} />
        </radialGradient>
        <radialGradient id="gh-bloom" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0%" stopColor={`rgb(${body.bloom})`} stopOpacity="0.55" />
          <stop offset="35%" stopColor={`rgb(${body.bloom})`} stopOpacity="0.22" />
          <stop offset="100%" stopColor={`rgb(${body.bloom})`} stopOpacity="0" />
        </radialGradient>
        <filter id="gh-soft" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.2" />
        </filter>
      </defs>
      <circle cx={c} cy={c} r={bloomR} fill="url(#gh-bloom)" className="gh-breathe" style={{ transformOrigin: `${c}px ${c}px` }} />
      <circle cx={c} cy={c} r={body.r * 2.1} fill={`rgba(${body.bloom}, ${body.kind === 'sun' ? 0.28 : 0.12})`} filter="url(#gh-soft)" />
      <circle cx={c} cy={c} r={body.r} fill="url(#gh-body)" filter="url(#gh-soft)" />
      {body.kind === 'moon' && (
        <g fill="#9aa5c0" opacity="0.22">
          {/* Faint maria (darker patches) for a realistic moon face. */}
          <ellipse cx={c - 5} cy={c - 4} rx="5" ry="4" />
          <ellipse cx={c + 5} cy={c + 3} rx="4" ry="3" />
          <ellipse cx={c - 2} cy={c + 7} rx="3" ry="2" />
        </g>
      )}
    </svg>
  );
}

function Clouds({ clouds }: { clouds: { color: string; shade: string; items: CloudSpec[] } }) {

  return (
    <svg
      className="absolute inset-0 h-full w-full"
      viewBox="0 0 1200 200"
      preserveAspectRatio="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="gh-cloud-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={clouds.color} />
          <stop offset="100%" stopColor={clouds.shade} />
        </linearGradient>
        {/* Fractal noise displaces soft ellipses into wispy, natural cloud edges. */}
        <filter id="gh-cloud" x="-30%" y="-80%" width="160%" height="260%">
          <feTurbulence type="fractalNoise" baseFrequency="0.011 0.028" numOctaves="4" seed="7" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="38" xChannelSelector="R" yChannelSelector="G" result="shaped" />
          <feGaussianBlur in="shaped" stdDeviation="5" />
        </filter>
      </defs>
      <g filter="url(#gh-cloud)">
        {clouds.items.map((cloud) => (
          <g key={`${cloud.x}-${cloud.y}`} className={cloud.slow ? 'gh-drift-slow' : 'gh-drift'} opacity={cloud.opacity}>
            <ellipse cx={cloud.x} cy={cloud.y} rx={cloud.w / 2} ry={cloud.h / 2} fill="url(#gh-cloud-fill)" />
            <ellipse cx={cloud.x - cloud.w * 0.18} cy={cloud.y - cloud.h * 0.3} rx={cloud.w * 0.26} ry={cloud.h * 0.45} fill={clouds.color} />
            <ellipse cx={cloud.x + cloud.w * 0.16} cy={cloud.y - cloud.h * 0.2} rx={cloud.w * 0.22} ry={cloud.h * 0.4} fill={clouds.color} />
          </g>
        ))}
      </g>
    </svg>
  );
}
