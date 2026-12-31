import React from 'react';

/* Questions that open one at a time or all together; the browser does the work. */
const Questions = ({ items }) => (
  <div className="qs">
    {items.map(({ q, a }) => (
      <details key={q}>
        <summary>{q}<i aria-hidden="true" /></summary>
        <p>{a}</p>
      </details>
    ))}
  </div>
);

export default Questions;
