import type { FastifyBaseLogger } from 'fastify';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/**
 * Заглушка почты: письма пишутся в лог.
 * Для боевой отправки достаточно подставить реализацию поверх SMTP —
 * весь остальной код работает через интерфейс Mailer.
 */
export class LogMailer implements Mailer {
  constructor(private readonly logger: FastifyBaseLogger | Console = console) {}

  async send(mail: Mail): Promise<void> {
    this.logger.info({ to: mail.to, subject: mail.subject }, `[mail] ${mail.subject}\n${mail.text}`);
  }
}
