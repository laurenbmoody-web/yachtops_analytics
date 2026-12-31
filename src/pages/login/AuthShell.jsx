import React from 'react';
import './login.css';

/* The log in page's two halves, for the pages around it: forgotten password,
 * reset password and supplier sign-up. Children go in the white half. */
const AuthShell = ({ lines, photo, title, lead, error, wide = false, children }) => (
  <div id="cargo-login-root">
    <main className="cl-grid">
      <section className="cl-left">
        <a href="/" className="cl-brand" aria-label="Cargo home"><i className="cl-brand-mark" /><i className="cl-brand-word" /></a>
        <p className="cl-headline">{lines.map((l) => <span key={l} className="cl-line">{l}</span>)}</p>
        <img className={`cl-photo cl-photo-${photo}`} src={`/images/home/${photo}.webp`} alt="" />
      </section>
      <div className="cl-right">
        <section className={`cl-card${wide ? ' cl-card-wide' : ''}`}>
          <div className="cl-card-head">
            <h1 className="cl-card-title">{title}</h1>
            {lead && <p className="cl-lead">{lead}</p>}
          </div>
          {error && <div className="cl-error" role="alert"><span>{error}</span></div>}
          {children}
        </section>
      </div>
    </main>
  </div>
);

export const AuthField = ({ id, label, ...input }) => (
  <div className="cl-field">
    <label className="cl-label" htmlFor={id}>{label}</label>
    <input id={id} {...input} />
  </div>
);

export default AuthShell;
