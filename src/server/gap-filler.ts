/** A public slot is rejected when it would leave a hole shorter than the shortest bookable service. */
export function hasMicroGap(
  shiftStart: number,
  shiftEnd: number,
  ranges: { start: number; end: number }[],
  minDuration: number,
): boolean {
  const clipped = ranges
    .map((range) => ({
      start: Math.max(shiftStart, range.start),
      end: Math.min(shiftEnd, range.end),
    }))
    .filter((range) => range.end > range.start)
    .sort((a, b) => a.start - b.start);
  let cursor = shiftStart;
  for (const range of clipped) {
    const gap = range.start - cursor;
    if (gap > 0 && gap < minDuration) return true;
    cursor = Math.max(cursor, range.end);
  }
  const tail = shiftEnd - cursor;
  return tail > 0 && tail < minDuration;
}
