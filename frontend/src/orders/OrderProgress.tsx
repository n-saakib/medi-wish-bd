import { useFormatter, useTranslations } from 'next-intl';
import { progressSteps, type OrderStatus } from '../lib/orders';

const stepKeys = ['placed', 'confirmed', 'ready', 'onTheWay', 'delivered'] as const;

/**
 * The customer's five-step tracker (Ticket 41 D21, design `order-detail.html`): Placed, Confirmed, Ready, On the way,
 * Delivered. Earlier steps are done and the status's step is current (`aria-current="step"`); each of those carries a
 * visually hidden "done" or "current" word, so state is not shown by colour alone. Nothing for a Cancelled or Returned
 * Order.
 */
export function OrderProgress({ status }: { status: OrderStatus }) {
  const t = useTranslations('orders.progress');
  const format = useFormatter();
  const states = progressSteps(status);
  if (!states) return null;
  return <section className="card card-pad" aria-label={t('label')}>
    {/* An explicit role: WebKit drops list semantics from a list styled `list-style: none`. */}
    <ol className="progress" role="list">
      {stepKeys.map((key, index) => {
        const state = states[index];
        return <li key={key} className={state === 'todo' ? 'progress-step' : `progress-step is-${state}`}
          aria-current={state === 'current' ? 'step' : undefined}>
          <span className="dot" aria-hidden="true">{state === 'done' ? '✓' : format.number(index + 1, { useGrouping: false })}</span>
          <span className="lbl">{t(key)}</span>
          {state !== 'todo' && <span className="sr-only">{t(state)}</span>}
        </li>;
      })}
    </ol>
  </section>;
}
