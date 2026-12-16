'use client';

import { Fragment, useEffect, useState } from 'react';
import { parseAdName, rollUpAds } from '@/lib/adGroups';
import InfoTip from './InfoTip';

const LEVELS = [
  { value: 'ads', label: 'Individual ads' },
  { value: 'copyFormat', label: 'By copy + format' },
  { value: 'copy', label: 'By copy' },
];

const money = (n) => (n > 0 ? `$${n.toFixed(2)}` : '-');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Per-ad table.
 *
 * `ads` come from matchLeadsToAds, so each lead is counted once. `unmatched` is the
 * leads that matched no ad (one object, or one per client on the overview) and is
 * shown as its own last row, never mixed into `ads`.
 *
 * `level` and `onLevelChange` are held by the page so the choice survives a change of
 * date range or tab. Without `onLevelChange` there is no switch (overview page).
 */
export default function AdTable({ ads, showClient = false, unmatched = null, level = 'ads', onLevelChange }) {
  const [sortBy, setSortBy] = useState('totalLeads');
  const [sortDir, setSortDir] = useState('desc');
  const [open, setOpen] = useState(() => new Set());
  const [picture, setPicture] = useState(null);

  const activeLevel = onLevelChange ? level : 'ads';
  const grouped = activeLevel !== 'ads';

  const handleSort = (field) => {
    if (sortBy === field) {
      setSortDir(sortDir === 'desc' ? 'asc' : 'desc');
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
  };

  const toggle = (key) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const rows = grouped ? rollUpAds(ads, activeLevel) : ads;
  const sorted = [...rows].sort((a, b) => {
    const aVal = a[sortBy] ?? 0;
    const bVal = b[sortBy] ?? 0;
    return sortDir === 'desc' ? bVal - aVal : aVal - bVal;
  });

  const unmatchedList = (Array.isArray(unmatched) ? unmatched : unmatched ? [unmatched] : []).filter(
    (u) => u && u.totalLeads > 0
  );
  const noFormatCount = grouped ? ads.filter((a) => parseAdName(a.adName).formatKey === '').length : 0;

  const sort = { by: sortBy, dir: sortDir, onSort: handleSort };

  const colCount = (showClient ? 15 : 14) + (grouped ? 1 : 0);

  const adKey = (ad, i) => ad.adId || `${ad.clientSlug || ''}|${ad.campaignName}|${ad.adName}|${i}`;

  return (
    <div>
      {onLevelChange && (
        <div className="mb-3">
          <div
            className="inline-flex flex-wrap rounded-lg overflow-hidden"
            style={{ border: '1px solid var(--color-border)' }}
            role="group"
            aria-label="Group ads"
          >
            {LEVELS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => onLevelChange(opt.value)}
                aria-pressed={activeLevel === opt.value}
                className="px-3 py-1.5 text-xs font-medium transition-colors"
                style={{
                  background: activeLevel === opt.value ? 'var(--color-accent)' : 'transparent',
                  color: activeLevel === opt.value ? 'white' : 'var(--color-text-muted)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {grouped && (
            <p className="text-[11px] mt-1.5" style={{ color: 'var(--color-text-muted)' }}>
              Grouped by ad name (date - hook | format), across campaigns. Click a row to see what is
              inside it.
              {noFormatCount > 0 && (
                <span style={{ color: 'var(--color-yellow)' }}>
                  {' '}
                  {plural(noFormatCount, 'ad')} {noFormatCount === 1 ? 'has' : 'have'} no format in{' '}
                  {noFormatCount === 1 ? 'its' : 'their'} name.
                </span>
              )}
            </p>
          )}
        </div>
      )}

      <div className="table-container glass-card">
        <table>
          <thead>
            <tr>
              {grouped && <th style={{ width: 24 }}></th>}
              {showClient && <th>Client</th>}
              <th>{grouped ? (activeLevel === 'copy' ? 'Copy' : 'Copy + format') : 'Ad Name'}</th>
              <th>Status</th>
              <SortHead sort={sort} field="totalLeads">Leads</SortHead>
              <SortHead sort={sort} field="meetings" info>Meetings</SortHead>
              <SortHead sort={sort} field="qualifiedMeetings" info>Qual. Mtgs</SortHead>
              <SortHead sort={sort} field="totalSpend">Spend</SortHead>
              <SortHead sort={sort} field="cpl">CPL</SortHead>
              <SortHead sort={sort} field="costPerBookedMeeting">Cost/Mtg</SortHead>
              <SortHead sort={sort} field="costPerQualifiedMeeting">Cost/Qual Mtg</SortHead>
              <SortHead sort={sort} field="totalLinkClicks">Link Clicks</SortHead>
              <SortHead sort={sort} field="costPerLinkClick">Cost/Click</SortHead>
              <SortHead sort={sort} field="totalImpressions">Impressions</SortHead>
              <th>Days</th>
              <th>Performance</th>
            </tr>
          </thead>
          <tbody>
            {!grouped &&
              sorted.map((ad, i) => (
                <DataRow
                  key={adKey(ad, i)}
                  row={ad}
                  showClient={showClient}
                  name={ad.adName}
                  sub={adSub(ad)}
                  onPicture={setPicture}
                />
              ))}

            {grouped &&
              sorted.map((group) => {
                const isOpen = open.has(group.groupKey);
                const what =
                  activeLevel === 'copy'
                    ? `${plural(group.formatCount, 'format')} · ${plural(group.adCount, 'ad')} in ${plural(group.campaignCount, 'campaign')}`
                    : `${plural(group.adCount, 'ad')} in ${plural(group.campaignCount, 'campaign')}`;
                return (
                  <Fragment key={group.groupKey}>
                    <DataRow
                      row={group}
                      showClient={showClient}
                      expander={isOpen ? '▼' : '▶'}
                      onToggle={() => toggle(group.groupKey)}
                      highlight={isOpen}
                      name={activeLevel === 'copy' ? group.copyText : `${group.copyText} | ${group.formatText}`}
                      sub={what}
                      onPicture={setPicture}
                    />
                    {isOpen &&
                      activeLevel === 'copy' &&
                      group.formats.map((format) => {
                        const formatOpen = open.has(format.groupKey);
                        return (
                          <Fragment key={format.groupKey}>
                            <DataRow
                              row={format}
                              showClient={showClient}
                              depth={1}
                              expander={formatOpen ? '▼' : '▶'}
                              onToggle={() => toggle(format.groupKey)}
                              name={format.formatText}
                              sub={`${plural(format.adCount, 'ad')} in ${plural(format.campaignCount, 'campaign')}`}
                              onPicture={setPicture}
                            />
                            {formatOpen &&
                              format.ads.map((ad, i) => (
                                <DataRow
                                  key={adKey(ad, i)}
                                  row={ad}
                                  showClient={showClient}
                                  depth={2}
                                  expander=""
                                  name={ad.adName}
                                  sub={adSub(ad)}
                                  onPicture={setPicture}
                                />
                              ))}
                          </Fragment>
                        );
                      })}
                    {isOpen &&
                      activeLevel === 'copyFormat' &&
                      group.ads.map((ad, i) => (
                        <DataRow
                          key={adKey(ad, i)}
                          row={ad}
                          showClient={showClient}
                          depth={1}
                          expander=""
                          name={ad.adName}
                          sub={adSub(ad)}
                          onPicture={setPicture}
                        />
                      ))}
                  </Fragment>
                );
              })}

            {unmatchedList.map((u, i) => {
              const key = `unmatched:${u.clientSlug || i}`;
              const isOpen = open.has(key);
              return (
                <Fragment key={key}>
                  <tr className="cursor-pointer" onClick={() => toggle(key)} data-row="unmatched">
                    {grouped && (
                      <td className="text-center text-xs" style={{ color: 'var(--color-text-muted)' }}>
                        {isOpen ? '▼' : '▶'}
                      </td>
                    )}
                    {showClient && <td className="font-medium text-[12px]">{u.clientName || '-'}</td>}
                    <td>
                      <div className="font-medium text-[12px]" style={{ color: 'var(--color-yellow)' }}>
                        {!grouped && <span className="mr-1">{isOpen ? '▼' : '▶'}</span>}
                        Leads with no matching ad
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--color-text-muted)' }}>
                        In the Leads Tracker, but the ad name is blank or not in Meta for this range.
                        Click to list them.
                      </div>
                    </td>
                    <td>-</td>
                    <td>
                      <span className="font-bold">{u.totalLeads}</span>
                    </td>
                    <td>
                      <span className="font-bold">{u.meetings}</span>
                    </td>
                    <td>{u.qualifiedMeetings}</td>
                    <td colSpan={9} style={{ color: 'var(--color-text-muted)' }}>
                      No spend can be tied to these leads
                    </td>
                  </tr>
                  {isOpen &&
                    u.rows.map((r, j) => (
                      <tr key={`${key}:${j}`} style={{ background: 'rgba(234,179,8,0.04)' }}>
                        {grouped && <td></td>}
                        {showClient && <td></td>}
                        <td>
                          <div className="text-[11px] pl-4 break-words" style={{ maxWidth: 420 }}>
                            ↳ {r.adName || 'No ad name in the tracker'}
                          </div>
                          <div
                            className="text-[10px] pl-4 break-words"
                            style={{ color: 'var(--color-text-muted)', maxWidth: 420 }}
                          >
                            {[r.campaignName || 'No campaign', r.adSetName].filter(Boolean).join(' · ')}
                          </div>
                        </td>
                        <td></td>
                        <td className="text-[12px]">{r.leads}</td>
                        <td className="text-[12px]">{r.meetings}</td>
                        <td className="text-[12px]">{r.qualifiedMeetings}</td>
                        <td colSpan={9}></td>
                      </tr>
                    ))}
                </Fragment>
              );
            })}

            {sorted.length === 0 && unmatchedList.length === 0 && (
              <tr>
                <td
                  colSpan={colCount}
                  className="text-center py-8"
                  style={{ color: 'var(--color-text-muted)' }}
                >
                  No ad data available
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {picture && <PictureViewer picture={picture} onClose={() => setPicture(null)} />}
    </div>
  );
}

function SortHead({ sort, field, children, info }) {
  return (
    <th className="cursor-pointer hover:text-white" onClick={() => sort.onSort(field)}>
      {children}
      {info && <InfoTip />}
      {sort.by === field && <span className="ml-1">{sort.dir === 'desc' ? '↓' : '↑'}</span>}
    </th>
  );
}

function statusColor(status) {
  const s = (status || '').toUpperCase();
  if (s === 'ACTIVE' || s.endsWith(' ACTIVE')) return 'var(--color-green)';
  if (s === 'PAUSED') return 'var(--color-yellow)';
  if (s === 'IN REVIEW' || s === 'PROCESSING') return 'var(--color-accent-light)';
  if (s === 'ARCHIVED') return 'var(--color-text-muted)';
  return 'var(--color-red)';
}

function LeadBadge({ leads, spend }) {
  const tone =
    leads > 0
      ? { background: 'rgba(34,197,94,0.1)', color: 'var(--color-green)', text: `${leads} leads` }
      : spend > 10
        ? { background: 'rgba(239,68,68,0.1)', color: 'var(--color-red)', text: '0 leads - Replace?' }
        : { background: 'rgba(234,179,8,0.1)', color: 'var(--color-yellow)', text: '0 leads' };
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium"
      style={{ background: tone.background, color: tone.color }}
    >
      {tone.text}
    </span>
  );
}

/** One row of numbers: an individual ad, or a group of ads. Same columns either way. */
// Under an ad's name: its ad set, then its campaign. The same script can run in two ad
// sets, so the name alone does not say which ad this is (Karl, 15 Dec 2026).
function adSub(ad) {
  return [ad.adSetName && `Ad set: ${ad.adSetName}`, ad.campaignName && `Campaign: ${ad.campaignName}`]
    .filter(Boolean)
    .join(' · ');
}

function DataRow({ row, showClient, name, sub, depth = 0, expander, onToggle, highlight, onPicture }) {
  const hasExpanderCell = expander !== undefined;
  // Names wrap, never clip. The width only decides where a long name breaks.
  const nameWidth = 420;
  return (
    <tr
      className={onToggle ? 'cursor-pointer' : undefined}
      onClick={onToggle}
      style={{
        background: highlight
          ? 'rgba(55,160,232,0.06)'
          : depth > 0
            ? `rgba(55,160,232,${depth === 1 ? 0.03 : 0.015})`
            : undefined,
      }}
    >
      {hasExpanderCell && (
        <td className="text-center text-xs" style={{ color: 'var(--color-text-muted)' }}>
          {depth === 0 ? expander : ''}
        </td>
      )}
      {showClient && <td className="font-medium text-[12px]">{depth === 0 ? row.clientName || '-' : ''}</td>}
      <td>
        <div className="flex items-center gap-2" style={{ paddingLeft: depth * 16 }}>
          {depth > 0 && expander ? (
            <span className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
              {expander}
            </span>
          ) : null}
          <Thumb row={row} name={name} onPicture={onPicture} />
          <div className="whitespace-normal" style={{ minWidth: 300 }}>
            <div
              className="font-medium text-[12px] break-words"
              style={{ maxWidth: nameWidth }}
              title={name}
            >
              {name}
            </div>
            {sub && (
              <div
                className="text-[10px] break-words"
                style={{ color: 'var(--color-text-muted)', maxWidth: nameWidth }}
                title={sub}
              >
                {sub}
              </div>
            )}
            {row.sharesNameWith > 0 && (
              <div className="text-[10px]" style={{ color: 'var(--color-yellow)', maxWidth: nameWidth }}>
                Shares its name with {plural(row.sharesNameWith, 'other ad')}, leads cannot be split
              </div>
            )}
          </div>
        </div>
      </td>
      <td>
        <div className="flex items-center gap-1.5">
          <span
            className="w-1.5 h-1.5 rounded-full inline-block"
            style={{ background: statusColor(row.status) }}
          />
          <span className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
            {row.status || '-'}
          </span>
        </div>
      </td>
      <td>
        <span
          className="font-bold"
          style={{ color: row.totalLeads > 0 ? 'var(--color-green)' : 'var(--color-text-muted)' }}
        >
          {row.totalLeads}
        </span>
      </td>
      <td>
        <span
          className="font-bold"
          style={{ color: row.meetings > 0 ? 'var(--color-orange)' : 'var(--color-text-muted)' }}
        >
          {row.meetings || 0}
        </span>
      </td>
      <td>
        <span style={{ color: row.qualifiedMeetings > 0 ? 'var(--color-orange)' : 'var(--color-text-muted)' }}>
          {row.qualifiedMeetings || 0}
        </span>
      </td>
      <td>${(row.totalSpend || 0).toFixed(2)}</td>
      <td>
        <span style={{ color: row.cpl > 0 ? 'var(--color-text)' : 'var(--color-text-muted)' }}>
          {money(row.cpl)}
        </span>
      </td>
      <td>
        <span
          style={{ color: row.costPerBookedMeeting > 0 ? 'var(--color-orange)' : 'var(--color-text-muted)' }}
        >
          {money(row.costPerBookedMeeting)}
        </span>
      </td>
      <td>
        <span
          style={{ color: row.costPerQualifiedMeeting > 0 ? 'var(--color-orange)' : 'var(--color-text-muted)' }}
        >
          {money(row.costPerQualifiedMeeting)}
        </span>
      </td>
      <td>{row.totalLinkClicks || 0}</td>
      <td>{money(row.costPerLinkClick)}</td>
      <td>{(row.totalImpressions || 0).toLocaleString()}</td>
      <td>{row.days}</td>
      <td>
        <LeadBadge leads={row.totalLeads} spend={row.totalSpend || 0} />
      </td>
    </tr>
  );
}

const THUMB = { width: 40, height: 50 };

/** Small picture of the ad. A missing or expired picture shows a plain box, never a broken image. */
function Thumb({ row, name, onPicture }) {
  const [failed, setFailed] = useState(false);
  const src = row.thumbnailUrl;

  if (!src || failed) {
    return (
      <div
        aria-hidden="true"
        className="rounded shrink-0"
        style={{ ...THUMB, background: 'rgba(141,164,196,0.12)', border: '1px solid var(--color-border)' }}
      />
    );
  }
  return (
    <button
      type="button"
      className="relative rounded overflow-hidden shrink-0"
      style={{ ...THUMB, border: '1px solid var(--color-border)', padding: 0, cursor: 'zoom-in' }}
      aria-label={`Open picture of ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        onPicture({ src: row.imageUrl || src, fallback: src, name, isVideo: row.isVideo });
      }}
    >
      {/* Plain img: the links are signed by Meta and expire, so they must not be cached or resized by Next. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
      />
      {row.isVideo && (
        <span
          className="absolute left-0 right-0 bottom-0 text-center font-semibold"
          style={{ background: 'rgba(0,0,0,0.7)', color: 'white', fontSize: 8, lineHeight: '11px' }}
        >
          Video
        </span>
      )}
    </button>
  );
}

function PictureViewer({ picture, onClose }) {
  const [src, setSrc] = useState(picture.src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Picture of ${picture.name}`}
      onClick={onClose}
      className="fixed inset-0 flex items-center justify-center p-4"
      style={{ background: 'rgba(3,8,18,0.85)', zIndex: 50 }}
    >
      <div onClick={(e) => e.stopPropagation()} className="flex flex-col items-center" style={{ maxWidth: '100%' }}>
        <div className="flex justify-end w-full mb-2">
          <button
            type="button"
            onClick={onClose}
            autoFocus
            className="px-3 py-1 rounded text-xs font-medium"
            style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
          >
            Close
          </button>
        </div>
        {failed ? (
          <div className="text-sm p-8 rounded" style={{ background: 'var(--color-bg-card)' }}>
            The picture could not be loaded. Refresh the page to get a new link from Meta.
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={`Ad: ${picture.name}`}
            referrerPolicy="no-referrer"
            onError={() => (src !== picture.fallback ? setSrc(picture.fallback) : setFailed(true))}
            style={{ maxHeight: '78vh', maxWidth: '100%', borderRadius: 8, display: 'block' }}
          />
        )}
        <div className="text-xs mt-3 text-center break-words" style={{ maxWidth: 560 }}>
          {picture.name}
          {picture.isVideo && (
            <span style={{ color: 'var(--color-text-muted)' }}> · still frame from a video ad</span>
          )}
        </div>
      </div>
    </div>
  );
}
