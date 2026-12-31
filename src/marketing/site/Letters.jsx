import React from 'react';

/* One line of a headline, its letters dropping in one after another like the
 * job titles on the homepage. Screen readers get the line, not the letters. */
const Letters = ({ text, from = 0 }) => (
  <>
    <span className="lt-say">{text}</span>
    <span className="lt" aria-hidden="true">
      {[...text].map((c, i) => (
        c === ' ' ? ' ' : <i key={`${c}${i}`} style={{ '--r': i % 2 ? '40deg' : '-34deg', animationDelay: `${0.05 + (from + i) * 0.035}s` }}>{c}</i>
      ))}
    </span>
  </>
);

export default Letters;
