import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Coins } from 'lucide-react';
import { api } from '../../../api/client';
import { getCurrencySymbol } from '../../../utils/currency';
import type { PsiCost } from '../model';

/**
 * The material cost the PSI accounting counts for this job. `~` marks an
 * estimate (not printed yet, or printing), as upstream's archive card does.
 */
export function PsiCostChip({ cost }: { cost: PsiCost }) {
  const { t } = useTranslation();
  // Same query key as upstream's pages: served from the shared cache.
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });
  const currency = getCurrencySymbol(settings?.currency || 'USD');
  const title = cost.estimate
    ? t('psi.cost.estimate')
    : cost.runs > 0
      ? t('psi.cost.runs', { count: cost.runs })
      : t('psi.cost.actual');
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-bambu-dark-tertiary bg-bambu-dark-tertiary/50 px-2 py-0.5 text-[11px] font-medium leading-4 text-bambu-gray-light"
      title={title}
      data-testid="psi-cost"
    >
      <Coins className="h-3 w-3 shrink-0" />
      {cost.estimate && '~'}
      {currency}
      {cost.amount.toFixed(2)}
    </span>
  );
}
