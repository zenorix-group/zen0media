# Zeno Media — Website (Phase 1 prototype)

Single-page static site built with plain HTML, CSS and vanilla JavaScript. No build step, no dependencies.

**Run it:** open `index.html` in a browser.

## Structure

```text
site/
├── index.html
├── css/style.css
├── js/main.js
├── assets/logo/
│   ├── zeno-media-logo.svg   # official logo (transparent)
│   ├── zeno-media-logo.png   # old logo, only used as the og:image placeholder
│   └── favicon.svg           # logo on an off-white rounded square (visible on dark tabs)
└── README.md
```

## Sections (in page order)

1. **Nav** — logo, centred pill links, "Let's Talk" button. Hides on scroll down, returns on scroll up. Accessible mobile menu.
2. **Hero** — headline with a brush-stroke underline, draggable sticky notes.
3. **Ticker** — scrolling list of services.
4. **Intro statement** and a strip of demo cards.
5. **What you get** — four numbered benefits.
6. **Services** (dark block) — Social Media Management, Creative Production, SEO (marked as a supporting service).
7. **Work** — three separate blocks: Posters, Reels (9:16), Videos (16:9). All demo.
8. **How we work** — Discover, Plan, Create, Improve as pinned paper notes on a dotted path.
9. **About** — includes "Zeno Media is the creative media arm of Zenorix."
10. **Contact** — enquiry form.
11. **Footer** — purple panel with the logo and draggable stickers.

## Design tokens (`css/style.css`, `:root`)

| Token | Value | Use |
|---|---|---|
| `--ink` | `#111014` | text, dark surfaces |
| `--purple` | `#C192F6` | main accent (taken from the logo SVG) |
| `--lime` | `#DFE861` | small sharp accent (taken from the logo SVG) |
| `--paper` | `#FAF8F7` | page background |
| `--lavender` | `#F2E8FA` | soft surfaces |
| `--purple-deep` | `#6b24a8` | purple for text on light backgrounds (contrast) |

Fonts: Manrope (headings), Inter (body), Caveat (handwritten notes). Loaded from Google Fonts. If offline, handwritten text falls back to a serif.

## Motion and interaction (`js/main.js`)

- Scroll reveals with staggered delays
- Brush strokes and the process path draw themselves when scrolled into view
- Hero entrance; sticky notes and footer stickers can be dragged
- Services ticker (pauses on hover)
- Active nav link highlight; navbar hides/shows on scroll
- All of it respects `prefers-reduced-motion`

## Placeholders to replace before launch

| What | Where |
|---|---|
| Demo posters, reels, videos (labelled "Demo", "Brand name N") | `#work` in `index.html` |
| Email `hello@example.com` | `index.html` (contact + footer) and `ENQUIRY_EMAIL` in `js/main.js` |
| ~~WhatsApp number~~ | done: +91 90723 74704 (nav, hero, contact, footer link to `wa.me/919072374704`) |
| Instagram URL (`https://instagram.com/`), LinkedIn link | footer |
| Studio location ("City, Country") | footer |
| Share image (`og:image`) | `<head>`; needs a 1200×630 PNG/JPG (SVG is not accepted by social platforms) |
| Benefit and service copy | confirm it matches what is actually offered |

To use real work: replace each poster card with an `<img>`, and put a poster image or `<video>` inside each reel/video `.frame`.

## Contact form

There is no backend. A valid submit opens a `mailto:` draft to `ENQUIRY_EMAIL`; nothing is sent from the site, and no fake success message is shown. Required fields are validated with inline errors. To connect a real service, replace the body of `submitEnquiry()` in `js/main.js` with a `fetch()` POST.

## Content rules (from the brief)

- No invented clients, testimonials, metrics, team size or contact details.
- No guaranteed-growth claims. SEO stays a supporting service.
- Zenorix is mentioned subtly (hero eyebrow, About, footer), never more prominent than Zeno Media.

## Known gaps / next steps

- Tablet and mobile layouts have had little testing; check them on real devices.
- Brand guidelines PDF was not read; colours come from the logo SVG.
- Fonts are loaded from Google Fonts; self-host them for best performance if needed.
- Add a privacy notice once the form is connected to collect personal data.
- Optional: lightbox for reels and videos, separate service and case-study pages.
