import type { KeyboardEvent } from 'react';

/**
 * `onKeyDown` for a modal `<dialog>`: Tab and Shift+Tab wrap between its first and last enabled control. An unchecked
 * radio is skipped when its group has a checked one, as the browser's own tab order does.
 */
export function trapFocus(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab') return;
  const dialog = event.currentTarget;
  const controls = [...dialog.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled), [tabindex="0"]')]
    .filter((control) => !(control instanceof HTMLInputElement && control.type === 'radio' && !control.checked
      && dialog.querySelector(`input[type="radio"][name="${control.name}"]:checked`)));
  const first = controls[0];
  const last = controls.at(-1);
  if ((!event.shiftKey && document.activeElement === last) || (event.shiftKey && document.activeElement === first)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}
