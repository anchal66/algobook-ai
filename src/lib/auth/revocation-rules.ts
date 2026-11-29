/** Pure revocation rule (unit-tested): a token issued (auth_time, seconds) before `tokensValidAfterTime` is revoked. */
export function isRevokedAt(authTimeSec: number, validAfterMs: number): boolean {
  if (!validAfterMs) return false;
  return authTimeSec * 1000 < Math.floor(validAfterMs / 1000) * 1000;
}
