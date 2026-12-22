import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function inr(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

export function when(value: string | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

const tones: Record<string, string> = {
  SYNCED: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  RECONCILED: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  READY_TO_SYNC: 'bg-sky-50 text-sky-800 ring-sky-200',
  SYNCING: 'bg-sky-50 text-sky-800 ring-sky-200',
  DISCOVERED: 'bg-slate-100 text-slate-700 ring-slate-200',
  VALIDATING: 'bg-slate-100 text-slate-700 ring-slate-200',
  NEEDS_APPROVAL: 'bg-amber-50 text-amber-900 ring-amber-200',
  MANUAL_REVIEW: 'bg-amber-50 text-amber-900 ring-amber-200',
  RETRY_PENDING: 'bg-amber-50 text-amber-900 ring-amber-200',
  UNKNOWN_OUTCOME: 'bg-rose-50 text-rose-800 ring-rose-200',
  REJECTED: 'bg-rose-50 text-rose-800 ring-rose-200',
  CANCELLED: 'bg-slate-100 text-slate-600 ring-slate-200',
  COMPLETE: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  SUCCEEDED: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  INCOMPLETE: 'bg-amber-50 text-amber-900 ring-amber-200',
  FAILED: 'bg-rose-50 text-rose-800 ring-rose-200',
  OPEN: 'bg-amber-50 text-amber-900 ring-amber-200',
  HEALTHY: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  ACTIVE: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  SHADOW: 'bg-slate-100 text-slate-700 ring-slate-200',
  PAUSED: 'bg-amber-50 text-amber-900 ring-amber-200',
  HIGH: 'bg-rose-50 text-rose-800 ring-rose-200',
  CRITICAL: 'bg-rose-50 text-rose-800 ring-rose-200',
  MEDIUM: 'bg-amber-50 text-amber-900 ring-amber-200',
  LOW: 'bg-slate-100 text-slate-700 ring-slate-200',
};

export function tone(status: string): string {
  return tones[status] ?? 'bg-slate-100 text-slate-700 ring-slate-200';
}

export function label(status: string): string {
  return status.replaceAll('_', ' ').toLowerCase();
}
