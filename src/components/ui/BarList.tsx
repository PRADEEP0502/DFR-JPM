import React from 'react';

export interface BarListItem {
  key: string;
  label: string;
  count: number;
  amount?: number;
  color?: string;
}

interface BarListProps {
  items: BarListItem[];
  color?: string;
  selectedKey?: string;
  onSelect?: (key: string) => void;
}

export const formatLakh = (n: number) => `₹${(n / 100000).toFixed(2)}L`;

export const BarList: React.FC<BarListProps> = ({ items, color = '#0369a1', selectedKey, onSelect }) => {
  const max = Math.max(...items.map(i => i.count), 1);
  return (
    <ul className="space-y-1">
      {items.map(i => (
        <li key={i.key}>
          <button
            type="button"
            disabled={!onSelect}
            onClick={() => onSelect?.(i.key)}
            className={`block w-full rounded-xl px-2.5 py-2 text-left transition enabled:hover:bg-slate-50 enabled:active:bg-slate-100 ${
              selectedKey === i.key ? 'bg-sky-50 ring-1 ring-sky-300' : ''
            }`}
          >
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate font-medium text-slate-700">{i.label}</span>
              <span className="shrink-0 tabular-nums">
                <strong className="font-semibold text-slate-900">{i.count}</strong>
                {i.amount !== undefined && <span className="ml-2 text-xs text-slate-500">{formatLakh(i.amount)}</span>}
              </span>
            </span>
            <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-slate-100">
              <span
                className="block h-full rounded-full"
                style={{ width: `${(i.count / max) * 100}%`, backgroundColor: i.color || color }}
              />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
};
