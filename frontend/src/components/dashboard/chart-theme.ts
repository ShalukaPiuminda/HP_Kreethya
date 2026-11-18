// Shared chart styling for the dashboard. Series colours are validated as an
// adjacent pair (dataviz validate_palette.js, light surface): indigo + orange.
export const SERIES_PRIMARY = '#4f46e5';
export const SERIES_SECONDARY = '#eb6834';
// Neutrals come from CSS variables (globals.css) so charts follow the light/dark theme.
export const GRID_COLOR = 'var(--chart-grid)';
export const AXIS_TEXT = 'var(--chart-axis)';
export const CURSOR_COLOR = 'var(--chart-cursor)';
/** Ring drawn around line-chart dots so they separate from the card behind them. */
export const DOT_RING = 'var(--surface)';

export const AXIS_TICK = { fill: AXIS_TEXT, fontSize: 11 };

const compactFormatter = new Intl.NumberFormat('en-LK', { notation: 'compact', maximumFractionDigits: 1 });
export const compactNumber = (value: number) => compactFormatter.format(value);

/** Splits a money amount into the whole part and the cents, for the muted-cents display. */
export function splitMoney(value: number) {
  const fixed = Math.abs(value).toFixed(2);
  const [whole, cents] = fixed.split('.');
  return {
    sign: value < 0 ? '-' : '',
    whole: Number(whole).toLocaleString('en-LK'),
    cents,
  };
}
