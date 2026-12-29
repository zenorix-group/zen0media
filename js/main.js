document.documentElement.classList.add('js');

// Mobile menu
const toggle = document.querySelector('.nav__toggle');
const menu = document.getElementById('nav-menu');
// On phones the menu is a side drawer with a dimmed backdrop behind it.
const backdrop = document.createElement('div');
backdrop.className = 'nav__backdrop';
menu.parentElement.append(backdrop);
function setMenu(open) {
  menu.classList.toggle('is-open', open);
  backdrop.classList.toggle('is-open', open);
  document.documentElement.classList.toggle('menu-open', open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
}
toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
backdrop.addEventListener('click', () => setMenu(false));
menu.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setMenu(false)));
document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
matchMedia('(min-width: 768px)').addEventListener('change', e => { if (e.matches) setMenu(false); });

// Reveal on scroll
const items = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((entries) => {
    entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('is-visible'); io.unobserve(en.target); } });
  }, { threshold: 0.12 });
  items.forEach(el => io.observe(el));
} else {
  items.forEach(el => el.classList.add('is-visible'));
}

document.getElementById('year').textContent = new Date().getFullYear();

// Work: six highlights first, everything else behind a button. Without JS all work shows.
(() => {
  const work = document.getElementById('work');
  const best = document.createElement('div');
  best.className = 'best';
  // A fresh pick on every visit: two of each, so the layout always lines up.
  const pick = (selector, kind) => {
    const all = [...work.querySelectorAll(selector)];
    for (let n = 0; n < 2 && all.length; n++) {
      const copy = all.splice(Math.floor(Math.random() * all.length), 1)[0].cloneNode(true);
      copy.classList.remove('reveal');
      copy.classList.add('best__item', 'best__item--' + kind);
      best.append(copy);
    }
  };
  pick('#posters article', 'poster');
  pick('#reels article', 'reel');
  pick('#videos article', 'video');
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'btn btn--primary best__more';
  const setAll = all => {
    work.classList.toggle('work--all', all);
    more.textContent = all ? 'Show highlights only' : 'See all work';
    more.setAttribute('aria-expanded', String(all));
  };
  more.addEventListener('click', () => {
    const all = !work.classList.contains('work--all');
    setAll(all);
    if (!all) work.scrollIntoView();
  });
  const box = work.querySelector('.container');
  box.querySelector('.work-block').before(best);
  box.append(more);
  work.classList.add('work--tidy');
  setAll(false);
})();

// Posters and reels: endless sliding rows (reels in two, moving opposite ways).
// Each row's set is copied so the loop has no seam. Runs before the reveal and
// video observers, which must see the copies.
document.querySelectorAll('#posters .work-grid, #reels .reel-grid').forEach(grid => {
  const all = [...grid.children];
  const rows = grid.classList.contains('reel-grid') ? 2 : 1;
  const size = Math.ceil(all.length / rows);
  const wrap = document.createElement('div');
  wrap.className = 'sliders';
  for (let r = 0; r < rows; r++) {
    const items = all.slice(r * size, (r + 1) * size);
    const row = document.createElement('div');
    const track = document.createElement('div');
    row.className = 'slider';
    track.className = 'slider__track';
    const add = item => {
      const copy = item.cloneNode(true);
      copy.classList.add('is-copy');
      copy.setAttribute('aria-hidden', 'true');
      copy.querySelectorAll('video').forEach(v => { v.tabIndex = -1; });
      track.append(copy);
    };
    items.forEach(item => { item.classList.remove('reveal'); track.append(item); });
    // Half of the track must be at least as wide as the screen, or a gap shows.
    const repeats = Math.max(1, Math.ceil(screen.width / (items.length * 250)));
    for (let i = 1; i < repeats * 2; i++) items.forEach(add);
    track.querySelectorAll('img').forEach(img => { img.loading = 'eager'; });
    track.style.setProperty('--slide-time', (items.length * repeats * 5) + 's');
    row.append(track);
    wrap.append(row);
  }
  grid.replaceWith(wrap);
});

// --- Motion ---------------------------------------------------------------
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Stagger reveals within a group
document.querySelectorAll('.cards, .work-grid, .reel-grid, .video-grid, .steps, .stats__grid, .svc-list').forEach(g => {
  g.querySelectorAll(':scope > .reveal').forEach((el, i) => el.style.setProperty('--d', (i * 0.09) + 's'));
});

// Brush strokes draw when scrolled into view (hero draws on load)
const brushes = document.querySelectorAll('.brush');
if (reduce || !('IntersectionObserver' in window)) {
  brushes.forEach(b => b.classList.add('drawn'));
} else {
  const bio = new IntersectionObserver(es => es.forEach(en => {
    if (en.isIntersecting) { setTimeout(() => en.target.classList.add('drawn'), en.target.closest('.hero') ? 700 : 150); bio.unobserve(en.target); }
  }), { threshold: 0.4 });
  brushes.forEach(b => bio.observe(b));
}

// Process line draws as the section arrives. The line starts fully clipped, which
// an observer never counts as visible, so watch its wrapper instead.
document.querySelectorAll('.path').forEach(path => {
  const line = path.querySelector('.path__line');
  if (reduce || !('IntersectionObserver' in window)) { line.classList.add('drawn'); return; }
  const pio = new IntersectionObserver(es => {
    if (es.some(en => en.isIntersecting)) { line.classList.add('drawn'); pio.disconnect(); }
  }, { threshold: 0.4 });
  pio.observe(path);
});

// Count-up numbers
document.querySelectorAll('[data-count]').forEach(el => {
  const end = +el.dataset.count;
  if (reduce || !('IntersectionObserver' in window)) return;
  el.textContent = '0';
  const io2 = new IntersectionObserver(([en]) => {
    if (!en.isIntersecting) return;
    io2.disconnect();
    const t0 = performance.now();
    (function tick(t) {
      const p = Math.min((t - t0) / 900, 1);
      el.textContent = Math.round(end * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(tick);
    })(t0);
  }, { threshold: 0.8 });
  io2.observe(el);
});

// Header shadow + active nav link
const header = document.querySelector('.site-header');
let lastY = scrollY;
addEventListener('scroll', () => {
  const y = scrollY;
  header.classList.toggle('scrolled', y > 10);
  // hide when scrolling down, show when scrolling back up (never hide while the mobile menu is open)
  const menuOpen = menu.classList.contains('is-open');
  if (y > lastY + 6 && y > 120 && !menuOpen) header.classList.add('is-hidden');
  else if (y < lastY - 6 || y <= 120) header.classList.remove('is-hidden');
  lastY = y;
}, { passive: true });
header.addEventListener('focusin', () => header.classList.remove('is-hidden'));
const links = [...document.querySelectorAll('.nav__pill a')];
if ('IntersectionObserver' in window) {
  const sio = new IntersectionObserver(es => es.forEach(en => {
    if (en.isIntersecting) links.forEach(a => a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + en.target.id) || a.removeAttribute('aria-current'));
  }), { rootMargin: '-45% 0px -50% 0px' });
  ['services', 'work', 'process', 'about', 'contact'].forEach(id => { const s = document.getElementById(id); if (s) sio.observe(s); });
}

// Draggable sticky notes and stickers
document.querySelectorAll('.note-s, .sticker').forEach(el => {
  let sx, sy, ox, oy;
  el.addEventListener('pointerdown', e => {
    sx = e.clientX; sy = e.clientY;
    ox = parseFloat(el.style.getPropertyValue('--dx')) || 0;
    oy = parseFloat(el.style.getPropertyValue('--dy')) || 0;
    el.setPointerCapture(e.pointerId); el.classList.add('is-dragging');
  });
  el.addEventListener('pointermove', e => {
    if (!el.classList.contains('is-dragging')) return;
    el.style.setProperty('--dx', (ox + e.clientX - sx) + 'px');
    el.style.setProperty('--dy', (oy + e.clientY - sy) + 'px');
  });
  const end = () => el.classList.remove('is-dragging');
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
});

// Work videos: autoplay muted + looping while in view, paused when off-screen.
// Visitors can unmute with the controls; unmuting one mutes the others.
const workVideos = document.querySelectorAll('#work video');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
workVideos.forEach(v => {
  v.muted = true;
  v.addEventListener('volumechange', () => { if (!v.muted) workVideos.forEach(o => { if (o !== v) o.muted = true; }); });
});
if ('IntersectionObserver' in window && !reduceMotion) {
  const vio = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (en.isIntersecting) en.target.play().catch(() => {});
      else en.target.pause();
    });
  }, { threshold: 0.4 });
  workVideos.forEach(v => vio.observe(v));
}

// Phones: no player buttons over the videos. A tap turns on sound and controls for that one.
if (matchMedia('(hover: none), (max-width: 767px)').matches) {
  const float = () => document.querySelector('.wa-float');
  const close = v => { v.controls = false; v.muted = true; };
  const sync = () => float()?.classList.toggle('is-watching', [...workVideos].some(v => v.controls));
  workVideos.forEach(v => {
    close(v);
    v.addEventListener('click', () => {
      if (v.controls) return; // already open: the player handles the tap
      workVideos.forEach(o => { if (o !== v) close(o); });
      v.controls = true;
      v.muted = false;
      v.play().catch(() => {});
      sync();
    });
  });
  if ('IntersectionObserver' in window) {
    const off = new IntersectionObserver(es => es.forEach(en => {
      // Leave it alone while it is playing full screen.
      if (en.isIntersecting || document.fullscreenElement || en.target.webkitDisplayingFullscreen) return;
      close(en.target); sync();
    }));
    workVideos.forEach(v => off.observe(v));
  }
}

// In-page links scroll without adding #section to the address, so reopening the site starts at the top.
document.addEventListener('click', e => {
  const link = e.target.closest('a[href^="#"]');
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const id = link.getAttribute('href').slice(1);
  const target = id && document.getElementById(id);
  if (!target && id !== 'top') return;
  e.preventDefault();
  if (target) target.scrollIntoView(); else window.scrollTo({ top: 0 });
});
if (location.hash) {
  history.scrollRestoration = 'manual';
  history.replaceState(null, '', location.pathname + location.search);
  addEventListener('load', () => window.scrollTo({ top: 0, behavior: 'instant' }));
}

// Hero reels: an endless arc that keeps turning, with the clips playing.
(() => {
  const fan = document.querySelector('.fan');
  if (!fan) return;
  // A second set of cards, so they loop around well outside the screen.
  [...fan.children].forEach(li => {
    const copy = li.cloneNode(true);
    copy.setAttribute('aria-hidden', 'true');
    copy.querySelector('a').tabIndex = -1;
    fan.append(copy);
  });
  const cards = [...fan.children];
  const videos = fan.querySelectorAll('video');
  let playing = false;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let turn = 0, last = 0, speed = 1, goal = 1, frame = 0;
  const place = () => {
    const step = cards[0].offsetWidth * 1.06, n = cards.length;
    cards.forEach((card, i) => {
      const d = (((i - turn) % n) + n + n / 2) % n - n / 2; // cards from the centre
      card.style.transform = `translate(-50%, 0) translate(${d * step}px, ${d * d * step * .016}px) rotate(${d * 2.2}deg)`;
      // Only the cards on screen play.
      const video = videos[i];
      const seen = Math.abs(d * step) < fan.offsetWidth / 2 + step;
      if (playing && seen && video.paused) video.play().catch(() => {});
      else if ((!playing || !seen) && !video.paused) video.pause();
      card.style.zIndex = 10 - Math.round(Math.abs(d));
    });
  };
  const tick = now => {
    const dt = Math.min((now - (last || now)) / 1000, .05);
    last = now;
    speed += (goal - speed) * Math.min(dt * 4, 1); // ease to a slow drift on hover
    turn += dt * .35 * speed;
    place();
    frame = requestAnimationFrame(tick);
  };
  const run = on => {
    cancelAnimationFrame(frame);
    last = 0;
    playing = on;
    videos.forEach(v => { v.muted = true; });
    place();
    if (on) frame = requestAnimationFrame(tick);
  };
  fan.classList.add('fan--live');
  place();
  addEventListener('resize', place);
  if (still) return;
  fan.addEventListener('pointerenter', () => { goal = .15; });
  fan.addEventListener('pointerleave', () => { goal = 1; });
  new IntersectionObserver(([en]) => run(en.isIntersecting)).observe(fan);
})();

// The floating WhatsApp button steps aside while the contact section's own button is on screen.
(() => {
  const float = document.querySelector('.wa-float') || null;
  const cta = document.querySelector('#contact .btn');
  if (!cta || !('IntersectionObserver' in window)) return;
  new IntersectionObserver(([en]) => {
    (float || document.querySelector('.wa-float'))?.classList.toggle('is-away', en.isIntersecting);
  }).observe(cta);
})();
