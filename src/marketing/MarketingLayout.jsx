import React, { useEffect, useRef } from 'react';
import MarketingNav from './components/MarketingNav';
import MarketingFooter from './components/MarketingFooter';
import { startSite } from './site/siteMotion';
import './marketing.css';
import './site/site.css';

const MarketingLayout = ({ children }) => {
  const root = useRef(null);
  useEffect(() => startSite(root.current), []);
  return (
    <div className="ms mkt-dmsans" ref={root}>
      <MarketingNav />
      <main>{children}</main>
      <MarketingFooter />
    </div>
  );
};

export default MarketingLayout;
