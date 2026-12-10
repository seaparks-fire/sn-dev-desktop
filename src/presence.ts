// Teams presence: only nudge Teams while you're genuinely active on the PC.
export function shouldKeepActive(systemIdleSeconds: number, idleLimitMinutes: number, locked: boolean): boolean {
  return !locked && systemIdleSeconds < idleLimitMinutes * 60;
}
