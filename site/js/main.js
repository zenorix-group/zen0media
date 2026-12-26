document.documentElement.classList.add('js');

// Mobile menu
const toggle = document.querySelector('.nav__toggle');
const menu = document.getElementById('nav-menu');
function setMenu(open) {
  menu.classList.toggle('is-open', open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
}
toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
menu.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setMenu(false)));
document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });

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

// Enquiry form
// PLACEHOLDER: no backend is connected yet. On valid submit we open the visitor's
// email app via mailto: (honest fallback, no fake success). To connect a real form
// service, replace the body of submitEnquiry() with a fetch() POST.
const ENQUIRY_EMAIL = 'hello@example.com'; // TODO: replace with the official enquiry email

const form = document.getElementById('enquiry-form');
const status = document.getElementById('form-status');
const required = [
  ['name', 'Please enter your name.'],
  ['brand', 'Please enter your business or brand name.'],
  ['contact-info', 'Please enter an email or WhatsApp number.'],
  ['message', 'Please add a short message.'],
];

function validate() {
  let firstBad = null;
  required.forEach(([id, msg]) => {
    const el = document.getElementById(id);
    const err = document.getElementById(id + '-error');
    const bad = !el.value.trim();
    el.setAttribute('aria-invalid', String(bad));
    if (bad) el.setAttribute('aria-describedby', id + '-error'); else el.removeAttribute('aria-describedby');
    err.textContent = bad ? msg : '';
    if (bad && !firstBad) firstBad = el;
  });
  if (firstBad) firstBad.focus();
  return !firstBad;
}

function submitEnquiry(data) {
  const body = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join('\n');
  window.location.href = `mailto:${ENQUIRY_EMAIL}?subject=${encodeURIComponent('Website enquiry from ' + data.name)}&body=${encodeURIComponent(body)}`;
}

form.addEventListener('submit', e => {
  e.preventDefault();
  status.className = 'form__status';
  if (!validate()) {
    status.textContent = 'Please fix the highlighted fields.';
    status.classList.add('is-error');
    return;
  }
  submitEnquiry(Object.fromEntries(new FormData(form)));
  status.textContent = 'Opening your email app with the enquiry. If nothing opens, please email us directly at ' + ENQUIRY_EMAIL + '.';
});

// --- Motion ---------------------------------------------------------------
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Stagger reveals within a group
document.querySelectorAll('.cards, .work-grid, .reel-grid, .video-grid, .steps, .stats__grid, .svc-list').forEach(g => {
  g.querySelectorAll(':scope > .reveal').forEach((el, i) => el.style.setProperty('--d', (i * 0.09) + 's'));
});

// Brush strokes draw when scrolled into view (hero draws on load)
const brushes = document.querySelectorAll('.brush, .draw');
if (reduce || !('IntersectionObserver' in window)) {
  brushes.forEach(b => b.classList.add('drawn'));
} else {
  const bio = new IntersectionObserver(es => es.forEach(en => {
    if (en.isIntersecting) { setTimeout(() => en.target.classList.add('drawn'), en.target.closest('.hero') ? 700 : 150); bio.unobserve(en.target); }
  }), { threshold: 0.4 });
  brushes.forEach(b => bio.observe(b));
}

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
