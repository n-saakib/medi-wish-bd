// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { Alert } from '../src/shell/Alert';

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

let root: Root | null = null;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function render(props: React.ComponentProps<typeof Alert>): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Alert, props)));
  return container.querySelector<HTMLElement>('.alert')!;
}

/** The first path of each icon in `Icon.tsx`, enough to tell them apart. */
const iconPaths = { info: 'M12 11v6M12 7.5h.01', check: 'm5 12 5 5 9-10', alert: 'M12 10v4M12 17h.01', clock: 'M12 7v5l3 2' };
const iconOf = (alert: HTMLElement) => Object.entries(iconPaths)
  .find(([, d]) => alert.querySelector(`svg path[d="${d}"]`))?.[0];

describe('Alert', () => {
  it.each([
    ['info', 'status', 'info'],
    ['success', 'status', 'check'],
    ['warn', 'status', 'alert'],
    ['danger', 'alert', 'alert'],
  ] as const)('shows the %s tone with role %s and its %s icon', async (tone, role, icon) => {
    const alert = await render({ tone, children: 'Synthetic message' });
    expect([alert.className, alert.getAttribute('role'), iconOf(alert), alert.textContent])
      .toEqual([`alert alert-${tone}`, role, icon, 'Synthetic message']);
    expect(alert.hasAttribute('tabindex')).toBe(false);
  });

  it('announces an urgent non-danger alert assertively and uses the icon override', async () => {
    const alert = await render({ tone: 'warn', icon: 'clock', urgent: true, children: 'Wait' });
    expect([alert.getAttribute('role'), iconOf(alert)]).toEqual(['alert', 'clock']);
  });

  it('takes focus when shown with focusOnShow', async () => {
    const alert = await render({ tone: 'danger', focusOnShow: true, children: 'Failed' });
    expect(alert.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(alert);
  });
});
