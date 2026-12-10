/** Spells out amounts for cheques, e.g. 1234.5 → "One Thousand Two Hundred Thirty Four Rupees and Fifty Cents Only". */

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const SCALES = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];

function belowThousand(value: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  if (hundreds) parts.push(`${ONES[hundreds]} Hundred`);
  if (rest >= 20) parts.push([TENS[Math.floor(rest / 10)], ONES[rest % 10]].filter(Boolean).join(' '));
  else if (rest) parts.push(ONES[rest]);
  return parts.join(' ');
}

/** Whole number in English words ("Zero" for 0). */
export function numberToWords(value: number): string {
  let whole = Math.floor(Math.abs(value));
  if (whole === 0) return 'Zero';
  const groups: string[] = [];
  let scale = 0;
  while (whole > 0 && scale < SCALES.length) {
    const chunk = whole % 1000;
    if (chunk) groups.unshift([belowThousand(chunk), SCALES[scale]].filter(Boolean).join(' '));
    whole = Math.floor(whole / 1000);
    scale += 1;
  }
  return groups.join(' ');
}

/** Rupees and cents in words, ending with "Only". */
export function amountInWords(amount: number | string | null | undefined): string {
  const value = Math.abs(Number(amount) || 0);
  const cents = Math.round(value * 100);
  const rupees = Math.floor(cents / 100);
  const remainder = cents % 100;

  if (rupees === 0 && remainder === 0) return 'Zero Rupees Only';
  const centText = `${numberToWords(remainder)} ${remainder === 1 ? 'Cent' : 'Cents'}`;
  if (rupees === 0) return `${centText} Only`;

  const rupeeText = `${numberToWords(rupees)} ${rupees === 1 ? 'Rupee' : 'Rupees'}`;
  return remainder ? `${rupeeText} and ${centText} Only` : `${rupeeText} Only`;
}
