'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePreference } from '@/lib/theme';

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

/** Light / Dark / System picker, sized for a menu. */
export function ThemeSegmented() {
  const { preference, setPreference } = useTheme();

  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const selected = preference === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => setPreference(value)}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
              selected ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One-click switch between light and dark, drawn as a day/night pill: a white knob
 * slides across a sky-blue (light) or navy (dark) track, with the sun or moon on the
 * opposite side. Colours are literal so the dark palette remap doesn't touch them.
 */
export function ThemeToggleButton({ className = '' }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  const dark = resolved === 'dark';
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
  const motion = 'transition-all duration-300 ease-out motion-reduce:transition-none';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      onClick={toggle}
      aria-label={label}
      title={label}
      className={`relative inline-flex h-7 w-[3.25rem] shrink-0 items-center rounded-full ${motion} focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 ${
        dark ? 'bg-[#272a4a] shadow-[inset_0_1px_3px_rgb(0_0_0/0.45)]' : 'bg-[#cfe6fb] shadow-[inset_0_1px_3px_rgb(15_23_42/0.12)]'
      } ${className}`}
    >
      {/* Sun: right side in light mode. */}
      <span
        aria-hidden
        className={`absolute right-[5px] flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[rgb(255_255_255/0.55)] ${motion} ${
          dark ? 'scale-50 opacity-0' : 'scale-100 opacity-100'
        }`}
      >
        <span className="h-3 w-3 rounded-full bg-[#ffd84d] shadow-[0_0_0_2px_rgb(255_255_255/0.7)]" />
      </span>

      {/* Moon: left side in dark mode. */}
      <span
        aria-hidden
        className={`absolute left-[5px] flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#5c5f7d] shadow-[0_0_0_2px_rgb(92_95_125/0.45)] ${motion} ${
          dark ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
        }`}
      >
        <Moon className="h-3 w-3 -rotate-12" fill="#ffd84d" stroke="none" />
      </span>

      {/* Knob. */}
      <span
        aria-hidden
        className={`absolute left-[3px] h-[22px] w-[22px] rounded-full bg-[#ffffff] shadow-[0_1px_3px_rgb(15_23_42/0.25)] ${motion} ${
          dark ? 'translate-x-6' : 'translate-x-0'
        }`}
      />
    </button>
  );
}
