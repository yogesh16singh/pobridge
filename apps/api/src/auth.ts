import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '@pobridge/config';
import type { Request, Response, NextFunction } from 'express';

export type Actor = { userId: string; brandId: string; role: 'OPERATOR' | 'APPROVER' | 'ADMIN' };

export function signSession(actor: Actor): string {
  const body = Buffer.from(JSON.stringify({ ...actor, exp: Date.now() + 12 * 60 * 60 * 1000 })).toString('base64url');
  const signature = createHmac('sha256', env.JWT_SECRET).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function readSession(token: string): Actor | null {
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = createHmac('sha256', env.JWT_SECRET).update(body).digest('base64url');
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Actor & { exp: number };
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    if (!parsed.userId || !parsed.brandId || !parsed.role) return null;
    return { userId: parsed.userId, brandId: parsed.brandId, role: parsed.role };
  } catch {
    return null;
  }
}

export function requireActor(req: Request, res: Response, next: NextFunction): void {
  const header = req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const actor = token ? readSession(token) : null;
  if (!actor) {
    res.status(401).json({ error: { code: 'unauthorized', message: 'Sign in to continue' } });
    return;
  }
  res.locals.actor = actor;
  next();
}

export function actorOf(res: Response): Actor {
  return res.locals.actor as Actor;
}
