/* Scroll movement for the pages behind the homepage, in the homepage's manner:
 * things are thrown in and overshoot, the Cargo mark turns as you scroll, and
 * photos slide at their own speeds. Forms are left still. Everything is visible
 * without this running. Call with the .ms element; returns the clean-up. */
const THROWN = '.sec h2, .offer h2, .wi-line span';
const RISING = '.wi-body, .wi-list > div, .split > .txt, .plain > div, .qs details, .pr-ticks li, .offer > p, .offer-go, .legal section > div';

export function startSite(root) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const all = (s) => [...root.querySelectorAll(s)].filter((e) => !e.closest('form, .pr-flow'));

  // Anything still below the fold waits off to one side until it is reached.
  // Checked by height alone: something waiting off-screen sideways never
  // counts as visible to an IntersectionObserver.
  let waiting = [];
  const wait = (els, kind) => els.forEach((e) => {
    if (e.getBoundingClientRect().top < innerHeight * 0.9) return;
    e.classList.add(kind);
    waiting.push(e);
  });
  wait(all(THROWN), 'mv-throw');
  wait(all(RISING), 'mv-rise');

  const marks = all('.nv-mark');
  const big = all('.offer-mark');
  const photos = all('.ph-photos img');
  const figure = root.querySelector('.ph-figure');
  const shot = root.querySelector('.ph-shot');
  const spreads = all('.wi-pic img');
  const quote = root.querySelector('.quote blockquote');
  const words = quote ? [...quote.querySelectorAll('i')] : [];

  let raf = 0;
  const tick = () => {
    raf = 0;
    const y = scrollY;
    const arrived = waiting.filter((e) => e.getBoundingClientRect().top < innerHeight * 0.92);
    if (arrived.length) {
      waiting = waiting.filter((e) => !arrived.includes(e));
      arrived.forEach((e, i) => {
        e.style.transitionDelay = `${Math.min(i, 8) * 0.07}s`;
        e.classList.add('mv-in');
      });
    }
    marks.forEach((e) => { e.style.rotate = `${y * 0.16}deg`; });
    big.forEach((e) => { e.style.rotate = `${y * 0.12}deg`; });
    if (y < innerHeight * 1.4) {
      photos.forEach((e, i) => { e.style.translate = `0 ${-y * [0.1, 0.32, 0.22, 0.42][i % 4]}px`; });
      if (figure) figure.style.translate = `0 ${y * 0.16}px`;
      if (shot) shot.style.translate = `0 ${-y * 0.22}px`;
    }
    spreads.forEach((e) => {
      const b = e.parentNode.getBoundingClientRect();
      if (b.top < innerHeight && b.bottom > 0) e.style.scale = 1.14 - 0.14 * Math.min(1, 1 - b.top / innerHeight);
    });
    if (quote) {
      const b = quote.getBoundingClientRect();
      const p = (innerHeight * 0.88 - b.top) / (innerHeight * 0.55);
      words.forEach((w, i) => { w.style.opacity = p * words.length > i ? 1 : 0.22; });
    }
  };
  const ask = () => { raf ||= requestAnimationFrame(tick); };
  addEventListener('scroll', ask, { passive: true });
  addEventListener('resize', ask);
  tick();
  return () => {
    cancelAnimationFrame(raf);
    removeEventListener('scroll', ask);
    removeEventListener('resize', ask);
  };
}
