import React from 'react';
import MarketingLayout from '../MarketingLayout';
import OfferBand from '../site/OfferBand';
import Letters from '../site/Letters';

/* One spread per part of the app. Replaces the old Product, Features and
 * Who it's for pages, whose addresses all lead here. Only list what is in
 * the app today. */
const SPREADS = [
  { id: 'inventory', photo: 'corkscrew', alt: 'An open corkscrew with a wine-stained cork still on it', line: ['We had nine', 'on Monday.'], name: 'Inventory', body: 'What’s on board, how many, and which locker it’s in. Anyone can look it up on their own phone, instead of borrowing a laptop to open someone’s spreadsheet.', also: 'It keeps an eye on expiry dates too, from the medical cabinet to the galley.' },
  { id: 'jobs', photo: 'brush', alt: 'A worn toothbrush and a used cotton bud on wet, soapy teak', line: ['Yes, with a', 'toothbrush.'], name: 'Jobs', body: 'A board for each department, with checklists, due dates and a name next to every job. You can see what’s done, what’s overdue and who’s got it.', also: 'Save the ones you do every week as a template.' },
  { id: 'sign-in', photo: 'shoe', alt: 'One worn boat shoe on its own, lace undone', line: ['Someone’s', 'still ashore.'], name: 'Sign-in board', body: 'Who’s on, who’s off, and who’s visiting. Crew sign themselves in and out from their phones, so nobody has to ring round before you drop the lines.', also: 'You can retire the magnets.' },
  { id: 'guests', photo: 'lobster', alt: 'A lobster claw on a white plate with steel lobster crackers and half a lemon', line: ['Nobody said', 'shellfish.'], name: 'Guest preferences', body: 'Allergies, breakfast, pillows, the way they take their tea. It’s linked to the trip, so the galley and the interior are reading the same thing before anyone sits down.', also: 'When they come back next season, it’s still there.' },
  { id: 'laundry', photo: 'sock', alt: 'A bright red sock on a pile of polo shirts it has turned pink', line: ['These', 'were white.'], name: 'Laundry', body: 'Whose it is, what it needs and which cabin it goes back to. Photograph it when it comes in and there’s no argument about the button.', also: 'We can’t help with the sock.' },
  { id: 'defects', photo: 'tap', alt: 'A dripping chrome tap bandaged in blue tape', line: ['It’s been like', 'that since', 'Palma.'], name: 'Defects', body: 'Log it with a photo, say where it is and give it to someone. Engineers get one list they can work through, and everyone else can see it’s been picked up.', also: 'Then close it, and take the tape off.' },
  { id: 'rest', photo: 'egg', alt: 'Half-eaten egg on toast beside an empty espresso cup', line: ['Breakfast,', 'probably.'], name: 'Hours of rest', body: 'Log your hours on your phone as you go. Cargo flags a breach when it happens, and everyone signs off at the end of the month.', also: 'No more guessing on the 31st.' },
];

const ALSO = [
  ['Crew rota', 'Who’s on duty, and what they’re on.'],
  ['Trips', 'Guests, cabins and the itinerary in one place.'],
  ['Uniform', 'Who’s been issued what, and in which size.'],
  ['Fridge temperatures', 'Logged, so they’re there when someone asks.'],
  ['Vessel map', 'Your own deck plans, with things pinned to them.'],
  ['Documents', 'The boat’s paperwork, kept with the boat.'],
];

const PEOPLE = [
  ['Captain', 'The whole boat. Who’s on board, what’s broken and what’s been done about it.'],
  ['Interior', 'Stock, laundry, guests and the cabins, without a notebook each.'],
  ['Engineers', 'Every defect, where it is and who reported it. Their own spares, in their own lockers.'],
  ['Deck', 'The day’s jobs, their own stores, and who’s ashore.'],
  ['Galley', 'What guests can’t eat, before they arrive.'],
  ['Purser', 'Crew, guests, hours of rest and the paperwork.'],
];

const WhatsInItPage = () => (
  <MarketingLayout>
    <section className="wi-open ph-light">
      <h1><span className="ph-line"><Letters text="What’s" /> </span><span className="ph-line"><Letters text="in it." from={6} /></span></h1>
      <div>
        <p>Cargo is the boat’s stock, jobs, guests, crew and problems, in one app that everyone on board can open.</p>
        <p className="ph-note">start with the corkscrews.</p>
      </div>
    </section>

    <div className="wi-stack">
      {SPREADS.map(({ id, photo, alt, line, name, body, also }) => (
        <section className={`wi wi-${photo}`} id={id} key={id} aria-labelledby={`${id}-name`}>
          <div className="wi-pic"><img src={`/images/app/${photo}.webp`} alt={alt} loading={photo === 'corkscrew' ? undefined : 'lazy'} /></div>
          <div className="wi-words">
            <p className="wi-line">{line.map((l) => <span key={l}>{l} </span>)}</p>
            <div className="wi-body">
              <h2 id={`${id}-name`}>{name}</h2>
              <p>{body}</p>
              <p className="wi-also">{also}</p>
            </div>
          </div>
        </section>
      ))}
    </div>

    <section className="sec wi-after">
      <div className="split">
        <h2>Also in there</h2>
        <dl className="wi-list">{ALSO.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
      </div>
    </section>

    <section className="sec sec-white">
      <div className="split">
        <div>
          <h2>Everyone sees their own bit</h2>
          <p style={{ marginTop: 20, maxWidth: '26em' }}>You decide who can see what. The captain gets everything, and a second stew doesn’t have to scroll past the engine room.</p>
        </div>
        <dl className="wi-list">{PEOPLE.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
      </div>
    </section>

    <section className="sec">
      <div className="split">
        <h2>Private, charter or halfway to Svalbard</h2>
        <div className="txt">
          <p className="big">It works for a lean private crew and for back-to-back charters.</p>
          <p>And when the internet goes, you can still read what you need and carry on logging. Cargo catches up once you’re back in range.</p>
        </div>
      </div>
    </section>

    <OfferBand />
  </MarketingLayout>
);

export default WhatsInItPage;
