import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';

const TOKEN_KEY = 'pobridge.token';
// Empty in local development, where Vite proxies /api. Set at build time when the API is on another origin.
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: 'OPERATOR' | 'APPROVER' | 'ADMIN';
  brandId: string;
};

export type MeResponse = {
  user: SessionUser;
  brand: { id: string; name: string; slug: string } | null;
};

export function useSession() {
  const token = getToken();
  return useQuery({
    queryKey: ['me', token],
    enabled: Boolean(token),
    queryFn: () => api<MeResponse>('/api/me'),
  });
}

const tokenListeners = new Set<() => void>();

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
  for (const listener of tokenListeners) listener();
}

export function useToken(): string | null {
  return useSyncExternalStore(
    (listener) => {
      tokenListeners.add(listener);
      return () => tokenListeners.delete(listener);
    },
    getToken,
    () => null,
  );
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('accept', 'application/json');
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const token = getToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError('POBridge API is unavailable', 0);
  }
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(payload?.error?.message ?? `Request failed (${response.status})`, response.status);
  }
  return payload as T;
}
