import React, { useEffect } from 'react';
import MarketingLayout from '../MarketingLayout';
import PageHero from '../site/PageHero';
import { EMAIL, SPREADSHEET_MAIL, SIGN_IN_MAIL } from '../offerMail';

/* ─── /start ─────────────────────────────────────────────────────────────────
 * The page the Instagram bio link opens. One offer: send us your inventory
 * spreadsheet and we upload it within 24 hours so you can try Cargo with your
 * own stock. Phone-first: nearly everyone arrives from a social post.
 *
 * Both buttons open a pre-filled email to info@cargotechnology.co.uk. A
 * mailto link cannot attach a file, so the body reminds them to attach it.
 * ----------------------------------------------------------------------- */

const QUESTIONS = [
  { q: 'Where is it?', name: 'Inventory.', rest: "What's on board and where it lives." },
  { q: "Who's on board?", name: 'The sign-in board,', rest: 'plus crew management.' },
  { q: "Who's doing the dayheads?", name: 'Jobs.', rest: 'Because if it belongs to everybody, nobody picks it up.' },
  { q: 'What does she drink again?', name: 'Guest preferences,', rest: 'for the whole team to see, not just the chief stew.' },
];

const StartPage = () => {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Send us your inventory spreadsheet | Cargo';
    return () => { document.title = prevTitle; };
  }, []);

  return (
    <MarketingLayout>
      <PageHero lines={['Send us your', 'spreadsheet.']} mark="under" note="yes, that one."
        shot={<img className="ph-shot" src="/assets/images/start-inventory-carafe.png" alt="A carafe in Cargo's inventory: six in stock, three in the skylounge and three starboard forward" />}
        action={<><a className="btn" href={SPREADSHEET_MAIL}>Email your spreadsheet</a><span className="ph-mail">{EMAIL}</span></>}>
        We’ll upload your inventory to Cargo within 24 hours, for you to try the app with your own boat in it.
      </PageHero>

      <section className="sec">
        <div className="split">
          <h2>“We definitely have one.”</h2>
          <div className="txt">
            <p className="big">Six, in fact. Three in the skylounge. Three starboard forward.</p>
            <p>At the fingertips of the whole team, without borrowing someone else’s laptop to find out.</p>
          </div>
        </div>
      </section>

      <section className="sec sec-white">
        <div className="split">
          <h2>How it works</h2>
          <p className="txt big">Email us the spreadsheet you’ve already got. We put it into Cargo within 24 hours and send you a login. Then go and find the carafes.</p>
        </div>
      </section>

      <section className="sec">
        <div className="plain">
          {QUESTIONS.map((item) => (
            <div key={item.q}><h3>“{item.q}”</h3><p><strong>{item.name}</strong> {item.rest}</p></div>
          ))}
        </div>
      </section>

      <section className="sec sec-white">
        <div className="plain">
          <div><h3>What it costs</h3><p>Nothing, until you can’t face going back to the spreadsheet. Then from £179 a month, depending on the size of your boat.</p></div>
          <div><h3>No spreadsheet?</h3><p>Start with the sign-in board. Add your crew and retire the magnets.</p><a className="pr-link" href={SIGN_IN_MAIL}>Start with the sign-in board</a></div>
        </div>
      </section>
    </MarketingLayout>
  );
};

export default StartPage;
