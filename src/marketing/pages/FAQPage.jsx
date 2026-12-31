import React from 'react';
import { Link } from 'react-router-dom';
import MarketingLayout from '../MarketingLayout';
import PageHero from '../site/PageHero';
import Questions from '../site/Questions';

const FAQ_GROUPS = [
  {
    heading: 'Getting started',
    items: [
      { q: "How long before my crew can actually use it?", a: "Most vessels are up and running within a day. You set up your vessel profile, invite your crew, and start adding inventory. We offer a guided onboarding session to get your locations, departments, and categories set up properly from the start." },
      { q: "Can I bring across our existing inventory or do we start from scratch?", a: "Yes, you can import your existing inventory. Upload a spreadsheet or PDF of your current inventory and Cargo will map items to the right departments and locations. You review everything before it goes live — nothing gets committed without your sign-off." },
      { q: "Will my crew actually use it?", a: "That's the question, isn't it? Cargo is designed to be easier than the spreadsheet or WhatsApp thread it replaces. Crew see only what's relevant to their department and role — no clutter, less printing. If it's harder than what they're already doing, we've failed." },
      { q: "Do we need to install anything?", a: "No. Cargo runs in the browser on any device — phones, tablets, laptops. No app store download (just yet), no IT department, no special hardware." },
    ],
  },
  {
    heading: 'Using Cargo',
    items: [
      { q: "What happens when crew leave?", a: "When they're removed from the crew list they lose vessel-based access immediately (they will get to keep personal access and view things such as HOR and sea time). Everything they logged for the vessel — jobs completed, inventory changes, delivery receipts — stays as history and with the vessel so long as you hold an active membership. When new crew join, they walk into a full operational picture instead of starting from zero." },
      { q: "Can different departments see each other's stuff?", a: "By default, crew see their own department's work. Department heads (Chiefs) have broader access within their area, and Command-level users (Captain, Purser) can see everything. You control who sees what through role assignments." },
      { q: "Does it work on a slow marina Wi-Fi?", a: "Cargo is a lightweight web app, not a heavy desktop application. It works well on typical marina and 4G connections. We're conscious that connectivity at sea varies, and we design with that in mind." },
      { q: "Can I use Cargo for charter guest preferences?", a: "Yes — this is one of Cargo's strongest areas. Each guest has a detailed preference profile covering allergies, food and drink, service style, personality, and more. Preferences carry across trips, so returning guests don't have to re-explain themselves and your crew has the full picture before anyone boards." },
    ],
  },
  {
    heading: 'Provisioning & deliveries',
    items: [
      { q: "How does the provisioning system work?", a: "Create a board for each trip or event, add items by department, and track what's been ordered, received, and what's still outstanding. When deliveries arrive, you can scan the delivery note or receipt and Cargo matches items to your board automatically. Everything flows into a delivery history with cost tracking." },
      { q: "Can I photograph a receipt and have Cargo read it?", a: "Yes. Take a photo of a receipt or delivery note — even in a foreign language — and Cargo extracts the items, quantities, and prices using AI document scanning. It matches them to your provisioning board and logs them to delivery history." },
      { q: "What about returns and wrong deliveries?", a: "Cargo has a return slip workflow. Flag items, generate a return slip, and send it to the supplier by email directly from the system. The supplier gets a confirmation page." },
    ],
  },
  {
    heading: 'Account & data',
    items: [
      { q: "Is our guest and crew data secure?", a: "Each vessel's data is completely isolated — there's no cross-vessel access. Crew who leave lose access instantly. Access is controlled at the database level, not just the interface, so there's no way to accidentally see another vessel's information." },
      { q: "Can management companies see across multiple vessels?", a: "Fleet-level visibility is on the roadmap. Right now, each vessel operates independently. A crew member who works on multiple vessels can switch between them, but the data is always separate." },
      { q: "What if we want to cancel?", a: "Your data is yours. We'll export everything for you in a standard format. No lock-in, no penalties." },
    ],
  },
  {
    heading: 'Pricing',
    items: [
      { q: "How is pricing structured?", a: "Cargo is priced per vessel based on size — under 40m, 40–80m, and over 80m. Every plan includes every feature and unlimited crew accounts. No modules are gated, no per-seat charges. The only difference between plans is the level of onboarding and support." },
      { q: "Is there a trial?", a: "Yes. We offer a guided trial so you can see how Cargo works with your actual vessel setup before committing." },
      { q: "Do all plans include every feature?", a: "Yes. Every vessel gets full access to every module — inventory, provisioning, guest profiles, trips, crew management, AI document scanning, the lot. Cargo exists to replace multiple systems, and that only works if every vessel has the full picture." },
    ],
  },
];

const FAQPage = () => (
  <MarketingLayout>
    <PageHero split lines={['Good', 'question.']} figure="deck" scribble="what" note="someone has to.">
      The questions crew actually ask us. If yours isn&apos;t here, <Link to="/contact" style={{ textDecoration: 'underline', textUnderlineOffset: 4 }}>send it over</Link> and a real person will answer.
    </PageHero>
    {FAQ_GROUPS.map(({ heading, items }) => (
      <section className="sec" key={heading}>
        <div className="faq-group">
          <h2>{heading}</h2>
          <Questions items={items} />
        </div>
      </section>
    ))}
    <section className="offer">
      <i className="offer-mark" aria-hidden="true" />
      <h2>Still wondering?</h2>
      <p>Ask us directly. A real person will answer.</p>
      <div className="offer-go"><Link className="btn" to="/contact">Get in touch</Link></div>
    </section>
  </MarketingLayout>
);

export default FAQPage;
