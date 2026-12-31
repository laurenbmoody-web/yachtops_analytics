import React from 'react';
import { SCRIB } from './scribbles';

const BOXES = {
  loop: '0 0 620 420', crown: '0 0 300 170', what: '0 -10 260 220', steam: '0 0 190 130', under: '0 0 900 75', bang: '0 0 600 460',
};

/* A marker-pen scribble that draws itself in once. Style the stroke with CSS. */
const Scribble = ({ name, className = '', delay = 0.75, stretch = false }) => (
  <svg className={`scribble ${className}`} viewBox={BOXES[name]} preserveAspectRatio={stretch ? 'none' : undefined} aria-hidden="true">
    {SCRIB[name].flatMap((stroke, i) => stroke.map(([width, d], j) => (
      <path key={`${i}-${j}`} d={d} strokeWidth={width} pathLength="1" style={{ animationDelay: `${delay + i * 0.12}s` }} />
    )))}
  </svg>
);

export default Scribble;
