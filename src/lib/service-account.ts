/**
 * Parses FIREBASE_SERVICE_ACCOUNT_KEY. Vercel stores the one-line JSON as-is, but `vercel env pull` writes it inside
 * double quotes and dotenv then expands the `\n` escapes of `private_key` into real newlines, which JSON rejects
 * inside a string. So: parse as-is first (one-line or pretty-printed JSON), and only if that fails re-escape every
 * raw newline — in one-line JSON they can only have come from that expansion.
 * Never echoes the value: error messages must not leak key material.
 */
export type ServiceAccountJson = { project_id: string; client_email: string; private_key: string; [k: string]: unknown };

export function parseServiceAccountJson(raw: string): ServiceAccountJson {
  const text = raw.trim();
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(text.replace(/\r?\n/g, "\\n"));
    } catch {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY is set but is not valid JSON. Paste the full service account JSON as one line, or use FIREBASE_SERVICE_ACCOUNT_PATH.");
    }
  }
}
