/* Presentation layer only. No writes to Firebase or OEE state. */
(() => {
  const root = document.documentElement;
  const body = document.body;
  const hero = document.getElementById('factoryHero');
  const toggle = document.getElementById('btnFactoryMotion');
  const label = document.getElementById('factoryMotionLabel');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  let enabled = true;
  try { enabled = localStorage.getItem('oee_factory_motion') !== 'off'; } catch (_) {}
  const moving = () => enabled && !reduced.matches;
  function applyMotion() {
    root.classList.toggle('motion-off', !moving());
    if (toggle) toggle.setAttribute('aria-pressed', String(moving()));
    if (label) label.textContent = moving() ? 'Motion on' : 'Motion off';
    if (!moving()) {
      body.classList.remove('pointer-present');
      hero?.style.removeProperty('--scene-x');
      hero?.style.removeProperty('--scene-y');
      document.querySelectorAll('.pointer-inside').forEach(el => el.classList.remove('pointer-inside'));
    }
    if (toggle) toggle.title = reduced.matches ? 'Reduced motion is enabled in your device settings' : 'Toggle factory motion';
  }
  toggle?.addEventListener('click', () => {
    enabled = !enabled;
    try { localStorage.setItem('oee_factory_motion', enabled ? 'on' : 'off'); } catch (_) {}
    applyMotion();
  });
  reduced.addEventListener?.('change', applyMotion);
  applyMotion();

  // CSS-only animation; pause the scene when off screen or in a background tab.
  let heroVisible = false;
  function updateSceneVisibility() {
    if (hero) hero.classList.toggle('scene-sleep', !heroVisible || document.hidden);
  }
  if ('IntersectionObserver' in window && hero) {
    new IntersectionObserver(entries => {
      heroVisible = entries[0].isIntersecting;
      updateSceneVisibility();
    }).observe(hero);
  } else heroVisible = true;
  document.addEventListener('visibilitychange', updateSceneVisibility);

  // Subtle pointer lighting. Frame-coalesced, no event work on touch screens.
  let pointerFrame = 0, pending = null, previousCard = null;
  function clearPointer() {
    body.classList.remove('pointer-present');
    previousCard?.classList.remove('pointer-inside'); previousCard = null;
    hero?.style.removeProperty('--scene-x'); hero?.style.removeProperty('--scene-y');
  }
  document.addEventListener('pointermove', event => {
    if (!moving() || !fine.matches || event.pointerType === 'touch') return;
    pending = { x:event.clientX, y:event.clientY, target:event.target };
    if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      if (!pending || !moving()) return;
      const {x,y,target} = pending;
      body.style.setProperty('--pointer-x', x+'px');
      body.style.setProperty('--pointer-y', y+'px');
      body.classList.add('pointer-present');
      const card = target instanceof Element ? target.closest('.factory-interactive') : null;
      if (previousCard && previousCard !== card) previousCard.classList.remove('pointer-inside');
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--card-x', `${x-r.left}px`);
        card.style.setProperty('--card-y', `${y-r.top}px`);
        card.classList.add('pointer-inside');
      }
      previousCard = card;
      if (hero && heroVisible) {
        const r = hero.getBoundingClientRect();
        const inside = x>=r.left && x<=r.right && y>=r.top && y<=r.bottom;
        hero.style.setProperty('--scene-x', inside ? `${((x-r.left)/r.width-.5)*-12}px` : '0px');
        hero.style.setProperty('--scene-y', inside ? `${((y-r.top)/r.height-.5)*-8}px` : '0px');
      }
    });
  }, {passive:true});
  root.addEventListener('pointerleave', clearPointer);
  window.addEventListener('blur', clearPointer);
  fine.addEventListener?.('change', clearPointer);

  // Scroll progress and actual sticky navigation offset (includes wrapped mobile rows).
  const nav = document.querySelector('.navbar');
  const refreshOffset = () => root.style.setProperty('--nav-offset', `${(nav?.offsetHeight || 0)+12}px`);
  refreshOffset();
  if ('ResizeObserver' in window && nav) new ResizeObserver(refreshOffset).observe(nav);
  let scrollFrame = 0;
  function updateScroll() {
    scrollFrame = 0;
    const max = Math.max(0, root.scrollHeight - innerHeight);
    root.style.setProperty('--scroll-progress', max ? Math.max(0, Math.min(1, scrollY/max)) : 0);
  }
  function queueScroll() { if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll); }
  window.addEventListener('scroll', queueScroll, {passive:true});
  window.addEventListener('resize', () => {refreshOffset();queueScroll();}, {passive:true});
  queueScroll();
  document.querySelectorAll('[data-factory-jump]').forEach(btn => btn.addEventListener('click', () => {
    const target=document.getElementById(btn.dataset.factoryJump);
    const page=target?.closest('.page-section');
    if(page&&!page.classList.contains('active'))document.querySelector(`#managerNavTabs [data-target="${page.id}"]`)?.click();
    requestAnimationFrame(()=>target?.scrollIntoView({behavior:moving()?'smooth':'instant',block:'start'}));
  }));
  document.querySelectorAll('#managerNavTabs .tab-btn,#btnChooseVisitor').forEach(btn => btn.addEventListener('click', () => {
    window.scrollTo({top:0, behavior:'instant'});
    queueScroll();
  }));

  const surfaces = document.querySelectorAll('.card,.loss-panel,.event-box,.machine-bar,.qc-top-summary');
  surfaces.forEach(el=>el.classList.add('factory-interactive'));
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries=>{
      for(const entry of entries) if(entry.isIntersecting) {
        if(moving()) {
          entry.target.classList.add('factory-reveal');
          entry.target.addEventListener('animationend', ()=>entry.target.classList.remove('factory-reveal'), {once:true});
        }
        observer.unobserve(entry.target);
      }
    },{threshold:.06});
    surfaces.forEach(el=>observer.observe(el));
  }
  // Read the existing rendered OEE metric for the gauge; never compute a separate KPI.
  const oee = document.getElementById('oeeTotal');
  const gauge = document.querySelector('.oee-gauge');
  function updateGauge() {
    const n = Number.parseFloat(oee?.textContent || '0');
    gauge?.style.setProperty('--oee-progress', String(Number.isFinite(n)? Math.min(100,Math.max(0,n)):0));
  }
  if(oee) new MutationObserver(updateGauge).observe(oee,{childList:true,characterData:true,subtree:true});
  updateGauge();
})();
