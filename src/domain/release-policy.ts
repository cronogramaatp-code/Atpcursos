/** Pure release policy; UTC epoch seconds. No access or side effects. */
export const DAY_SECONDS = 86400;
export const FINAL_RELEASE_DAY = 7;

export function releaseOffsetSeconds(index: number, count: number, initialCount = 1): number {
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(index) || index < 0 || index >= count ||
      !Number.isSafeInteger(initialCount) || initialCount < 1) throw new Error("INVALID_RELEASE_SCHEDULE");
  if (count === 1) return 0;
  const immediate = Math.min(initialCount, count - 1);
  if (index < immediate) return 0;
  // Keep at least the last file locked until 7 complete days have elapsed.
  return Math.ceil(((index - immediate + 1) / (count - immediate)) * FINAL_RELEASE_DAY) * DAY_SECONDS;
}

export function releaseAt(paidAt: number, offset: number): number {
  if (!Number.isSafeInteger(paidAt) || paidAt <= 0 || !Number.isSafeInteger(offset) ||
      offset < 0 || offset > FINAL_RELEASE_DAY * DAY_SECONDS || !Number.isSafeInteger(paidAt + offset))
    throw new Error("INVALID_RELEASE_TIME");
  return paidAt + offset;
}

/** This predicate is necessary, not sufficient: caller must also verify ownership,
 * revocation, and existence of the individualized file. Fail closed on bad dates. */
export function releaseIsDue(status: string, paidAt: number, offset: number, now: number): boolean {
  if (status !== "paid" && status !== "delivered") return false;
  if (!Number.isSafeInteger(now) || now <= 0) return false;
  try { return now >= releaseAt(paidAt, offset); }
  catch { return false; }
}
