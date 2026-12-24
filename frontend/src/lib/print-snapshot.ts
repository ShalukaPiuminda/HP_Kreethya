/**
 * Builds a picture-perfect copy of what window.print() would put on paper,
 * for the printer animation: the current page with its print styles applied,
 * laid out at the paper size from the page's @page rule.
 */

export interface PrintSnapshot {
  /** Full HTML document for an iframe srcdoc. */
  html: string;
  /** Paper width in CSS px (96 dpi). */
  widthPx: number;
  /** Paper height in CSS px, or 0 for continuous rolls (height follows content). */
  heightPx: number;
  /** Paper width in mm, used to size the sheet next to the printer. */
  widthMm: number;
}

const MM_TO_PX = 96 / 25.4;

const NAMED_SIZES: Record<string, [number, number]> = {
  a3: [297, 420],
  a4: [210, 297],
  a5: [148, 210],
  a6: [105, 148],
  b4: [250, 353],
  b5: [176, 250],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
  ledger: [279.4, 431.8],
};

function lengthToMm(token: string): number | null {
  const match = /^(-?[\d.]+)(mm|cm|in|px|pt)?$/i.exec(token.trim());
  if (!match) return null;
  const value = parseFloat(match[1]);
  switch ((match[2] ?? 'px').toLowerCase()) {
    case 'mm':
      return value;
    case 'cm':
      return value * 10;
    case 'in':
      return value * 25.4;
    case 'pt':
      return (value * 25.4) / 72;
    default:
      return value / MM_TO_PX;
  }
}

/** Parses an @page `size` value. Height 0 means "auto" (a continuous roll). */
function parsePageSize(value: string): [number, number] | null {
  const tokens = value.trim().toLowerCase().split(/\s+/);
  let landscape = false;
  let size: [number, number] | null = null;
  const lengths: number[] = [];
  let autoHeight = false;

  for (const token of tokens) {
    if (token === 'landscape') landscape = true;
    else if (token === 'portrait') landscape = false;
    else if (NAMED_SIZES[token]) size = [...NAMED_SIZES[token]];
    else if (token === 'auto') autoHeight = lengths.length > 0;
    else {
      const mm = lengthToMm(token);
      if (mm !== null) lengths.push(mm);
    }
  }

  if (!size && lengths.length) size = [lengths[0], autoHeight ? 0 : lengths[1] ?? lengths[0]];
  if (!size) return null;
  if (landscape && size[1] > 0 && size[1] > size[0]) size = [size[1], size[0]];
  return size;
}

/** Collects every same-origin stylesheet as text. */
function collectCss(): string {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      parts.push(Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n'));
    } catch {
      // Cross-origin sheet: let the iframe load it itself.
      if (sheet.href) parts.push(`@import url("${sheet.href}");`);
    }
  }
  return parts.join('\n');
}

/**
 * Makes print-only rules apply on screen and screen-only rules disappear,
 * so the iframe shows the print layout. Handles nested @media too.
 */
function asPrintMedia(css: string): string {
  return css.replace(/@media([^{;]+)\{/g, (_, query: string) => {
    const rewritten = query
      .split(',')
      .map((part) => part.replace(/\bprint\b/gi, 'all').replace(/\bscreen\b/gi, 'not all'))
      .join(',');
    return `@media${rewritten}{`;
  });
}

/** The last @page size wins, as in the browser's own print. Defaults to A4. */
function findPaperSize(css: string): [number, number] {
  let size: [number, number] = NAMED_SIZES.a4;
  const pattern = /@page[^{]*\{[^}]*?\bsize:\s*([^;}]+)/gi;
  for (const match of css.matchAll(pattern)) {
    const parsed = parsePageSize(match[1]);
    if (parsed) size = parsed;
  }
  return size;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/** Copies live state that cloneNode leaves behind: form values and canvases. */
function cloneBody(): HTMLElement {
  const source = document.body;
  const clone = source.cloneNode(true) as HTMLElement;

  const srcFields = source.querySelectorAll('input, textarea, select');
  const cloneFields = clone.querySelectorAll('input, textarea, select');
  srcFields.forEach((field, i) => {
    const copy = cloneFields[i];
    if (!copy) return;
    if (field instanceof HTMLInputElement && copy instanceof HTMLInputElement) {
      if (field.type === 'checkbox' || field.type === 'radio') {
        if (field.checked) copy.setAttribute('checked', '');
        else copy.removeAttribute('checked');
      } else {
        copy.setAttribute('value', field.value);
      }
    } else if (field instanceof HTMLTextAreaElement) {
      copy.textContent = field.value;
    } else if (field instanceof HTMLSelectElement && copy instanceof HTMLSelectElement) {
      Array.from(copy.options).forEach((option, j) => {
        if (field.options[j]?.selected) option.setAttribute('selected', '');
        else option.removeAttribute('selected');
      });
    }
  });

  const srcCanvases = source.querySelectorAll('canvas');
  clone.querySelectorAll('canvas').forEach((canvas, i) => {
    const original = srcCanvases[i];
    if (!original) return;
    try {
      const img = document.createElement('img');
      img.src = original.toDataURL();
      img.className = canvas.className;
      img.setAttribute('style', canvas.getAttribute('style') ?? '');
      img.width = original.width;
      img.height = original.height;
      canvas.replaceWith(img);
    } catch {
      // Tainted canvas: leave it blank.
    }
  });

  clone
    .querySelectorAll('script, noscript, next-route-announcer, nextjs-portal, .print-anim')
    .forEach((node) => node.remove());
  return clone;
}

/**
 * Chrome leaves `size` out when it serializes an @page rule, so look for it
 * in the raw text of <style> tags (where the print pages set their paper).
 */
function rawCssForPageSize(): string {
  return Array.from(document.styleSheets, (sheet) => {
    const owner = sheet.ownerNode;
    return owner instanceof HTMLStyleElement ? owner.textContent ?? '' : '';
  }).join('\n');
}

export function takePrintSnapshot(): PrintSnapshot {
  const css = collectCss();
  const [widthMm, heightMm] = findPaperSize(rawCssForPageSize());
  const body = cloneBody();
  const root = document.documentElement;

  const html = `<!DOCTYPE html>
<html class="${escapeAttr(root.className)}" style="${escapeAttr(root.getAttribute('style') ?? '')}" lang="${escapeAttr(root.lang)}">
<head>
<meta charset="utf-8">
<base href="${escapeAttr(location.href)}">
<style>${asPrintMedia(css)}</style>
<style>
  html, body { overflow: hidden !important; }
  ::-webkit-scrollbar { display: none; }
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
</style>
</head>
<body class="${escapeAttr(document.body.className)}" style="${escapeAttr(document.body.getAttribute('style') ?? '')}">${body.innerHTML}</body>
</html>`;

  return {
    html,
    widthPx: widthMm * MM_TO_PX,
    heightPx: heightMm * MM_TO_PX,
    widthMm,
  };
}
