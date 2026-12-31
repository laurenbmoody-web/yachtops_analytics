import React from 'react';
import Scribble from '../home/Scribble';
import Letters from './Letters';

/* The opening of an inner page: plain big type, a line of text, a hand-written
 * note and a picture. `mark` draws a marker-pen ring or underline on the last
 * line; `split` runs the two lines either side of the figure instead. */
const PageHero = ({ tone = 'navy', lines, mark, note, children, figure, scribble, photos, shot, action, split = false, small = false }) => {
  const person = figure && (
    <div className="ph-figure" aria-hidden="true">
      <div className="ph-sway">
        <img src={`/images/home/${figure}.webp`} alt="" />
        {scribble && <Scribble name={scribble} className={`ph-scr-${scribble}`} />}
      </div>
    </div>
  );
  const words = (
    <>
      {children && <p className="ph-lede">{children}</p>}
      {action && <div className="ph-act">{action}</div>}
      {note && <p className="ph-note">{note}</p>}
    </>
  );
  const cls = ['ph-hero', `ph-${tone}`, small && 'ph-small', split && 'ph-split', !split && (figure || photos || shot) && 'ph-has-fig'].filter(Boolean).join(' ');

  if (split) {
    return (
      <section className={cls}>
        <div className="ph-in">
          <h1><span className="ph-line"><Letters text={lines[0]} /> </span><span className="ph-line"><Letters text={lines[1]} from={lines[0].length} /></span></h1>
          {person}
          <div className="ph-foot">{words}</div>
        </div>
      </section>
    );
  }

  return (
    <section className={cls}>
      <div className="ph-in">
        <div className="ph-words">
          <h1>
            {lines.map((l, i) => (
              <span key={l} className="ph-line">
                <Letters text={l} from={i * lines[0].length} />{' '}
                {mark && i === lines.length - 1 && <Scribble name={mark} className={`ph-mark-${mark}`} delay={1.05} stretch />}
              </span>
            ))}
          </h1>
          {words}
        </div>
        {photos && (
          <div className="ph-photos" aria-hidden="true">
            {photos.map((f) => <img key={f} src={`/images/home/${f}.webp`} alt="" />)}
          </div>
        )}
        {shot}
        {person}
      </div>
    </section>
  );
};

export default PageHero;
