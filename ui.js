'use strict';

/* ============================================================
   «Наряд на узел»: одно движение имени, тихий сдвиг панелей
   и доступные модальные окна. Без библиотек и scroll-jacking.
   ============================================================ */

(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.documentElement;

  function getPreferredTheme() {
    try {
      const stored = localStorage.getItem('sk-theme');
      if (stored === 'light' || stored === 'dark') return stored;
    } catch (e) {}
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function applyTheme(theme, persist) {
    const t = theme === 'light' ? 'light' : 'dark';
    root.dataset.theme = t;
    root.style.colorScheme = t;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0A131E' : '#F4F7FA');
    if (persist) {
      try { localStorage.setItem('sk-theme', t); } catch (e) {}
    }
    const btn = document.querySelector('.theme-toggle');
    if (btn) {
      const dark = t === 'dark';
      btn.setAttribute('aria-checked', String(dark));
      btn.setAttribute('aria-label', dark ? 'Тёмная тема' : 'Светлая тема');
      btn.setAttribute('title', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
    }
  }
  applyTheme(getPreferredTheme(), false);

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  ready(() => {
    root.classList.add('js');
    requestAnimationFrame(() => root.classList.add('is-ready'));

    /* ---------- тихий сдвиг панелей при входе в секцию ---------- */
    const revealSelector = '.reveal, .panel, .flow-steps li, .gallery-grid figure, .facts > div';
    const revealItems = Array.from(document.querySelectorAll(revealSelector));
    const show = (el) => el.classList.add('is-in');
    if (reduceMotion || !('IntersectionObserver' in window)) {
      revealItems.forEach(show);
    } else {
      const vh = window.innerHeight || document.documentElement.clientHeight;
      revealItems.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top < vh && r.bottom > 0) show(el);
      });
      const revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          show(entry.target);
          revealObserver.unobserve(entry.target);
        });
      }, { threshold: 0, rootMargin: '0px 0px -2% 0px' });
      revealItems.forEach((el) => { if (!el.classList.contains('is-in')) revealObserver.observe(el); });
    }

    /* ---------- переключатель темы ---------- */
    const head = document.querySelector('.site-head');
    const nav = document.querySelector('.site-nav');
    const wrap = head ? head.querySelector('.wrap') : null;
    if (wrap && !document.querySelector('.theme-toggle')) {
      const tbtn = document.createElement('button');
      tbtn.type = 'button';
      tbtn.className = 'theme-toggle';
      tbtn.setAttribute('role', 'switch');
      tbtn.innerHTML = '<svg class="theme-toggle__sun" xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg><span class="theme-toggle__track" aria-hidden="true"><span class="theme-toggle__thumb"></span></span><svg class="theme-toggle__moon" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"></path></svg>';
      const contact = wrap.querySelector('.head-contact');
      if (nav) wrap.insertBefore(tbtn, nav);
      else if (contact) wrap.insertBefore(tbtn, contact);
      else wrap.appendChild(tbtn);
      tbtn.addEventListener('click', () => {
        const next = root.dataset.theme === 'light' ? 'dark' : 'light';
        applyTheme(next, true);
      });
      applyTheme(getPreferredTheme(), false);
    }

    /* ---------- мобильное меню ---------- */
    if (head && nav && !document.querySelector('.mburger')) {
      const burger = document.createElement('button');
      burger.type = 'button';
      burger.className = 'mburger';
      burger.setAttribute('aria-label', 'Открыть меню');
      burger.setAttribute('aria-expanded', 'false');
      burger.setAttribute('aria-controls', 'site-menu');
      burger.innerHTML = '<span class="mburger__bars" aria-hidden="true"></span>';
      nav.id = 'site-menu';
      head.querySelector('.wrap').insertBefore(burger, nav);
      burger.addEventListener('click', () => {
        const open = head.classList.toggle('is-open');
        burger.setAttribute('aria-expanded', String(open));
        burger.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
      });
      nav.addEventListener('click', (event) => {
        if (!event.target.closest('a')) return;
        head.classList.remove('is-open');
        burger.setAttribute('aria-expanded', 'false');
        burger.setAttribute('aria-label', 'Открыть меню');
      });
    }

    /* ---------- мобильная панель действий ---------- */
    const inSub = /\/(catalog|builder|contacts)\//.test(location.pathname);
    const builderHref = inSub ? '../builder/index.html' : 'builder/index.html';
    if (!document.querySelector('.mcall')) {
      const bar = document.createElement('div');
      bar.className = 'mcall';
      bar.setAttribute('aria-label', 'Быстрые действия');
      bar.innerHTML = ''
        + '<a class="mcall__tel" href="tel:+79853569989"><b>+7 (985) 356-99-89</b></a>'
        + '<a class="btn btn-primary mcall__btn" href="' + builderHref + '">Рассчитать</a>';
      document.body.appendChild(bar);
    }

    /* ---------- модальные окна ---------- */
    const overlays = Array.from(document.querySelectorAll('.modal-overlay'));
    if (overlays.length) {
      const focusableSelector = [
        'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
        'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
      ].join(',');

      let lastOutside = null;
      document.addEventListener('focusin', (event) => {
        const open = overlays.find((overlay) => !overlay.classList.contains('hidden'));
        if (!open || !open.contains(event.target)) lastOutside = event.target;
      });

      const sync = (overlay) => {
        const open = !overlay.classList.contains('hidden');
        overlay.setAttribute('aria-hidden', open ? 'false' : 'true');
        if (open) {
          const first = overlay.querySelector(focusableSelector);
          if (first) first.focus({ preventScroll: true });
        } else if (lastOutside && document.contains(lastOutside)) {
          lastOutside.focus({ preventScroll: true });
          lastOutside = null;
        }
      };

      overlays.forEach((overlay) => {
        if (!overlay.hasAttribute('role')) overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        sync(overlay);
        new MutationObserver(() => sync(overlay)).observe(overlay, { attributes: true, attributeFilter: ['class'] });
      });

      document.addEventListener('keydown', (event) => {
        const open = overlays.find((overlay) => !overlay.classList.contains('hidden'));
        if (!open) return;
        if (event.key === 'Escape') {
          open.classList.add('hidden');
          return;
        }
        if (event.key !== 'Tab') return;
        const items = Array.from(open.querySelectorAll(focusableSelector)).filter((el) => el.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      });
    }
  });
})();
