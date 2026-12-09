import type { KeyboardEvent } from 'react';

/**
 * `onKeyDown` for a modal `<dialog>`: Tab and Shift+Tab wrap between its first and last enabled control. An unchecked
 * radio is skipped when its group has a checked one, as the browser's own tab order does. Wrapping goes by position, so
 * it also works from a focused heading or alert (`tabIndex={-1}`), and a radio group counts as one stop, so Shift+Tab
 * wraps from whichever radio of an unchecked group the browser entered on.
 */
export function trapFocus(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab') return;
  const dialog = event.currentTarget;
  const active = document.activeElement;
  if (!active) return;
  const controls = [...dialog.querySelectorAll<HTMLElement>(
    'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex="0"]')]
    .filter((control) => !(isRadio(control) && !control.checked
      && dialog.querySelector(`input[type="radio"][name="${control.name}"]:checked`)));
  const direction = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const sameStop = (control: HTMLElement) => control === active
    || (isRadio(control) && isRadio(active) && control.name !== '' && control.name === active.name);
  if (controls.some((control) => !sameStop(control) && active.compareDocumentPosition(control) & direction)) return;
  event.preventDefault();
  (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
}

function isRadio(element: Element): element is HTMLInputElement {
  return element instanceof HTMLInputElement && element.type === 'radio';
}
