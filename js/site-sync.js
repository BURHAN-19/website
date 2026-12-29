/**
 * Public Website Live Content Sync (XSS-safe DOM hydration)
 * Reads ONLY published content from GET /api/public/content.
 * Falls back gracefully to static HTML when offline / opened via file://.
 */
(function () {
  'use strict';

  function safeUrl(url) {
    if (!url) return '';
    const s = String(url).trim();
    if (s.startsWith('/') && !s.startsWith('//') && !s.includes('..')) return s;
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
      return '';
    } catch { return ''; }
  }

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'className') node.className = v;
        else node.setAttribute(k, v);
      }
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function applyGeneralAndContact(g) {
    if (!g || g.status === 'draft') return;
    if (g.admissionsBadge) {
      document.querySelectorAll('.topbar-badge').forEach((b) => { b.textContent = g.admissionsBadge; });
    }
    if (g.slogan) {
      document.querySelectorAll('.brand-slogan').forEach((s) => { s.textContent = g.slogan; });
    }
    if (g.phone) {
      document.querySelectorAll('a[href^="tel:"]').forEach((a) => {
        a.setAttribute('href', `tel:${g.phone.replace(/[^0-9+]/g, '')}`);
        if (/^[0-9+\-\s()]+$/.test(a.textContent.trim())) a.textContent = g.phone;
      });
    }
    if (g.email) {
      document.querySelectorAll('a[href^="mailto:"]').forEach((a) => {
        a.setAttribute('href', `mailto:${g.email}`);
        if (a.textContent.includes('@')) a.textContent = g.email;
      });
    }
  }

  function applyAnnouncementStrip(hero) {
    const existing = document.getElementById('aok-live-announcement-bar');
    if (existing) existing.remove();
    if (!hero || hero.announcementStatus !== 'published' || !hero.announcementText) return;
    const bar = el('div', { id: 'aok-live-announcement-bar', className: 'live-announcement-bar', role: 'status' });
    const inner = el('div', { className: 'container' });
    const pill = el('span', { className: 'live-ann-pill' }, 'Notice');
    const txt = el('span', null, hero.announcementText);
    inner.appendChild(pill);
    inner.appendChild(txt);
    bar.appendChild(inner);
    document.body.insertBefore(bar, document.body.firstChild);
  }

  function applyHero(hero) {
    const heroSec = document.querySelector('.hero');
    if (!heroSec || !hero) return;
    if (hero.bannerStatus === 'draft') {
      heroSec.style.display = 'none';
      return;
    }
    heroSec.style.display = '';
    const motto = heroSec.querySelector('.hero-motto');
    const title = heroSec.querySelector('h1');
    const desc = heroSec.querySelector('.hero-desc');
    if (motto && hero.mottoTag) motto.textContent = hero.mottoTag;
    if (title && hero.title) title.textContent = hero.title;
    if (desc && hero.description) desc.textContent = hero.description;

    const bannerUrl = safeUrl(hero.bannerImage);
    if (bannerUrl) {
      heroSec.style.backgroundImage = `linear-gradient(125deg, rgba(6,35,89,0.88), rgba(11,60,143,0.78)), url("${bannerUrl.replace(/"/g, '%22')}")`;
      heroSec.style.backgroundSize = 'cover';
      heroSec.style.backgroundPosition = 'center';
    }

    const stats = heroSec.querySelectorAll('.hero-stats .stat-item');
    const pairs = [
      [hero.stat1Title, hero.stat1Desc],
      [hero.stat2Title, hero.stat2Desc],
      [hero.stat3Title, hero.stat3Desc],
    ];
    stats.forEach((s, i) => {
      const h3 = s.querySelector('h3');
      const p = s.querySelector('p');
      if (h3 && pairs[i]?.[0]) h3.textContent = pairs[i][0];
      if (p && pairs[i]?.[1]) p.textContent = pairs[i][1];
    });
  }

  function applyLeadership(l) {
    const card = document.querySelector('.leadership-card');
    if (!card || !l) return;
    const img = card.querySelector('.leadership-img');
    const quote = card.querySelector('blockquote');
    const nameEl = card.querySelector('.leadership-author h4');
    const orgEl = card.querySelector('.leadership-author .org');
    if (img && safeUrl(l.photo)) img.src = safeUrl(l.photo);
    if (quote && l.quote) quote.textContent = `"${l.quote}"`;
    if (nameEl && l.name) nameEl.textContent = l.name;
    if (orgEl && l.organization) orgEl.textContent = l.organization;
  }

  function renderPublishedUpdates(notices, events) {
    const mount = document.getElementById('aok-live-updates-section');
    if (!mount) return;
    const hasNotices = Array.isArray(notices) && notices.length > 0;
    const hasEvents = Array.isArray(events) && events.length > 0;
    if (!hasNotices && !hasEvents) {
      mount.hidden = true;
      return;
    }
    mount.hidden = false;
    const noticesGrid = document.getElementById('live-notices-list');
    const eventsGrid = document.getElementById('live-events-list');

    if (noticesGrid) {
      noticesGrid.textContent = '';
      if (!hasNotices) {
        noticesGrid.appendChild(el('p', { className: 'live-empty-note' }, 'No published announcements at the moment.'));
      } else {
        notices.slice(0, 4).forEach((n) => {
          const card = el('article', { className: 'live-update-card' });
          const top = el('div', { className: 'live-update-meta' });
          top.appendChild(el('span', { className: `live-tag ${n.priority === 'Urgent' ? 'urgent' : ''}` }, n.category || 'Notice'));
          top.appendChild(el('span', null, n.publishDate || ''));
          card.appendChild(top);
          card.appendChild(el('h4', null, n.title));
          card.appendChild(el('p', null, n.content));
          noticesGrid.appendChild(card);
        });
      }
    }

    if (eventsGrid) {
      eventsGrid.textContent = '';
      if (!hasEvents) {
        eventsGrid.appendChild(el('p', { className: 'live-empty-note' }, 'No upcoming events published yet.'));
      } else {
        events.slice(0, 4).forEach((ev) => {
          const card = el('article', { className: 'live-event-card' });
          const imgUrl = safeUrl(ev.image);
          if (imgUrl) {
            card.appendChild(el('img', { src: imgUrl, alt: ev.title, className: 'live-event-img', loading: 'lazy' }));
          }
          const body = el('div', { className: 'live-event-body' });
          const meta = el('div', { className: 'live-update-meta' });
          meta.appendChild(el('span', { className: 'live-tag green' }, ev.category || 'Event'));
          meta.appendChild(el('span', null, ev.eventDate || ''));
          body.appendChild(meta);
          body.appendChild(el('h4', null, ev.title));
          if (ev.location) body.appendChild(el('div', { className: 'live-event-loc' }, `${ev.eventTime ? ev.eventTime + ' • ' : ''}${ev.location}`));
          body.appendChild(el('p', null, ev.description || ''));
          card.appendChild(body);
          eventsGrid.appendChild(card);
        });
      }
    }
  }

  function renderPublishedGallery(gallery) {
    const grid = document.querySelector('.gallery-grid');
    if (!grid || !Array.isArray(gallery)) return;
    grid.textContent = '';
    gallery.forEach((g) => {
      const imgUrl = safeUrl(g.image);
      if (!imgUrl) return;
      const item = el('div', { className: 'gallery-item', 'data-src': imgUrl });
      item.appendChild(el('img', { src: imgUrl, alt: g.title || 'School Photo', className: 'gallery-img', loading: 'lazy' }));
      const ov = el('div', { className: 'gallery-overlay' });
      ov.appendChild(el('span', { className: 'gallery-tag' }, g.category || 'Campus Life'));
      ov.appendChild(el('h4', null, g.title || ''));
      if (g.caption) ov.appendChild(el('p', null, g.caption));
      item.appendChild(ov);
      grid.appendChild(item);
    });
    if (typeof window.initLightbox === 'function') window.initLightbox();
  }

  function renderPublishedFaculty(faculty) {
    const grid = document.getElementById('live-faculty-grid');
    if (!grid || !Array.isArray(faculty)) return;
    grid.textContent = '';
    faculty.forEach((m) => {
      const card = el('article', { className: 'faculty-public-card' });
      const avatar = safeUrl(m.photo) || '/assets/images/logo.png';
      card.appendChild(el('img', { src: avatar, alt: m.name, className: 'faculty-public-img', loading: 'lazy' }));
      const body = el('div', { className: 'faculty-public-body' });
      body.appendChild(el('h4', null, m.name));
      body.appendChild(el('div', { className: 'faculty-public-role' }, m.designation));
      if (m.qualification) body.appendChild(el('div', { className: 'faculty-public-qual' }, m.qualification));
      if (m.bio) body.appendChild(el('p', null, m.bio));
      card.appendChild(body);
      grid.appendChild(card);
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    if (window.location.protocol === 'file:') return;
    try {
      const res = await fetch('/api/public/content', { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const data = await res.json();
      applyGeneralAndContact(data.general);
      applyAnnouncementStrip(data.hero);
      applyHero(data.hero);
      applyLeadership(data.leadership);
      renderPublishedUpdates(data.notices, data.events);
      renderPublishedGallery(data.gallery);
      renderPublishedFaculty(data.faculty);
    } catch {
      // Static fallback stays intact
    }
  });
})();
