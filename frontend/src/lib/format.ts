/**
 * Shared formatting and error helpers for the PDFpack frontend.
 */

export function formatBytes(bytes: number, decimals = 1): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  const value = bytes / Math.pow(k, i);
  if (i === 0 || value >= 100) return `${Math.round(value)} ${sizes[i]}`;
  return `${value.toFixed(decimals).replace(/\.0+$/, '')} ${sizes[i]}`;
}

export function getErrorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err.trim()) return err;
  if (err && typeof err === 'object') {
    const obj = err as { error?: { message?: unknown }; detail?: unknown; message?: unknown };
    if (typeof obj.error?.message === 'string' && obj.error.message.trim()) {
      return obj.error.message;
    }
    if (typeof obj.detail === 'string' && obj.detail.trim()) {
      return obj.detail;
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message;
    }
  }
  return fallback;
}
