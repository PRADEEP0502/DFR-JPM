import React from 'react';
import { ChevronRight } from 'lucide-react';
import { AgeBand, BillRegisterItem, STAGE_DISPLAY_NAMES, isTallyExported } from '../../types/dfr';

const BAND: Record<AgeBand, string> = {
  NORMAL: 'bg-emerald-50 text-emerald-700',
  'A-3': 'bg-yellow-50 text-yellow-800',
  'A-5': 'bg-amber-100 text-amber-800',
  'A-10': 'bg-red-50 text-red-700',
};

export const isRejected = (b: BillRegisterItem) => (b.approval_status || '').toUpperCase() === 'REJECTED';

export const AgePill: React.FC<{ bill: BillRegisterItem }> = ({ bill }) =>
  isTallyExported(bill) ? (
    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
      {bill.filing_status === 'FILED' ? 'Filed' : 'In Tally'}
    </span>
  ) : (
    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${BAND[bill.age_band]}`}>
      {bill.age_days} {bill.age_days === 1 ? 'day' : 'days'}
    </span>
  );

export const BillCard: React.FC<{ bill: BillRegisterItem; onClick: () => void }> = ({ bill, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="block w-full rounded-2xl border border-slate-200 bg-white p-3.5 text-left transition hover:border-sky-300 active:bg-slate-50"
  >
    <span className="flex items-center justify-between gap-2">
      <span className="truncate text-sm font-semibold text-sky-700">{bill.br_no}</span>
      <span className="flex shrink-0 items-center gap-1.5">
        {isRejected(bill) && (
          <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">Rejected</span>
        )}
        <AgePill bill={bill} />
      </span>
    </span>
    <span className="mt-1.5 flex items-start justify-between gap-3">
      <span className="line-clamp-2 min-w-0 text-[15px] font-semibold leading-snug text-slate-900">{bill.supplier}</span>
      <span className="shrink-0 text-[15px] font-bold tabular-nums text-slate-900">
        ₹{bill.amount.toLocaleString('en-IN')}
      </span>
    </span>
    <span className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
      <span className="truncate">
        {STAGE_DISPLAY_NAMES[bill.current_stage] || bill.current_stage}
        {' · '}
        <span className="font-medium text-slate-700">{bill.current_holder_name}</span>
        {' · '}
        {bill.category}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
    </span>
    {bill.labels.length > 0 && (
      <span className="mt-2 flex flex-wrap gap-1">
        {bill.labels.map(l => (
          <span key={l.id} className="rounded-full px-2 py-0.5 text-[11px] font-medium text-white" style={{ backgroundColor: l.color }}>
            {l.name}
          </span>
        ))}
      </span>
    )}
  </button>
);

/** Cards in steps, so a long list stays fast on phones. */
export const BillCardList: React.FC<{
  bills: BillRegisterItem[];
  onSelect: (b: BillRegisterItem) => void;
  className?: string;
  step?: number;
}> = ({ bills, onSelect, className = '', step = 30 }) => {
  const [limit, setLimit] = React.useState(step);
  return (
    <div className="space-y-3">
      <div className={`grid grid-cols-1 gap-2.5 ${className}`}>
        {bills.slice(0, limit).map(b => (
          <BillCard key={b.header_id} bill={b} onClick={() => onSelect(b)} />
        ))}
      </div>
      {bills.length > limit && (
        <button
          onClick={() => setLimit(l => l + step)}
          className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white text-sm font-semibold text-sky-700 hover:bg-slate-50"
        >
          Show more ({bills.length - limit} left)
        </button>
      )}
    </div>
  );
};
