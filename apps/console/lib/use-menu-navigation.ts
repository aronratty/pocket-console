'use client';
import { useEffect } from 'react';

// Shared directional navigation and modal focus containment, independent of game keyboard bindings.
export function useMenuNavigation(scopeKey: string) {
  useEffect(() => {
    let previous: HTMLElement | null = null;
    const focusDialog = () => {
      const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(el => !el.closest('[inert]')).at(-1);
      if (dialog && !dialog.contains(document.activeElement)) {
        previous ??= document.activeElement as HTMLElement;
        dialog.querySelector<HTMLElement>('[data-target]:not(:disabled)')?.focus({ preventScroll: true });
      }
    };
    const observer = new MutationObserver(focusDialog);
    focusDialog();
    observer.observe(document.body, { childList: true, subtree: true });
    function onKey(event: KeyboardEvent) {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab'].includes(event.key)) return;
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
      const scope = dialogs.at(-1) ?? document.querySelector<HTMLElement>('.home-content')?.closest<HTMLElement>('.console-surface');
      if (!scope || scope.closest('[inert]')) return;
      const targets = [...scope.querySelectorAll<HTMLElement>('[data-target]:not(:disabled)')].filter(el => {
        const rect = el.getBoundingClientRect(); return rect.width && rect.height && !el.closest('[inert]');
      });
      if (!targets.length) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const active = document.activeElement as HTMLElement, index = targets.indexOf(active);
      const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.shiftKey ? -1 : 1;
      let next = targets[(index + direction + targets.length) % targets.length];
      if (index >= 0 && event.key !== 'Tab') {
        const origin = active.getBoundingClientRect(), ox = origin.x + origin.width / 2, oy = origin.y + origin.height / 2;
        const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
        let score = Infinity;
        for (const target of targets) {
          const r = target.getBoundingClientRect(), dx = r.x + r.width / 2 - ox, dy = r.y + r.height / 2 - oy;
          const along = (vertical ? dy : dx) * direction, across = Math.abs(vertical ? dx : dy);
          if (along > 5 && along + across * 3 < score) { score = along + across * 3; next = target; }
        }
      }
      next.focus({ preventScroll: true });
      if (!next.closest('.library-carousel')) next.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
    document.addEventListener('keydown', onKey, true);
    return () => { observer.disconnect(); document.removeEventListener('keydown', onKey, true); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [scopeKey]);
}
