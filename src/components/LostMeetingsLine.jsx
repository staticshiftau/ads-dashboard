'use client';

import { lostMeetingNotes, meetingBreakdown } from '@/lib/pipeline';

/**
 * One line saying what happened to the bookings: what was lost, how far ahead it
 * was booked, what was left out of the count, and any discovery value that could
 * not be read (yellow). Renders nothing when there is nothing to say.
 * The wording is built in src/lib/pipeline.js.
 */
export default function LostMeetingsLine({ summary, showBreakdown = false }) {
  const notes = lostMeetingNotes(summary);
  const breakdown = showBreakdown ? meetingBreakdown(summary) : '';
  if (notes.length === 0 && !breakdown) return null;
  return (
    <p className="text-[11px] mb-4 -mt-3" data-lost-meetings style={{ color: 'var(--color-text-muted)' }}>
      {breakdown && <span>Meetings booked: {breakdown}. </span>}
      {notes.map((n) => (
        <span key={n.text} style={n.tone === 'warn' ? { color: 'var(--color-yellow)' } : undefined}>
          {n.text}{' '}
        </span>
      ))}
    </p>
  );
}
