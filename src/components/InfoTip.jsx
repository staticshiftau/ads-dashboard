'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MEETING_RULES } from '@/lib/pipeline';

const PANEL_WIDTH = 320;
const EDGE = 8;

/**
 * The small "i" beside a meeting number. Opens a panel with the counting rules.
 * The words come from MEETING_RULES in src/lib/pipeline.js, beside the code that
 * applies them, so the two are changed together.
 *
 * The panel is drawn on document.body with a fixed position worked out from the
 * button, so a table's scroll box cannot clip it and it stays on screen on a phone.
 */
export default function InfoTip({ rules = MEETING_RULES }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;

    const position = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(PANEL_WIDTH, window.innerWidth - EDGE * 2);
      const left = Math.max(EDGE, Math.min(rect.left, window.innerWidth - width - EDGE));
      const height = panelRef.current?.offsetHeight || 0;
      const below = rect.bottom + 6;
      const above = rect.top - 6 - height;
      // Below the button if it fits, else above, else wherever keeps the whole panel on screen.
      const top =
        below + height <= window.innerHeight - EDGE
          ? below
          : above >= EDGE
            ? above
            : Math.max(EDGE, window.innerHeight - height - EDGE);
      setPlace({ left, top, width });
    };
    position();
    // Second pass once the panel has a height, so it can flip above the button.
    const frame = requestAnimationFrame(position);

    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (e) => {
      if (buttonRef.current?.contains(e.target) || panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-info-tip
        aria-label={rules.title}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={(e) => {
          // Inside a sortable column header: open the panel, do not sort.
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center justify-center rounded-full align-middle ml-1 cursor-pointer"
        style={{
          width: 15,
          height: 15,
          fontSize: 10,
          lineHeight: 1,
          fontWeight: 700,
          fontStyle: 'italic',
          fontFamily: 'Georgia, serif',
          textTransform: 'none',
          color: open ? 'var(--color-bg)' : 'var(--color-text-muted)',
          background: open ? 'var(--color-accent-light)' : 'transparent',
          border: `1px solid ${open ? 'var(--color-accent-light)' : 'var(--color-text-muted)'}`,
        }}
      >
        i
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label={rules.title}
            data-info-panel
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              zIndex: 60,
              left: place?.left ?? EDGE,
              top: place?.top ?? EDGE,
              width: place?.width ?? PANEL_WIDTH,
              maxHeight: `calc(100vh - ${EDGE * 2}px)`,
              overflowY: 'auto',
              visibility: place ? 'visible' : 'hidden',
              background: 'var(--color-bg-card)',
              border: '1px solid var(--color-border)',
              borderRadius: 10,
              padding: '12px 14px',
              boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
              color: 'var(--color-text)',
              fontSize: 12,
              lineHeight: 1.45,
              fontWeight: 400,
              textAlign: 'left',
              textTransform: 'none',
              letterSpacing: 'normal',
              whiteSpace: 'normal',
            }}
          >
            <div className="font-semibold mb-2" style={{ fontSize: 13 }}>
              {rules.title}
            </div>
            {rules.sections.map((section) => (
              <div key={section.title} className="mb-2">
                <div className="font-semibold" style={{ color: 'var(--color-accent-light)' }}>
                  {section.title}
                </div>
                {section.lines.map((line) => (
                  <div key={line} style={{ color: 'var(--color-text-muted)' }}>
                    {line}
                  </div>
                ))}
              </div>
            ))}
            <div className="mt-2" style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
              {rules.footer}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
