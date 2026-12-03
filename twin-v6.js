/* No writes to production state. */
(() => {
  const section = document.getElementById('digitalTwinSection');
  const viewport = document.getElementById('twinSceneScroll');
  const zoom = document.getElementById('btnTwinZoom');
  if (!section || !viewport || !zoom) return;
  let visible = true, frame = 0;
  const refresh = () => section.classList.toggle('twin-sleep', !visible || document.hidden);
  if ('IntersectionObserver' in window) new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); }).observe(section);
  document.addEventListener('visibilitychange', refresh);
  const reset = () => { for (const key of ['--twin-x','--twin-y','--twin-light-x','--twin-light-y']) viewport.style.removeProperty(key); };
  viewport.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch' || !matchMedia('(pointer:fine)').matches || document.documentElement.classList.contains('motion-off') || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { const r=viewport.getBoundingClientRect(), x=(e.clientX-r.left)/r.width, y=(e.clientY-r.top)/r.height; viewport.style.setProperty('--twin-x',`${(x-.5)*-15}px`);viewport.style.setProperty('--twin-y',`${(y-.5)*-10}px`);viewport.style.setProperty('--twin-light-x',`${x*100}%`);viewport.style.setProperty('--twin-light-y',`${y*100}%`); });
  }, {passive:true});
  viewport.addEventListener('pointerleave', () => {cancelAnimationFrame(frame);reset();});
  zoom.addEventListener('click', () => {
    const on = viewport.classList.toggle('twin-zoom');
    zoom.setAttribute('aria-pressed', String(on));zoom.textContent=on?'ย่อภาพ −':'ขยายภาพ +';
    viewport.scrollLeft=viewport.scrollWidth-viewport.clientWidth;
  });
  // Initial view starts at the entry feeder, on the right, on narrow screens.
  if ('ResizeObserver' in window) {let first=true; new ResizeObserver(() => {if(first && viewport.clientWidth>0){viewport.scrollLeft=viewport.scrollWidth-viewport.clientWidth;first=false;}}).observe(viewport);}
})();
