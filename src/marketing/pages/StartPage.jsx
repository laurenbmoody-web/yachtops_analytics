import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';

/* ─── /start ─────────────────────────────────────────────────────────────────
 * The page the Instagram bio link opens. One offer: send us your inventory
 * spreadsheet and we upload it within 24 hours so you can try Cargo with your
 * own stock. Deliberately standalone (no marketing nav) and phone-first —
 * nearly everyone arrives from a social post on a phone.
 *
 * Both buttons open a pre-filled email to info@cargotechnology.co.uk. A
 * mailto link cannot attach a file, so the body reminds them to attach it.
 * ----------------------------------------------------------------------- */

const EMAIL = 'info@cargotechnology.co.uk';

const mailto = (subject, body) =>
  `mailto:${EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

const SPREADSHEET_MAIL = mailto(
  'Our inventory spreadsheet',
  [
    'Hi Cargo,',
    '',
    'Our inventory spreadsheet is attached. Please upload it so we can try the app.',
    '',
    'Boat name:',
    'Boat size (m):',
    'My name and role:',
    'Email for the login (if different from this one):',
    '',
    '(Remember to attach the spreadsheet before you send.)',
    '',
    'Thanks',
  ].join('\n'),
);

const SIGN_IN_MAIL = mailto(
  'Start with the sign-in board',
  [
    'Hi Cargo,',
    '',
    "We don't have an inventory spreadsheet to send, so we'd like to start with the sign-in board.",
    '',
    'Boat name:',
    'Boat size (m):',
    'Number of crew:',
    'My name and role:',
    'Email for the login (if different from this one):',
    '',
    'Thanks',
  ].join('\n'),
);

const INK = '#0F2D52';
const BLUE = '#2F6FC4';
const MUTED = '#4A6283';
const RULE = '#C9D6E6';

const FEATURES = [
  { name: 'Inventory', line: "What's on board and where it lives." },
  { name: 'Sign-in board', line: "Who's on board right now, plus crew management." },
  {
    name: 'Jobs',
    line: 'What needs doing and whose it is - because if it belongs to everybody then nobody picks it up.',
  },
  {
    name: 'Guest preferences',
    line: 'Preferences at your fingertips, for all the team to see, not just the chief stew.',
  },
];

const STEPS = [
  'Email us the inventory spreadsheet you already have.',
  'We upload it to Cargo within 24 hours.',
  'You get a login and try the app with your own stock.',
];

const h2 = { margin: 0, fontWeight: 800, fontSize: 26, letterSpacing: '-0.5px' };

const StartPage = () => {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Send us your inventory spreadsheet | Cargo';
    // The site self-hosts Archivo 700/900 only; this page uses 500/600/800
    // and the 800 italic, so load those weights for this route.
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=Archivo:ital,wght@0,500;0,600;0,800;1,800&display=swap';
    document.head.appendChild(link);
    return () => {
      document.title = prevTitle;
      document.head.removeChild(link);
    };
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: '#F4F8FC', color: INK, fontFamily: "'Archivo', Arial, sans-serif" }}>
      <div style={{ maxWidth: 480, margin: '0 auto', display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
        <header
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '18px 22px',
            borderBottom: `1px solid ${RULE}`,
          }}
        >
          <Link to="/" aria-label="Cargo home">
            <img src="/cargo-logo-centred.png" alt="Cargo" style={{ width: 104, height: 'auto', display: 'block' }} />
          </Link>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Yachts, but organised.</span>
        </header>

        <main>
          <section style={{ padding: '36px 22px 0' }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: BLUE }}>Try Cargo with your own inventory</div>
            <h1 style={{ margin: '12px 0 0', fontWeight: 800, fontSize: 42, lineHeight: 1.02, letterSpacing: '-1.2px' }}>
              Send us your inventory spreadsheet.
            </h1>
            <p style={{ margin: '16px 0 0', fontWeight: 800, fontStyle: 'italic', fontSize: 23, lineHeight: 1.15, color: BLUE }}>
              We&rsquo;ll upload it to Cargo within 24 hours for you to demo the app.
            </p>
            <a
              href={SPREADSHEET_MAIL}
              style={{
                display: 'block',
                marginTop: 26,
                padding: '17px 20px',
                borderRadius: 14,
                background: INK,
                color: '#FFFFFF',
                fontSize: 18,
                fontWeight: 600,
                textAlign: 'center',
                textDecoration: 'none',
              }}
            >
              Email your spreadsheet
            </a>
            <div style={{ marginTop: 10, fontSize: 14, fontWeight: 500, color: MUTED, textAlign: 'center' }}>{EMAIL}</div>
          </section>

          <section style={{ padding: '40px 22px 0' }}>
            <p style={{ margin: '0 0 14px', fontSize: 24, fontWeight: 800, fontStyle: 'italic', lineHeight: 1.15, letterSpacing: '-0.4px' }}>
              &ldquo;We definitely have one.&rdquo;
            </p>
            <img
              src="/assets/images/start-inventory-carafe.png"
              alt="A carafe in Cargo's inventory: six in stock, three in the skylounge and three starboard forward"
              style={{ display: 'block', width: '100%', height: 'auto', boxSizing: 'border-box', border: `1px solid ${RULE}`, borderRadius: 14 }}
            />
            <p style={{ margin: '14px 0 0', fontSize: 18, fontWeight: 800, lineHeight: 1.2 }}>
              Six, in fact. Three in the skylounge. Three starboard forward.
            </p>
            <p style={{ margin: '6px 0 0', fontSize: 15, fontWeight: 500, lineHeight: 1.4, color: MUTED }}>
              At the fingertips of the whole team, without borrowing someone else&rsquo;s laptop to find out.
            </p>
          </section>

          <section style={{ padding: '44px 22px 0' }}>
            <h2 style={h2}>How it works</h2>
            <ol style={{ listStyle: 'none', margin: '18px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
              {STEPS.map((step, i) => (
                <li key={step} style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                  <div
                    aria-hidden="true"
                    style={{
                      flex: 'none',
                      width: 34,
                      height: 34,
                      borderRadius: '50%',
                      background: '#4A90E2',
                      color: '#FFFFFF',
                      fontWeight: 800,
                      fontSize: 16,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {i + 1}
                  </div>
                  <p style={{ margin: '5px 0 0', fontSize: 17, fontWeight: 500, lineHeight: 1.35 }}>{step}</p>
                </li>
              ))}
            </ol>
          </section>

          <section style={{ padding: '44px 22px 0' }}>
            <h2 style={h2}>What&rsquo;s in it</h2>
            <div style={{ marginTop: 14, borderTop: `1px solid ${RULE}` }}>
              {FEATURES.map((f) => (
                <div key={f.name} style={{ padding: '14px 0', borderBottom: `1px solid ${RULE}` }}>
                  <div style={{ fontSize: 18, fontWeight: 800 }}>{f.name}</div>
                  <div style={{ marginTop: 3, fontSize: 15, fontWeight: 500, color: MUTED }}>{f.line}</div>
                </div>
              ))}
            </div>
          </section>

          <section style={{ margin: '40px 22px 0', padding: 18, border: `1px solid ${RULE}`, borderRadius: 14, background: '#FFFFFF' }}>
            <div style={{ fontSize: 18, fontWeight: 800 }}>What it costs</div>
            <p style={{ margin: '6px 0 0', fontSize: 15, fontWeight: 500, lineHeight: 1.4, color: MUTED }}>
              Nothing, until you can&rsquo;t face going back to the spreadsheet. Then from £179 a month, depending on
              the size of your boat.
            </p>
          </section>

          <section style={{ padding: '40px 22px 0' }}>
            <h2 style={h2}>No spreadsheet?</h2>
            <p style={{ margin: '8px 0 0', fontSize: 17, fontWeight: 500, lineHeight: 1.35 }}>
              Start with the sign-in board. Add your crew and retire the magnets.
            </p>
            <a
              href={SIGN_IN_MAIL}
              style={{
                display: 'block',
                marginTop: 18,
                padding: '15px 20px',
                borderRadius: 14,
                border: `2px solid ${INK}`,
                color: INK,
                fontSize: 17,
                fontWeight: 600,
                textAlign: 'center',
                textDecoration: 'none',
              }}
            >
              Start with the sign-in board
            </a>
          </section>
        </main>

        <footer style={{ marginTop: 'auto', padding: '44px 22px 30px' }}>
          <div
            style={{
              paddingTop: 18,
              borderTop: `1px solid ${RULE}`,
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 13,
              fontWeight: 500,
              color: MUTED,
            }}
          >
            <span>Built by crew, for crew</span>
            <Link to="/" style={{ color: MUTED, textDecoration: 'none' }}>
              cargotechnology.co.uk
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
};

export default StartPage;
