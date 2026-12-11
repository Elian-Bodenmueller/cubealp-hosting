import nodemailer from "nodemailer";

const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM } = process.env;

export const mailConfigured = Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS && MAIL_FROM);

const transport = mailConfigured
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT || 587),
      secure: Number(SMTP_PORT) === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    })
  : null;

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

// Returns false (instead of throwing) when mail isn't configured, so callers
// like password reset can still answer the user without leaking account info.
export async function sendMail(mail: Mail): Promise<boolean> {
  if (!transport) return false;
  await transport.sendMail({ from: MAIL_FROM, ...mail });
  return true;
}
