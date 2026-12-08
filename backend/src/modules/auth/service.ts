import { randomUUID } from 'node:crypto';
import { config, isProduction } from '../../config.js';
import type { Db } from '../../db/index.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mailer.js';
import { isValidNip, normalizeNip } from '../../lib/nip.js';
import { assertPasswordStrength, hashPassword, verifyPassword } from '../../lib/password.js';
import { createOwnedSupplier } from '../suppliers/service.js';
import {
  accessTokenTtlSeconds,
  generateOpaqueToken,
  hashOpaqueToken,
  signAccessToken,
} from './tokens.js';

/**
 * Роли Plon: ресторан закупает, фермер продаёт (он же поставщик), логистика возит.
 * manager и admin — сотрудники площадки, через регистрацию их не получить.
 */
export type Role = 'restaurant' | 'farmer' | 'logistics' | 'manager' | 'admin';
export type SelfServiceRole = 'restaurant' | 'farmer' | 'logistics';

export interface RegisterInput {
  email: string;
  password: string;
  fullName?: string;
  phone?: string;
  companyName?: string;
  nip?: string;
  role?: SelfServiceRole;
  /** Данные, зависящие от роли: первое заведение, тип фермы, машина водителя. */
  profile?: Record<string, unknown>;
}

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string | null;
  phone: string | null;
  company_name: string | null;
  nip: string | null;
  profile: Record<string, unknown> | null;
  role: Role;
  status: 'active' | 'blocked';
  email_verified_at: Date | string | null;
  last_login_at: Date | string | null;
  created_at: Date | string;
}

export interface PublicUser {
  id: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  companyName: string | null;
  nip: string | null;
  profile: Record<string, unknown>;
  role: Role;
  emailVerified: boolean;
  createdAt: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface RequestContext {
  userAgent?: string | undefined;
  ip?: string | undefined;
}

const EMAIL_VERIFY_TTL_HOURS = 24;
const PASSWORD_RESET_TTL_MINUTES = 60;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

const toIso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    companyName: row.company_name,
    nip: row.nip,
    profile: row.profile ?? {},
    role: row.role,
    emailVerified: row.email_verified_at !== null,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
  };
}

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly mailer: Mailer,
  ) {}

  // ------------------------------- Регистрация -------------------------------

  async register(input: RegisterInput) {
    const email = normalizeEmail(input.email);
    const weak = assertPasswordStrength(input.password);
    if (weak) throw badRequest(weak);

    const nip = input.nip ? normalizeNip(input.nip) : null;
    if (nip && !isValidNip(nip)) {
      throw badRequest('Некорректный NIP: нужно 10 цифр с верной контрольной суммой');
    }

    const existing = await this.db.query('SELECT 1 FROM users WHERE lower(email) = $1', [email]);
    if (existing.rows.length > 0) throw conflict('Пользователь с таким email уже зарегистрирован');

    const role: SelfServiceRole = input.role ?? 'restaurant';
    const passwordHash = await hashPassword(input.password);

    // Пользователь и его карточка поставщика появляются вместе или не появляются вовсе.
    const user = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<UserRow>(
        `INSERT INTO users (email, password_hash, full_name, phone, company_name, nip, role, profile)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         RETURNING *`,
        [
          email,
          passwordHash,
          input.fullName ?? null,
          input.phone ?? null,
          input.companyName ?? null,
          nip,
          role,
          JSON.stringify(input.profile ?? {}),
        ],
      );
      const created = rows[0]!;

      // Фермер на Plon — это поставщик: его цены сразу становятся предложениями каталога.
      if (role === 'farmer') {
        await createOwnedSupplier(tx, {
          userId: created.id,
          name: input.companyName ?? email,
          contactEmail: email,
          contactPhone: input.phone ?? null,
        });
      }
      return created;
    });

    const verifyToken = await this.issueActionToken(user.id, 'email_verify', EMAIL_VERIFY_TTL_HOURS * 60);
    await this.mailer.send({
      to: user.email,
      subject: 'Подтверждение адреса Plon',
      text: `Код подтверждения email: ${verifyToken} (действует ${EMAIL_VERIFY_TTL_HOURS} ч)`,
    });

    return {
      user: toPublicUser(user),
      // В production токен уходит только письмом; в dev отдаём, чтобы можно было тестировать без почты.
      emailVerifyToken: isProduction ? undefined : verifyToken,
    };
  }

  // ---------------------------------- Вход ----------------------------------

  async login(input: { email: string; password: string }, ctx: RequestContext): Promise<{ user: PublicUser; tokens: TokenPair }> {
    const email = normalizeEmail(input.email);
    const { rows } = await this.db.query<UserRow>('SELECT * FROM users WHERE lower(email) = $1', [email]);
    const user = rows[0];

    // Одинаковое сообщение и сопоставимое время ответа: не раскрываем, существует ли email.
    if (!user) {
      await hashPassword(input.password);
      throw unauthorized('Неверный email или пароль');
    }
    const ok = await verifyPassword(input.password, user.password_hash);
    if (!ok) throw unauthorized('Неверный email или пароль');
    if (user.status === 'blocked') throw forbidden('Учётная запись заблокирована');

    await this.db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);

    const tokens = await this.issueTokenPair(user, randomUUID(), ctx);
    return { user: toPublicUser(user), tokens };
  }

  // ------------------------------ Обновление пары ------------------------------

  async refresh(refreshToken: string, ctx: RequestContext): Promise<TokenPair> {
    const tokenHash = hashOpaqueToken(refreshToken);

    const { rows } = await this.db.query<{
      id: string;
      user_id: string;
      family_id: string;
      expires_at: Date | string;
      revoked_at: Date | string | null;
    }>('SELECT id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1', [
      tokenHash,
    ]);
    const stored = rows[0];
    if (!stored) throw unauthorized('Refresh-токен недействителен');

    // Повторное использование отозванного токена — признак кражи: гасим всю семью.
    // Отзыв делается отдельным запросом (не в транзакции ротации), иначе он
    // откатился бы вместе с брошенным исключением.
    if (stored.revoked_at !== null) {
      await this.revokeFamily(stored.family_id);
      throw unauthorized('Refresh-токен уже был использован, сессии сброшены');
    }

    if (new Date(stored.expires_at as string).getTime() <= Date.now()) {
      throw unauthorized('Срок действия refresh-токена истёк');
    }

    const userRes = await this.db.query<UserRow>('SELECT * FROM users WHERE id = $1', [stored.user_id]);
    const user = userRes.rows[0];
    if (!user) throw unauthorized('Пользователь не найден');
    if (user.status === 'blocked') throw forbidden('Учётная запись заблокирована');

    try {
      return await this.db.transaction(async (tx) => {
        // Атомарно «забираем» токен: при гонке двух параллельных обновлений
        // строку получит только один запрос.
        const claimed = await tx.query<{ id: string }>(
          'UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id',
          [stored.id],
        );
        if (!claimed.rows[0]) throw new ConcurrentRefreshError(stored.family_id);

        const pair = await this.issueTokenPair(user, stored.family_id, ctx, tx);
        await tx.query(
          `UPDATE refresh_tokens
              SET replaced_by_id = (SELECT id FROM refresh_tokens WHERE token_hash = $2)
            WHERE id = $1`,
          [stored.id, hashOpaqueToken(pair.refreshToken)],
        );
        return pair;
      });
    } catch (err) {
      if (err instanceof ConcurrentRefreshError) {
        await this.revokeFamily(err.familyId);
        throw unauthorized('Refresh-токен уже был использован, сессии сброшены');
      }
      throw err;
    }
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.db.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL',
      [familyId],
    );
  }

  // --------------------------------- Выход ---------------------------------

  async logout(refreshToken: string): Promise<void> {
    await this.db.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL',
      [hashOpaqueToken(refreshToken)],
    );
  }

  async logoutAll(userId: string): Promise<void> {
    await this.db.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
  }

  // ------------------------------- Профиль -------------------------------

  async getUser(userId: string): Promise<PublicUser> {
    const { rows } = await this.db.query<UserRow>('SELECT * FROM users WHERE id = $1', [userId]);
    const user = rows[0];
    if (!user) throw notFound('Пользователь не найден');
    return toPublicUser(user);
  }

  async updateProfile(
    userId: string,
    input: { fullName?: string; phone?: string; companyName?: string; profile?: Record<string, unknown> },
  ): Promise<PublicUser> {
    const { rows } = await this.db.query<UserRow>(
      `UPDATE users
          SET full_name    = COALESCE($2, full_name),
              phone        = COALESCE($3, phone),
              company_name = COALESCE($4, company_name),
              profile      = CASE WHEN $5::jsonb IS NULL THEN profile ELSE profile || $5::jsonb END,
              updated_at   = now()
        WHERE id = $1
      RETURNING *`,
      [
        userId,
        input.fullName ?? null,
        input.phone ?? null,
        input.companyName ?? null,
        input.profile ? JSON.stringify(input.profile) : null,
      ],
    );
    const user = rows[0];
    if (!user) throw notFound('Пользователь не найден');
    return toPublicUser(user);
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const weak = assertPasswordStrength(newPassword);
    if (weak) throw badRequest(weak);

    const { rows } = await this.db.query<UserRow>('SELECT * FROM users WHERE id = $1', [userId]);
    const user = rows[0];
    if (!user) throw notFound('Пользователь не найден');
    if (!(await verifyPassword(currentPassword, user.password_hash))) {
      throw unauthorized('Текущий пароль указан неверно');
    }

    await this.db.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [
      userId,
      await hashPassword(newPassword),
    ]);
    await this.logoutAll(userId);
  }

  // -------------------- Подтверждение email и сброс пароля --------------------

  async verifyEmail(token: string): Promise<void> {
    const userId = await this.consumeActionToken(token, 'email_verify');
    await this.db.query('UPDATE users SET email_verified_at = now(), updated_at = now() WHERE id = $1', [userId]);
  }

  async requestPasswordReset(emailInput: string): Promise<string | undefined> {
    const email = normalizeEmail(emailInput);
    const { rows } = await this.db.query<UserRow>('SELECT * FROM users WHERE lower(email) = $1', [email]);
    const user = rows[0];
    // Ответ одинаковый независимо от существования адреса — не даём перебирать базу.
    if (!user) return undefined;

    const token = await this.issueActionToken(user.id, 'password_reset', PASSWORD_RESET_TTL_MINUTES);
    await this.mailer.send({
      to: user.email,
      subject: 'Сброс пароля Plon',
      text: `Код для сброса пароля: ${token} (действует ${PASSWORD_RESET_TTL_MINUTES} мин)`,
    });
    return isProduction ? undefined : token;
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const weak = assertPasswordStrength(newPassword);
    if (weak) throw badRequest(weak);

    const userId = await this.consumeActionToken(token, 'password_reset');
    await this.db.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [
      userId,
      await hashPassword(newPassword),
    ]);
    // Смена пароля обнуляет все активные сессии.
    await this.logoutAll(userId);
  }

  // ------------------------------ Внутреннее ------------------------------

  private async issueTokenPair(
    user: UserRow,
    familyId: string,
    ctx: RequestContext,
    tx: Db = this.db,
  ): Promise<TokenPair> {
    const accessToken = await signAccessToken({ userId: user.id, email: user.email, role: user.role });
    const refreshToken = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);

    await tx.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent, ip)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [user.id, familyId, hashOpaqueToken(refreshToken), expiresAt, ctx.userAgent ?? null, ctx.ip ?? null],
    );

    return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: accessTokenTtlSeconds() };
  }

  private async issueActionToken(
    userId: string,
    purpose: 'email_verify' | 'password_reset',
    ttlMinutes: number,
  ): Promise<string> {
    const token = generateOpaqueToken();
    // Активные токены того же назначения гасим, чтобы работал только последний.
    await this.db.query(
      'UPDATE user_action_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL',
      [userId, purpose],
    );
    await this.db.query(
      `INSERT INTO user_action_tokens (user_id, purpose, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [userId, purpose, hashOpaqueToken(token), new Date(Date.now() + ttlMinutes * 60_000)],
    );
    return token;
  }

  private async consumeActionToken(token: string, purpose: 'email_verify' | 'password_reset'): Promise<string> {
    const { rows } = await this.db.query<{ id: string; user_id: string }>(
      `UPDATE user_action_tokens
          SET used_at = now()
        WHERE token_hash = $1
          AND purpose = $2
          AND used_at IS NULL
          AND expires_at > now()
      RETURNING id, user_id`,
      [hashOpaqueToken(token), purpose],
    );
    const row = rows[0];
    if (!row) throw badRequest('Токен недействителен или просрочен');
    return row.user_id;
  }
}

/** Служебное исключение: токен успел забрать другой параллельный запрос. */
class ConcurrentRefreshError extends Error {
  constructor(readonly familyId: string) {
    super('concurrent refresh');
  }
}
