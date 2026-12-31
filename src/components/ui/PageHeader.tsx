import React from 'react';

export type Tone = 'default' | 'blue' | 'green' | 'amber' | 'red';

export interface Stat {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: Tone;
  onClick?: () => void;
}

const VALUE_TONE: Record<Tone, string> = {
  default: 'text-slate-900',
  blue: 'text-sky-700',
  green: 'text-emerald-700',
  amber: 'text-amber-700',
  red: 'text-red-600',
};

export const StatGrid: React.FC<{ stats: Stat[] }> = ({ stats }) => (
  <div
    className={`grid grid-cols-2 gap-2.5 sm:gap-3 ${
      stats.length >= 6 ? 'sm:grid-cols-3 xl:grid-cols-6' : stats.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-4'
    }`}
  >
    {stats.map((s, i) => {
      const Tag = s.onClick ? 'button' : 'div';
      // An odd last tile fills the row on phones instead of leaving a hole
      const fill = stats.length % 2 === 1 && i === stats.length - 1 ? 'col-span-2 sm:col-span-1' : '';
      return (
        <Tag
          key={s.label}
          onClick={s.onClick}
          className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-3.5 text-left ${fill} ${
            s.onClick ? 'transition hover:border-sky-300 active:bg-slate-50' : ''
          }`}
        >
          <span className="block truncate text-[11px] font-semibold uppercase tracking-wide text-slate-600">{s.label}</span>
          <span className={`mt-1 block truncate text-xl font-bold tracking-tight sm:text-2xl ${VALUE_TONE[s.tone || 'default']}`}>
            {s.value}
          </span>
          {s.hint && <span className="mt-0.5 block truncate text-xs text-slate-500">{s.hint}</span>}
        </Tag>
      );
    })}
  </div>
);

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  stats?: Stat[];
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, actions, stats }) => (
  <div className="flex flex-col gap-4">
    <div className={`${subtitle || actions ? 'flex' : 'hidden lg:flex'} flex-col gap-3 sm:flex-row sm:items-center sm:justify-between`}>
      <div className="min-w-0">
        {/* Phones already show the page name in the top bar */}
        <h1 className="page-title hidden lg:block">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500 lg:mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
    {stats && <StatGrid stats={stats} />}
  </div>
);
