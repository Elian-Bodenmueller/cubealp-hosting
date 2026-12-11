import { Pool } from "pg";
import fs from "node:fs";
import path from "node:path";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export async function migrate(): Promise<void> {
  const schemaPath = path.join(__dirname, "..", "db", "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  await pool.query(sql);

  const admins = adminEmails();
  if (admins.length) {
    await pool.query("UPDATE users SET is_admin = true WHERE lower(email) = ANY($1)", [admins]);
  }
}

export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}
