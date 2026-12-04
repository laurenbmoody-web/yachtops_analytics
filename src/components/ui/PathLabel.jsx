import React from 'react';
import './PathLabel.css';

/**
 * A materialized location/category path shown compactly: just the last segment,
 * with the full path on hover (native tooltip). A faint "…/" marks that there's
 * more above it. Keeps long paths like
 *   Crew > Uniform > Womens > General > Off Charter > Top
 * from cluttering a row — you see "Top", hover for the rest.
 *
 * Accepts a `>`/`›`-joined string (or an array of segments).
 */
export default function PathLabel({ path, segments, className = '', title: titleProp }) {
  const parts = Array.isArray(segments)
    ? segments.filter(Boolean).map((s) => String(s).trim())
    : String(path || '').split(/\s*[>›]\s*/).map((s) => s.trim()).filter(Boolean);

  if (parts.length === 0) return null;

  const last = parts[parts.length - 1];
  const pretty = parts.join(' › ');
  const hasMore = parts.length > 1;

  return (
    <span
      className={`pathlabel${className ? ` ${className}` : ''}`}
      title={titleProp || (hasMore ? pretty : undefined)}
    >
      {hasMore && <span className="pathlabel-more" aria-hidden="true">…/</span>}
      {last}
    </span>
  );
}
