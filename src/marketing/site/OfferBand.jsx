import React from 'react';
import { Link } from 'react-router-dom';
import { SPREADSHEET_MAIL } from '../offerMail';

/* The closing offer, the same one the homepage ends on. */
const OfferBand = () => (
  <section className="offer">
    <i className="offer-mark" aria-hidden="true" />
    <h2>Send us your spreadsheet.</h2>
    <p>We’ll upload your inventory within 24 hours, so you can see your own boat in Cargo.</p>
    <div className="offer-go">
      <a className="btn" href={SPREADSHEET_MAIL}>Email your spreadsheet</a>
      <Link className="btn btn-line" to="/contact">Book a demo</Link>
    </div>
  </section>
);

export default OfferBand;
