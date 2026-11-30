import { closingExtensionMinutes } from './reservation-rules.js';

const minute = 60_000;
export function fitQueueOffer({ start, end }, minutes, now, {
  maximumCycleMinutes: maximum, closes, handoverMinutes, queueOfferMinutes,
}) {
  const duration = minutes * minute;
  const handoverTime = handoverMinutes * minute;
  const offerTime = queueOfferMinutes * minute;
  if (minutes <= maximum) {
    const limit = Math.min(end, closes - 1);
    const latestStart = limit - duration - handoverTime;
    if (start <= latestStart) {
      const immediate = start === now;
      // Protect enough time for the full cycle even if the resident starts near the deadline.
      const expiresAt = immediate ? Math.min(now + offerTime, latestStart) : Math.min(now + offerTime, start);
      if (expiresAt > now) {
        return { immediate, startsAt: start, endsAt: (immediate ? expiresAt : start) + duration + handoverTime, expiresAt };
      }
    }
  }
  const startsAt = closes - duration;
  if (end === closes && minutes <= maximum + closingExtensionMinutes && startsAt >= start) {
    const expiresAt = Math.min(now + offerTime, startsAt);
    if (expiresAt > now) return { immediate: false, startsAt, endsAt: closes, expiresAt };
  }
  return null;
}

export function queueOpenings(blocks, releases, now, closes) {
  const gaps = [];
  let cursor = now;
  const sorted = [...blocks, { starts_at: closes, ends_at: closes }].sort((a, b) => a.starts_at - b.starts_at);
  for (const block of sorted) {
    const boundary = Math.min(+block.starts_at, closes);
    if (cursor < boundary) {
      // Future gaps join the queue flow when a previously held interval is released.
      const released = releases.find(release => +release.starts_at < boundary && +release.ends_at > cursor);
      if (cursor === now || released) {
        gaps.push({ start: cursor === now ? now : Math.max(cursor, +released.starts_at), end: boundary });
      }
    }
    cursor = Math.max(cursor, +block.ends_at);
    if (cursor >= closes) break;
  }
  return gaps;
}
