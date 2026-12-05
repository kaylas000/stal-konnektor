'use strict';

/* ============================================================
   ОБЩЕЕ ПОВЕДЕНИЕ: появление секций, сигнатурная сцена узла,
   доступность модальных окон. Без библиотек.
   ============================================================ */

(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.documentElement;

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  ready(() => {
    root.classList.add('js');
    requestAnimationFrame(() => root.classList.add('is-ready'));

    /* ---------- появление блоков ---------- */
    const revealItems = Array.from(document.querySelectorAll('.reveal'));
    if (reduceMotion || !('IntersectionObserver' in window)) {
      revealItems.forEach((el) => el.classList.add('is-in'));
    } else {
      const revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-in');
          revealObserver.unobserve(entry.target);
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
      revealItems.forEach((el) => revealObserver.observe(el));
    }

    /* ---------- сигнатурная сцена: три расстояния ---------- */
    const scene = document.querySelector('[data-scene]');
    if (scene && !reduceMotion) {
      const track = scene.querySelector('.scene-track');
      const steps = Array.from(scene.querySelectorAll('[data-scene-step]'));
      const kicker = scene.querySelector('[data-scene-kicker]');
      const caption = scene.querySelector('[data-scene-caption]');
      const copy = [
        { kicker: 'Узел', text: 'Уголок 90°: две трубы и колонна. В демо-наборе — четыре болта М12.' },
        { kicker: 'Крепёж', text: 'Болт проходит через стальную пластину и затягивается гайкой.' },
        { kicker: 'Труба', text: 'Профильная труба входит в коннектор. В демонстрационном наборе — 100×100×4.' },
      ];
      let frame = 0;

      const update = () => {
        frame = 0;
        if (!track) return;
        const rect = track.getBoundingClientRect();
        const travel = Math.max(1, rect.height - window.innerHeight * 0.72);
        const raw = (-rect.top + window.innerHeight * 0.16) / travel;
        const progress = Math.max(0, Math.min(0.999, raw));
        const step = Math.min(2, Math.floor(progress * 3));
        if (scene.dataset.step !== String(step)) {
          scene.dataset.step = String(step);
          steps.forEach((el, index) => {
            const active = index === step;
            el.classList.toggle('is-active', active);
            el.setAttribute('aria-current', active ? 'step' : 'false');
          });
          if (kicker) kicker.textContent = copy[step].kicker;
          if (caption) caption.textContent = copy[step].text;
        }
      };

      const onScroll = () => {
        if (frame) return;
        frame = requestAnimationFrame(update);
      };

      update();
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });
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
        if (event.key !== 'Tab') return;
        const open = overlays.find((overlay) => !overlay.classList.contains('hidden'));
        if (!open) return;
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
