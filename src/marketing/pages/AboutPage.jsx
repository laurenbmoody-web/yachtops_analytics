import React from 'react';
import MarketingLayout from '../MarketingLayout';
import PageHero from '../site/PageHero';
import OfferBand from '../site/OfferBand';

const QUOTE = '“We didn’t want to build another tool that crew have to work around. We wanted to build the thing they’d actually reach for.”';

const VALUES = [
  { title: 'It has to match real life on board.', body: "Every feature starts with one question: does this match how vessels actually operate? If it doesn't reflect reality on deck, it doesn't ship." },
  { title: 'Crew are busy.', body: 'The system should stay out of the way and surface what matters. Dense dashboards and feature bloat are the enemy.' },
  { title: 'A few things, done properly.', body: "We'd rather do ten things exceptionally well than fifty things poorly." },
  { title: 'What happens on the boat stays with the boat.', body: "Every vessel's data is kept completely separate. When crew leave, their access is cut immediately, but every job they completed and every inventory change they made stays with the vessel." },
];

const AboutPage = () => (
  <MarketingLayout>
    <PageHero tone="light" lines={['Built by crew,', 'for crew.']} mark="under" photos={['engineer', 'towelpile', 'pasta', 'bed']} note="it started with a spreadsheet.">
      Cargo was built out of frustration with how yachts are run. The job is complicated, and almost no software takes it seriously.
    </PageHero>

    <section className="sec">
      <div className="split">
        <h2>The spreadsheets are relentless.</h2>
        <div className="txt">
          <p className="big">There&apos;s one for inventory, one for crew scheduling, one for guest preferences, another for defects.</p>
          <p>They live on different laptops, go out of sync constantly, and disappear with rotating crew. What everyone needs to know ends up in one person&apos;s head.</p>
          <p>Most yacht tools are either consumer apps made to do a professional job, or fleet-management software scaled down until it makes no sense. Neither works for a 50m boat with a crew of 12 running back-to-back charters.</p>
        </div>
      </div>
    </section>

    <section className="quote">
      <blockquote>{QUOTE.split(' ').map((w, i) => <React.Fragment key={i}><i>{w}</i> </React.Fragment>)}</blockquote>
      <p>Lauren Moody, founder and chief stew</p>
    </section>

    <section className="sec sec-white">
      <div className="split">
        <h2>Who&apos;s behind it</h2>
        <div className="txt">
          <p className="big">Lauren spent years as a chief stew on superyachts, doing most of the job on spreadsheets and WhatsApp threads.</p>
          <p>Managing inventory across departments, provisioning in foreign ports, onboarding new crew mid-season. Cargo exists because she got tired of watching good crews waste time on bad systems.</p>
          <p>She&apos;s building it alongside working crew, shaping it around how departments actually operate day to day. If something doesn&apos;t save you time or make your job clearer, it doesn&apos;t ship.</p>
        </div>
      </div>
    </section>

    <section className="sec">
      <div className="plain">
        {VALUES.map(({ title, body }) => <div key={title}><h3>{title}</h3><p>{body}</p></div>)}
      </div>
    </section>

    <OfferBand />
  </MarketingLayout>
);

export default AboutPage;
