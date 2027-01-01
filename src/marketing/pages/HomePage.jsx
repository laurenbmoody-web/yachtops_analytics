import React, { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { SPREADSHEET_MAIL, SIGN_IN_MAIL } from '../offerMail';
import { startHome } from '../home/homeMotion';
import '../home/home.css';

/* The public homepage. The markup is static; home/homeMotion.js drives the
 * scroll animation and fills #drift, #lines and the photo rows. */
const HomePage = () => {
  const root = useRef(null);
  const navigate = useNavigate();

  useEffect(() => startHome(root.current), []);

  // Section links scroll, page links go through the router.
  const onClick = (e) => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const href = a.getAttribute('href');
    if (href.startsWith('#')) {
      e.preventDefault();
      root.current.querySelector(href)?.scrollIntoView({ behavior: 'auto' });
    } else if (href.startsWith('/')) {
      e.preventDefault();
      navigate(href);
    }
  };

  return (
    <div className="hm" ref={root} onClick={onClick}>
<header className="bar" id="bar"><span className="logo" role="img" aria-label="Cargo"><span className="in"><i className="mk" id="mk"></i></span><i className="wd"></i></span><nav className="nav" id="nav" aria-label="Main"><a href="/features">What’s in it</a><a href="#cost">Pricing</a><a href="#made">About</a><a href="/faq">FAQ</a><a className="in-m" href="/contact">Book a demo</a><a className="in-m" href="#send">Send us your spreadsheet</a></nav><span className="act"><a className="log" href="/login">Log in</a><a className="btn" href="#send">Send us your spreadsheet</a><button className="mb" id="mb" aria-expanded="false" aria-controls="nav">Menu</button></span></header>

<main>
<section className="story" id="story"><div className="stage" id="stage">
<div className="shot" id="shot"><div className="pic"><img src="/images/home/hero.webp" alt="Three stewardesses on the aft deck of a yacht, two holding trays of champagne." /><img className="sm" src="/images/home/smash.webp" alt="One stewardess has dropped her tray. Broken glass is all over the teak and she looks horrified." /><svg className="scr" data-s="bang" viewBox="0 0 600 460" id="bang" aria-hidden="true"></svg></div></div>
<div className="say" id="say"><h1><span>There’s eighteen spares.</span><span>No one knows where.</span></h1><p>Cargo is one app for the whole boat: what’s on board, where it lives, who’s here and what needs doing.</p></div>
<div id="drift" aria-hidden="true"></div><div id="lines"></div>
</div></section>

<section className="who chief" data-w="chief"><div className="st"><h2 aria-label="Chief stew"><span>Chief</span><span>stew</span></h2>
<div className="fig"><div className="sw"><img src="/images/home/front.webp" alt="A tired stewardess holding a full tray of champagne" /><svg className="scr" data-s="crown" viewBox="0 0 300 170" style={{ width: '36%', left: '35%', top: '-9.5%' }} aria-hidden="true"></svg></div></div>
<p className="note hand">heard the smash.<br />didn’t look up.<svg className="scr" data-s="arrow" viewBox="0 0 340 210" style={{ left: '86%', top: '62%' }} aria-hidden="true"></svg></p>
<div className="app"><header><h3>My jobs<small>INTERIOR</small></h3><span className="n">4 today</span></header><ul>
<li><i className="bx"></i><span>Welcome drinks prep</span></li><li><i className="bx"></i><span>Find where guests left their empty glasses during the tour</span></li><li><i className="bx"></i><span>Unpack and serve lunch - simultaneously</span></li><li><i className="bx"></i><span>Refluff the cushions - deck tried</span></li></ul></div></div></section>

<section className="who second" data-w="second"><div className="st"><h2 aria-label="Second stew"><span>Second</span><span>stew</span></h2>
<div className="fig"><div className="sw"><img className="a" src="/images/home/calm.webp" alt="A stewardess smiling over a tray of champagne" /><img className="b" src="/images/home/horror.webp" alt="The same stewardess, horrified, having dropped it" /></div></div>
<p className="note hand">it slipped.</p>
<div className="app"><div className="q"></div><ul><li><div>Champagne flutes<small>Pantry, locker 3</small></div><b className="lost">24</b></li><li><div>Champagne flutes, spare<small>Guest cabin 2, bed base locker</small></div><b>18</b></li></ul></div>
<div className="found"><img src="/images/home/bed.webp" alt="A stewardess kneeling at a guest bed with the mattress lifted, reaching into a box of glasses stored in the base" /><svg className="scr" data-s="ring" preserveAspectRatio="none" viewBox="0 0 330 240" aria-hidden="true"></svg></div></div></section>

<section className="who deck" data-w="deck"><div className="st"><h2 aria-label="Deckhand"><span>Deck</span><span>hand</span></h2>
<div className="fig"><div className="sw"><img src="/images/home/deck.webp" alt="A deckhand with his arms full of fenders and rope, looking guilty" /><svg className="scr" data-s="what" viewBox="0 -10 260 220" style={{ width: '38%', left: '62%', top: '-9%' }} aria-hidden="true"></svg></div></div>
<p className="note hand">inflated the slide.<br />now they want lunch.<svg className="scr" data-s="arrow" viewBox="0 0 340 210" style={{ left: '78%', top: '70%' }} aria-hidden="true"></svg></p>
<div className="app"><header><h3>Open jobs<small>DECK</small></h3><span className="n">4 today</span></header><ul>
<li><i className="bx"></i><span>Inflate the slide</span></li><li><i className="bx"></i><span>Deflate the slide. It was used once.</span></li><li><i className="bx"></i><span>Fluff the cushions. The stews will redo them.</span></li><li><i className="bx"></i><span>Question life choices</span></li></ul></div></div></section>

<section className="who chef" data-w="chef"><div className="st"><h2 aria-label="Chef"><span>Chef</span></h2>
<div className="fig"><div className="sw"><img src="/images/home/chef.webp" alt="An unimpressed chef hugging an enormous cooking pot" /><svg className="scr" data-s="steam" viewBox="0 0 190 130" style={{ width: '22%', left: '49%', top: '-15%' }} aria-hidden="true"></svg></div></div>
<p className="note hand">how many<br />for dinner?</p>
<div className="app crew"><header><h3>On board</h3><span className="n"></span></header><ul>
<li className="on"><div>Ella<small>Interior</small></div><i className="tg">Aboard</i></li><li className="on"><div>Tom<small>Engineering</small></div><i className="tg">Aboard</i></li><li className="on"><div>Josh<small>Deck</small></div><i className="tg">Aboard</i></li></ul></div></div></section>

<section className="guest" id="guest"><div className="st"><img className="bgp" src="/images/home/egg.webp" alt="A chef whisking bright yellow eggs in a steel bowl" />
<div className="app"><header><h3>Guest preferences</h3></header><ul><li><div>Breakfast<small>Scrambled eggs. Soft, not runny.</small></div></li><li><div>Tea<small>Earl Grey, milk on the side. Always on the side.</small></div></li><li><div>Do not mention<small>Last year’s eggs</small></div></li></ul></div>
<div className="lines big"><span className="egg1">Eggs, scrambled.</span><span className="egg2 hand">soft. not runny.</span></div></div></section>

<section className="all" id="all"><div className="row" data-d="-1" aria-hidden="true"></div><h2>On everyone’s phone.<br />Not one person’s laptop.</h2><p>Inventory, jobs, the sign-in board and guest preferences.</p><div className="row" data-d="1" aria-hidden="true"></div></section>
<section className="made" id="made"><div className="st"><ul className="gone big"><li>The spreadsheet.<svg className="scr" data-s="under" preserveAspectRatio="none" viewBox="0 0 900 75" aria-hidden="true"></svg></li><li>The other spreadsheet.<svg className="scr" data-s="under" preserveAspectRatio="none" viewBox="0 0 900 75" aria-hidden="true"></svg></li><li>The WhatsApp thread.<svg className="scr" data-s="under" preserveAspectRatio="none" viewBox="0 0 900 75" aria-hidden="true"></svg></li></ul>
<div className="by"><h2 className="big"><span>Built by crew,</span><span className="pop">for crew.</span></h2><div className="tx"><p>Cargo was started by a chief stew who got tired of watching good crews waste time on bad systems.</p><p className="hand">she’s still on board.</p></div></div></div></section>
<section className="cost" id="cost"><div className="st"><div className="in"><p className="q1 hand">what does it cost?</p><h2>Nothing,<svg className="scr" data-s="loop" preserveAspectRatio="none" viewBox="0 0 620 420" aria-hidden="true"></svg></h2><div className="big til">until you can’t face going back to the spreadsheet.</div><p className="pr">Then <b>from £179 a month</b>, depending on the size of your boat. Every feature included. Unlimited crew.</p></div></div></section>
<section className="send" id="send"><i id="big" aria-hidden="true"></i><h2>Send us your<br />spreadsheet.</h2><svg className="scr un" data-s="under" id="un" viewBox="0 0 900 75" aria-hidden="true"></svg><p>We’ll upload your inventory within 24 hours, so you can see your own boat in Cargo.</p><a className="btn" href={SPREADSHEET_MAIL}>Email your spreadsheet</a>
<div className="also"><div><h3>No spreadsheet?</h3><p>Start with the sign-in board. Add your crew and retire the magnets.</p><a href={SIGN_IN_MAIL}>Start with the sign-in board</a></div><div><h3>Want to see it first?</h3><p>Thirty minutes, with your boat in mind.</p><a href="/contact">Book a demo</a></div><div><h3>When crew leave?</h3><p>Their access stops. Everything they logged stays with the boat.</p></div></div>
<footer><div className="ft"><b>Yachts, but organised.</b><nav aria-label="Footer"><a href="/features">What’s in it</a><a href="/pricing">Pricing</a><a href="/about">About</a><a href="/faq">FAQ</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="https://www.instagram.com/cargo_technologyltd" target="_blank" rel="noopener" className="soc" aria-label="Instagram"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><rect x="1.6" y="1.6" width="20.8" height="20.8" rx="6"/><circle cx="12" cy="12" r="4.9"/><circle cx="18" cy="6" r="1.4" fill="currentColor" stroke="none"/></svg></a><a href="https://www.facebook.com/share/18UE33fLNg/?mibextid=LQQJ4d" target="_blank" rel="noopener" className="soc" aria-label="Facebook"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M24 12.07C24 5.41 18.63 0 12 0S0 5.41 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z"/></svg></a></nav></div>
<p className="legal">© 2026 Cargo Technology Ltd. Registered in England and Wales, company no. 17525300. Registered office: 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ.</p></footer></section>
</main>
    </div>
  );
};

export default HomePage;
