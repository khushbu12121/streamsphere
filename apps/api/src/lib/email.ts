/**
 * Development email notifications. Every email is written to the email_outbox table
 * (visible in the admin console). If SMTP_HOST is configured (Mailpit in docker-compose),
 * it is also delivered over SMTP. No real email provider is used.
 */
import nodemailer from 'nodemailer';
import { config } from './config.js';
import { pool, type Db } from './db.js';
import { logger } from './logger.js';

const transport = config.SMTP_HOST
  ? nodemailer.createTransport({ host: config.SMTP_HOST, port: config.SMTP_PORT, secure: false, connectionTimeout: 5000 })
  : null;

export async function sendEmail(
  msg: { to: string; template: string; subject: string; body: string; dedupeKey?: string },
  db: Db = pool,
) {
  const row = await db.query(
    `INSERT INTO email_outbox (to_email, template, subject, body, status, dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
    [msg.to, msg.template, msg.subject, msg.body, transport ? 'PENDING' : 'LOGGED', msg.dedupeKey ?? null],
  );
  const id = row.rows[0]?.id;
  if (!id || !transport) return;
  // Deliver outside the caller's transaction; failures are recorded, never thrown.
  setImmediate(async () => {
    try {
      await transport.sendMail({ from: config.MAIL_FROM, to: msg.to, subject: msg.subject, text: msg.body });
      await pool.query(`UPDATE email_outbox SET status='SENT', sent_at=now() WHERE id=$1`, [id]);
    } catch (err: any) {
      logger.warn({ err: err.message }, 'email delivery failed');
      await pool.query(`UPDATE email_outbox SET status='FAILED', error=$2 WHERE id=$1`, [id, String(err.message).slice(0, 500)]).catch(() => undefined);
    }
  });
}
