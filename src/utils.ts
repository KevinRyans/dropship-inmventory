const currencyFormatter = new Intl.NumberFormat('nb-NO', {
  style: 'currency',
  currency: 'NOK',
  maximumFractionDigits: 0,
});

const integerFormatter = new Intl.NumberFormat('nb-NO');

export function formatCurrency(value: number): string {
  return currencyFormatter.format(Math.round(value));
}

export function formatInt(value: number): string {
  return integerFormatter.format(Math.round(value));
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Ugyldig dato';
  }

  return date.toLocaleString('nb-NO', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

export function toLocalDateTimeInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return nowLocalDateTimeInput();
  }

  const tzOffsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - tzOffsetMs).toISOString().slice(0, 16);
}

export function fromLocalDateTimeInput(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }

  return parsed.toISOString();
}

export function nowLocalDateTimeInput(): string {
  return toLocalDateTimeInput(new Date().toISOString());
}

export function generateId(prefix: string): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `${prefix}_${timePart}${randomPart}`;
}

export function normalizeCategory(rawValue: string): string {
  return rawValue.trim().replace(/\s+/g, ' ');
}

export function normalizeNote(rawValue: string): string {
  return rawValue.trim();
}

export function hashPin(pin: string): string {
  let hash = 2_166_136_261;

  for (let index = 0; index < pin.length; index += 1) {
    hash ^= pin.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }

  return `pin_${(hash >>> 0).toString(16)}`;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function parsePositiveInt(rawValue: string, fallback: number): number {
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return Math.floor(parsed);
}

export function parsePositiveNumber(rawValue: string, fallback: number): number {
  const parsed = Number.parseFloat(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

export function downloadFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function toCsvCell(value: string | number | boolean): string {
  const text = String(value);
  if (!text.includes(',') && !text.includes('"') && !text.includes('\n')) {
    return text;
  }

  return `"${text.replaceAll('"', '""')}"`;
}

export function getTodayDateInputValue(): string {
  return new Date().toISOString().slice(0, 10);
}
