/**
 * Tracks the offset between the server clock and the local C2 clock (ICD-002 section 2.1, D3):
 * 1. At each subscription: `offset = serverTime - midpoint(callStart, callEnd)`.
 * 2. On each live message: if `message.time > localNow + offset`, move the estimate forward
 *    (`message.time` is a lower bound of server time on arrival).
 * 3. Absent `serverTime` (OQ-017 interim) keeps offset `0`.
 */
export class ServerClockTracker {
  private offsetMs = 0;

  getOffsetMs(): number {
    return this.offsetMs;
  }

  /** Record `serverTime` from `subscribeIncident`. Returns true if the offset changed. */
  recordSubscription(
    callStartMs: number,
    callEndMs: number,
    serverTime: string | undefined,
  ): boolean {
    if (!serverTime) return false;
    const serverMs = Date.parse(serverTime);
    if (Number.isNaN(serverMs)) return false;
    const midpoint = (callStartMs + callEndMs) / 2;
    const next = Math.round(serverMs - midpoint);
    if (next === this.offsetMs) return false;
    this.offsetMs = next;
    return true;
  }

  /** Refine offset forward from a live message `time`. Never moves backward. */
  observeMessageTime(localNowMs: number, messageTime: string): boolean {
    const messageMs = Date.parse(messageTime);
    if (Number.isNaN(messageMs)) return false;
    const estimatedServerNow = localNowMs + this.offsetMs;
    if (messageMs <= estimatedServerNow) return false;
    const next = Math.round(messageMs - localNowMs);
    if (next === this.offsetMs) return false;
    this.offsetMs = next;
    return true;
  }
}
