import { SCRIB } from './scribbles';

/* Scroll animation for the homepage. Call with the .hm element; returns the
 * clean-up. No library: every frame is worked out from the scroll position. */
export function startHome(root) {
let dead=false;const off=[],on=(t,f,o)=>{addEventListener(t,f,o);off.push(()=>removeEventListener(t,f,o))};
const $=(s,r=root)=>r.querySelector(s),$$=(s,r=root)=>[...r.querySelectorAll(s)],cl=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),mix=(a,b,t)=>a+(b-a)*t;
const seg=(t,a,b)=>cl((t-a)/(b-a)),out=t=>1-(1-t)**3,back=t=>t<=0?0:1+2.4*(t-1)**3+1.4*(t-1)**2;
const still=matchMedia('(prefers-reduced-motion:reduce)').matches,small=()=>innerWidth<=760;
let H=innerHeight;const setH=()=>{const w=innerWidth;if(setH.w!==w||innerHeight>H+140||innerHeight<H-140){setH.w=w;H=innerHeight;root.style.setProperty('--vh',H/100+'px')}};setH();

// Scribbles: strokes draw one after another, each made of a few uneven strands.
const fill=(e,n)=>{e.innerHTML=SCRIB[n].map(s=>`<g>${s.map(([w,d])=>`<path pathLength="1" stroke-width="${w}" d="${d}"/>`).join('')}</g>`).join('')+(n==='eyes'?'<g class="pu" fill="#262A53"><circle cx="165" cy="205" r="42"/><circle cx="425" cy="205" r="42"/></g>':'')};
$$('[data-s]').forEach(e=>fill(e,e.dataset.s));
const draw=(e,p)=>{const g=$$('g:not(.pu)',e);g.forEach((s,i)=>{const q=cl(p*g.length-i);if(s._q===q)return;s._q=q;for(const x of s.children){x.style.strokeDashoffset=1-q;x.style.opacity=q?1:0}})};

// Collage: name, left and width in vw, when it enters (in screens), tilt.
const P=[['engineer',63,36,-.05,3],['towelpile',40,19,.2,-3],['scarf',74,15,.62,5],['galley',-4,32,.85,4],['pasta',74,23,1.2,-4],['fizz',24,20,1.5,2],['shoes',56,15,1.75,5],['shards',4,20,1.95,-4],['engineer',66,34,2.2,-3],['towels',30,22,2.5,4],['pasta',2,21,2.75,-2],['galley',69,33,3.05,3],['scarf',42,14,3.25,-5],['towelpile',-2,25,3.55,3],['watch',76,20,3.8,-3],['sea',26,30,4.05,2],['shoes',2,18,4.35,-4],['fizz',68,27,4.5,3]];
$('#drift').innerHTML=P.map(p=>`<img class="ph" src="/images/home/${p[0]}.webp" alt="">`).join('');
const ph=$$('.ph');
const L=[[['We definitely'],['have one.'],'loop',.95,1.9,'plain'],[['Try the'],['other locker.','o'],'lockers',1.95,2.9,'tape'],[['Who'],['moved it?'],'eyes',2.95,3.9,'pen'],[['The only person<br>who knows'],['is on leave.'],'sun',3.95,6.4,'plain']];
$('#lines').innerHTML=L.map(([a,b,s,,,k])=>`<div class="line ${k}"><svg class="scr${s==='loop'?' ov':''}" preserveAspectRatio="none" viewBox="${s==='loop'?'0 0 620 420':'0 0 640 345'}" aria-hidden="true"></svg><span class="big ${k==='tape'?'strip '+(a[1]||''):''}">${a[0]}</span><span class="big ${k==='tape'?'strip '+(b[1]||''):''}">${b[0]}</span></div>`).join('');
const ln=$$('.line');ln.forEach((e,i)=>fill(e.firstChild,L[i][2]));
$$('.who h2 span').forEach(s=>{s.innerHTML=[...s.textContent].map(c=>`<i>${c}</i>`).join('')});
const R=['pasta','egg','towelpile','engineer','fizz','galley','bed','towels','shards','scarf'],row=$$('.row');row[0].innerHTML=[...R,...R].map(n=>`<img src="/images/home/${n}.webp" alt="" loading="lazy">`).join('');row[1].innerHTML=[...R.slice(5),...R,...R.slice(0,5)].map(n=>`<img src="/images/home/${n}.webp" alt="" loading="lazy">`).join('');

$('.veil')?.remove();const veil=document.createElement('div');veil.className='veil';$('#stage').append(veil);
const story=$('#story'),stage=$('#stage'),shot=$('#shot'),say=$('#say'),who=$$('.who').map(e=>({e,k:e.dataset.w,st:$('.'+e.dataset.w+' .st'),let:$$('h2 i',e),fig:$('.'+e.dataset.w+' .fig'),note:$('.'+e.dataset.w+' .note'),app:$('.'+e.dataset.w+' .app'),li:$$('.app li',e),scr:$$('.scr',e)})),guest=$('#guest');
const made=$('#made'),cost=$('#cost'),gone=$$('.gone li');
{const b=$('#bar'),m=$('#mb'),set=o=>{b.classList.toggle('menu',o);m.setAttribute('aria-expanded',o);m.textContent=o?'Close':'Menu'};m.onclick=()=>set(!b.classList.contains('menu'));$('#nav').onclick=e=>{if(e.target.closest('a'))set(false)};on('keydown',e=>{if(e.key==='Escape')set(false)})}
const T=(e,s)=>{if(e._t!==s){e._t=s;e.style.transform=s}};
function tick(){
  const sm=small(),W=innerWidth,y=scrollY;let dark=false;
  T($('#mk'),`rotate(${y*.16}deg)`);
  // Opening and collage
  const u=-story.getBoundingClientRect().top/H;
  if(u<6){
    const q=out(seg(u,.12,.95)),up=Math.max(0,u-.95);
    T(shot,`translate(${mix(0,sm?-6:-22,q)}vw,${mix(0,sm?4:-8,q)*H/100-up*H*.72}px) rotate(${mix(0,-4,q)}deg) scale(${mix(1,sm?.6:.43,q)})`);shot.style.borderRadius=q*18+'px';if(sm)shot.style.clipPath=`inset(0 0 ${q*36}% 0 round ${q*18}px)`;shot.style.setProperty('--g',1-q);shot.style.visibility=up>1.6?'hidden':'';
    say.style.opacity=1-seg(u,.05,.3);say.style.visibility=u>.32?'hidden':'';T(say,`translateY(${-u*H*.35}px)`);
    ph.forEach((e,i)=>{const[,x,w,a,r]=P[i],v=(u-a)/1.75,on=v>-.02&&v<1.05;e.style.visibility=on?'':'hidden';if(!on)return;const ww=sm?w*1.75:w;e.style.width=ww+'vw';const xx=sm?mix(-16,104-ww*.8,cl(x/72)):x;T(e,`translate(${xx}vw,${mix(112,-85,v)*H/100}px) rotate(${r*(1.6-v*1.8)}deg)`)});
    
    ln.forEach((e,i)=>{const[,,k,a,b]=L[i],inn=back(seg(u,a-.22,a+.1)),off=seg(u,b-.12,b+.08);e.style.visibility=u>a-.24&&u<b+.09?'visible':'hidden';if(e.style.visibility==='hidden')return;
      const[s,x,z]=e.children;T(x,`translate(${mix(-90,sm?-2:-4,inn)-off*70}vw,0) rotate(${mix(-14,-2.2,inn)}deg)`);T(z,`translate(${mix(90,sm?2:5,inn)+off*70}vw,0) rotate(${mix(14,1.4,inn)}deg)`);s.style.opacity=1-off*1.4;draw(s,seg(u,a+.02,a+.55));
      const pu=$('.pu',s);if(pu){pu.style.opacity=seg(u,a+.3,a+.4);T(pu,`translate(${Math.sin((u-a)*9)*48}px,${Math.cos((u-a)*6)*14}px)`)}});
    const vt=shot.getBoundingClientRect().top;veil.style.opacity=u>.95?1:seg(vt,44,78);dark=u>.95||vt>40;
  }
  // Characters
  who.forEach(o=>{const t=-o.e.getBoundingClientRect().top/H;if(t<-1.05||t>2.6)return;
    if(t>-.06)dark=o.k==='second'||o.k==='chef';
    o.let.forEach((e,i)=>{const p=back(seg(t,-.62+i*.055,-.2+i*.055));T(e,`translateY(${(1-p)*-85}vh) rotate(${(1-p)*(i%2?40:-34)}deg)`)});
    const p=back(seg(t,-.35,.12));T(o.fig,`translate(${(1-p)*(o.k==='second'?40:o.k==='chef'?50:0)}vw,${(1-p)*108}%) rotate(${(1-p)*9}deg)`);
    const n=back(seg(t,.22,.42));T(o.note,`scale(${n})`);o.note.style.opacity=n?1:0;o.scr.forEach(s=>draw(s,o.k==='second'?seg(t,1,1.25):seg(t,.2,.55)));
    const c=back(seg(t,.36,.62)),d=o.k==='second'||o.k==='chef'?-1:1;T(o.app,sm?`translateY(${(1-c)*130}%)`:`translate(${(1-c)*d*130}%,0) rotate(${(1-c)*d*16+d*1.5}deg)`);
    if(o.k==='chief'||o.k==='deck'){let left=4;o.li.forEach((e,i)=>{const on=t>.74+i*.13&&!(o.k==='deck'&&i===3);e.classList.toggle('on',on);if(on)left--});$('.n',o.app).textContent=left?left+(left<4?' to go':' today'):'All done'}
    if(o.k==='second'){const s=t>.2;if(o.st.classList.contains('oops')!==s)o.st.classList.toggle('oops',s);$('.q',o.app).textContent='champagne flutes'.slice(0,Math.round(seg(t,.55,.82)*16));o.li.forEach((e,i)=>{const r=back(seg(t,.82+i*.1,.94+i*.1));T(e,`scale(${still?1:r})`)});$('.lost').textContent=t>.98?20:24;const f=back(seg(t,.95,1.15));T($('.found'),`scale(${f}) rotate(${(1-f)*30}deg)`)}
    if(o.k==='chef'){const off=t>.95,e=o.li[2];e.classList.toggle('on',!off);$('.tg',e).textContent=off?'Ashore':'Aboard';$('.n',o.app).textContent=off?'2 for dinner':'3 for dinner'}});
  // Guest
  {const t=-guest.getBoundingClientRect().top/H;if(t>-1.05&&t<1.7){if(t>-.06)dark=false;T($('.bgp'),`scale(${mix(1.3,1.02,seg(t,-.6,1.4))})`);const c=back(seg(t,.35,.6)),[a,b]=$('.guest .lines').children;T($('.guest .app'),`translate(${(1-c)*140}%,0) rotate(${(1-c)*14+1.5}deg)`);const s=back(seg(t,-.1,.2)),z=back(seg(t,.2,.45));T(a,`translateX(${(1-s)*-110}vw) rotate(-2deg)`);T(b,`translateX(${(1-z)*-110}vw) rotate(1.2deg)`)}}
  row.forEach(r=>{const b=r.parentNode.getBoundingClientRect();if(b.top<H*1.2&&b.bottom>-H*.2){const v=(H-b.top)/(H+b.height),span=r.scrollWidth-W;T(r,`translateX(${-(r.dataset.d<0?mix(.05,.4,v):mix(.45,.1,v))*span}px)`)}});
  {const b=$('#send').getBoundingClientRect();if(b.top<H*1.1){T($('#big'),`rotate(${y*.12}deg)`);draw($('#un'),seg((H-$('#un').getBoundingClientRect().top)/H,.05,.4))}}
  if($('#all').getBoundingClientRect().top<50)dark=false;
  {const t=-made.getBoundingClientRect().top/H;if(t>-1.05&&t<2.4){gone.forEach((e,i)=>{const p=back(seg(t,-.55+i*.14,-.15+i*.14));T(e,`translateX(${(1-p)*-100}vw) rotate(${(1-p)*-6}deg)`);draw(e.lastChild,seg(t,.12+i*.2,.34+i*.2))});const[a,b]=$('.by h2').children,p=back(seg(t,.72,.95)),q=back(seg(t,.86,1.08));T(a,`translateX(${(1-p)*110}vw) rotate(-2deg)`);T(b,`translateX(${(1-q)*110}vw) rotate(1.4deg)`);$('.by .tx').style.opacity=still?1:seg(t,1.02,1.2)}}
  {const b=cost.getBoundingClientRect(),t=-b.top/H;if(t>-1.05&&t<2){const h=$('.cost h2'),p=back(seg(t,-.5,-.05)),q=back(seg(t,.32,.6));T(h,`translateY(${(1-p)*70}vh) rotate(${(1-p)*-12-2}deg)`);draw($('.scr',h),seg(t,.02,.4));T($('.til'),`translateX(${(1-q)*100}vw)`);$('.pr').style.opacity=still?1:seg(t,.6,.76)}if(b.top<40&&b.bottom>40)dark=true}
  {const a=$('#all').getBoundingClientRect().top,m=made.getBoundingClientRect().top,z=$('#send').getBoundingClientRect().top;$('#bar').classList.toggle('off',(a<-20&&m>30)||z<-30)}$('#bar').classList.toggle('dark',dark);
}
let raf=0;const ask=()=>{if(!dead)raf||=requestAnimationFrame(()=>{raf=0;tick()})};
on('scroll',ask,{passive:true});on('resize',()=>{setH();ask()});tick();
// The smash: calm for a moment, then it goes.
const boom=()=>{if(dead||stage.classList.contains('go'))return;stage.classList.add('go');const b=$('#bang');if(still)return draw(b,1);const s=performance.now();const f=n=>{const p=cl((n-s)/420);draw(b,p);if(p<1&&!dead)requestAnimationFrame(f)};requestAnimationFrame(f)};
const sm=$('.sm');Promise.race([sm.decode?sm.decode().catch(()=>0):0,new Promise(r=>setTimeout(r,4000))]).then(()=>setTimeout(boom,still?0:1500));

return ()=>{dead=true;cancelAnimationFrame(raf);off.forEach(f=>f())};
}
