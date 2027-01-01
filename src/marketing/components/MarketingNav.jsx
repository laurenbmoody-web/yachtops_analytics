import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

const LINKS = [['What’s in it', '/features'], ['Pricing', '/pricing'], ['About', '/about'], ['FAQ', '/faq'], ['Contact', '/contact']];

/* The bar on every public page except the homepage, which draws its own. */
const MarketingNav = () => {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <header className={`nv${open ? ' is-open' : ''}`}>
      <Link to="/" className="nv-logo" aria-label="Cargo home"><i className="nv-mark" /><i className="nv-word" /></Link>
      <nav className="nv-links" id="nv-links" aria-label="Main">
        {LINKS.map(([label, to]) => <NavLink key={to} to={to}>{label}</NavLink>)}
        <Link className="nv-m" to="/start">Send us your spreadsheet</Link>
      </nav>
      <div className="nv-act">
        <Link to="/login" className="nv-in">Log in</Link>
        <Link to="/start" className="btn">Send us your spreadsheet</Link>
        <button type="button" className="nv-menu" aria-expanded={open} aria-controls="nv-links" onClick={() => setOpen((v) => !v)}>
          {open ? 'Close' : 'Menu'}
        </button>
      </div>
    </header>
  );
};

export default MarketingNav;
