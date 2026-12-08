import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { config } from '../../config.js';
import { unauthorized } from '../../lib/errors.js';
import type { Role } from './service.js';

const secret = new TextEncoder().encode(config.JWT_SECRET);

export const ISSUER = 'plon-api';
export const AUDIENCE = 'plon-client';

export interface AccessTokenClaims extends JWTPayload {
  sub: string;
  email: string;
  role: Role;
}

export async function signAccessToken(claims: {
  userId: string;
  email: string;
  role: AccessTokenClaims['role'];
}): Promise<string> {
  return new SignJWT({ email: claims.email, role: claims.role })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(config.ACCESS_TOKEN_TTL)
    .sign(secret);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    if (typeof payload.sub !== 'string' || typeof payload.role !== 'string') {
      throw unauthorized('Некорректный токен');
    }
    return payload as AccessTokenClaims;
  } catch (err) {
    if (err instanceof Error && err.name === 'JWTExpired') {
      throw unauthorized('Срок действия токена истёк');
    }
    throw unauthorized('Некорректный токен');
  }
}

/** Refresh-токен — случайная строка; в БД лежит только её SHA-256. */
export function generateOpaqueToken(): string {
  return randomBytes(48).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function accessTokenTtlSeconds(): number {
  const raw = config.ACCESS_TOKEN_TTL.trim();
  const match = /^(\d+)\s*([smhd])?$/.exec(raw);
  if (!match) return 900;
  const value = Number(match[1]);
  const unit = match[2] ?? 's';
  const factor = { s: 1, m: 60, h: 3600, d: 86400 }[unit] ?? 1;
  return value * factor;
}
