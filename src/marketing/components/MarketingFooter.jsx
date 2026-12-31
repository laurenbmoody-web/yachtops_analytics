import React from 'react';
import { Link } from 'react-router-dom';

const LINKS = [['What’s in it', '/features'], ['Pricing', '/pricing'], ['About', '/about'], ['FAQ', '/faq'], ['Contact', '/contact'], ['Privacy', '/privacy'], ['Terms', '/terms']];

/* Same footer as the homepage. Keep the company details in sync with
 * PrivacyPolicyPage, TermsPage and HomePage. */
const MarketingFooter = () => (
  <footer className="foot">
    <div className="foot-row">
      <b>Yachts, but organised.</b>
      <nav aria-label="Footer">
        {LINKS.map(([label, to]) => <Link key={to} to={to}>{label}</Link>)}
        <a href="https://www.instagram.com/cargo_technologyltd" target="_blank" rel="noopener noreferrer" aria-label="Instagram" className="foot-soc">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><rect x="1.6" y="1.6" width="20.8" height="20.8" rx="6" /><circle cx="12" cy="12" r="4.9" /><circle cx="18" cy="6" r="1.4" fill="currentColor" stroke="none" /></svg>
        </a>
        <a href="https://www.facebook.com/share/18UE33fLNg/?mibextid=LQQJ4d" target="_blank" rel="noopener noreferrer" aria-label="Facebook" className="foot-soc">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M24 12.07C24 5.41 18.63 0 12 0S0 5.41 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z" /></svg>
        </a>
      </nav>
    </div>
    <p>© {new Date().getFullYear()} Cargo Technology Ltd. Registered in England and Wales, company no. 17525300. Registered office: 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ.</p>
  </footer>
);

export default MarketingFooter;
