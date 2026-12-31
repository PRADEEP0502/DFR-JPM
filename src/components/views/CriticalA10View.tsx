import { PageHeader } from '../ui/PageHeader';
import { BarList, formatLakh } from '../ui/BarList';
import { BillCardList } from '../ui/BillCard';
import React, { useState } from 'react';
import {
  AlertOctagon,
  ShieldAlert,
  CheckCircle2,
  User,
  Clock,
  IndianRupee,
  ChevronRight,
  TrendingUp,
  BarChart3,
  Users,
  Search,
  Tag,
  Building2,
  Calendar,
  Layers,
  Filter,
} from 'lucide-react';
import { BillRegisterItem, DfrAlert, DfrUser, STAGE_DISPLAY_NAMES, isDeletedBill } from '../../types/dfr';

const formatDateOnly = (dateStr?: string | null): string => {
  if (!dateStr) return '—';
  let str = dateStr.trim();
  if (str.includes('T')) str = str.split('T')[0];
  if (str.includes('/')) {
    const parts = str.split('/');
    if (parts.length === 3) {
      const [p1, p2, p3] = parts;
      if (p3.length === 4) {
        return `${p1.padStart(2, '0')}/${p2.padStart(2, '0')}/${p3}`;
      } else if (p1.length === 4) {
        return `${p3.padStart(2, '0')}/${p2.padStart(2, '0')}/${p1}`;
      }
    }
  }
  const parts = str.split('-');
  if (parts.length === 3) {
    const [y, m, d] = parts;
    return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
  }
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  }
  return dateStr;
};

interface CriticalA10ViewProps {
  bills: BillRegisterItem[];
  alerts: DfrAlert[];
  currentUser: DfrUser;
  onSelectBill: (bill: BillRegisterItem) => void;
  onAcknowledgeAlert: (alertId: number) => void;
}

export const CriticalA10View: React.FC<CriticalA10ViewProps> = ({
  bills,
  alerts,
  onSelectBill,
  onAcknowledgeAlert,
}) => {
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  // Strict Rule: Active pending bills
  const activeBills = bills.filter(
    b =>
      !isDeletedBill(b) &&
      b.bill_status !== 'PAID' &&
      b.bill_status !== 'CLOSED' &&
      b.dfr_status !== 'PAID'
  );

  const a3Threshold = activeBills.filter(b => b.age_days >= 3);
  const a5Threshold = activeBills.filter(b => b.age_days >= 5);
  const a10Bills = activeBills.filter(b => b.age_band === 'A-10');
  
  const criticalAmount = a10Bills.reduce((sum, b) => sum + b.amount, 0);

  // Group Critical Bills by Category (All Categories)
  const categoryBreakdown: Record<string, { count: number; amount: number }> = {};
  a10Bills.forEach(b => {
    const cat = (b.category || 'GENERAL').trim().toUpperCase();
    if (!categoryBreakdown[cat]) {
      categoryBreakdown[cat] = { count: 0, amount: 0 };
    }
    categoryBreakdown[cat].count += 1;
    categoryBreakdown[cat].amount += b.amount;
  });

  const sortedCategories = Object.keys(categoryBreakdown).sort(
    (a, b) => categoryBreakdown[b].count - categoryBreakdown[a].count
  );
  const maxCategoryCount = Math.max(...Object.values(categoryBreakdown).map(c => c.count), 1);

  // Group Critical Bills by Current Holder
  const holderBreakdown: Record<string, { count: number; amount: number }> = {};
  a10Bills.forEach(b => {
    const holder = b.current_holder_name || 'Unassigned';
    if (!holderBreakdown[holder]) {
      holderBreakdown[holder] = { count: 0, amount: 0 };
    }
    holderBreakdown[holder].count += 1;
    holderBreakdown[holder].amount += b.amount;
  });

  const sortedHolders = Object.keys(holderBreakdown).sort(
    (a, b) => holderBreakdown[b].count - holderBreakdown[a].count
  );
  const maxHolderCount = Math.max(...Object.values(holderBreakdown).map(h => h.count), 1);

  // Filtered Critical Bills by Search and Category
  const filteredCriticalBills = a10Bills.filter(b => {
    const catMatch =
      selectedCategory === 'ALL' ||
      (b.category || '').trim().toUpperCase() === selectedCategory;

    if (!catMatch) return false;

    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase();
    return (
      b.br_no.toLowerCase().includes(q) ||
      b.supplier.toLowerCase().includes(q) ||
      b.current_holder_name?.toLowerCase().includes(q) ||
      b.category.toLowerCase().includes(q) ||
      b.header_id.toString().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Critical (A-10)"
        subtitle="Bills that have waited 10 days or more since the BR date."
        stats={[
          { label: 'Critical bills', value: a10Bills.length, tone: 'red' },
          { label: 'Total value', value: formatLakh(criticalAmount), tone: 'red' },
        ]}
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="panel p-4">
          <h2 className="mb-2 px-2.5 text-base font-semibold">By current holder</h2>
          <BarList items={sortedHolders.map(h => ({ key: h, label: h, ...holderBreakdown[h] }))} color="#dc2626" />
        </section>
        <section className="panel hidden p-4 md:block">
          <h2 className="mb-2 px-2.5 text-base font-semibold">By category</h2>
          <BarList
            items={sortedCategories.map(c => ({ key: c, label: c, ...categoryBreakdown[c] }))}
            color="#dc2626"
            selectedKey={selectedCategory}
            onSelect={c => setSelectedCategory(selectedCategory === c ? 'ALL' : c)}
          />
        </section>
      </div>

      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold">Bills ({filteredCriticalBills.length})</h2>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchFilter}
              onChange={e => setSearchFilter(e.target.value)}
              placeholder="Search BR No, supplier, category..."
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:border-rose-500"
            />
          </div>
        </div>

        {/* Interactive Category Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-2 scrollbar-none">
          <button
            onClick={() => setSelectedCategory('ALL')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition shrink-0 cursor-pointer ${
              selectedCategory === 'ALL'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All Categories ({a10Bills.length})
          </button>

          {sortedCategories.map(cat => {
            const count = categoryBreakdown[cat].count;
            const isSelected = selectedCategory === cat;
            return (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition shrink-0 flex items-center gap-1.5 cursor-pointer ${
                  isSelected
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200/80'
                }`}
              >
                <span>{cat}</span>
                <span
                  className={`text-[11px] px-1.5 py-0.2 rounded-md font-mono font-bold ${
                    isSelected ? 'bg-sky-700 text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {filteredCriticalBills.length === 0 ? (
          <p className="panel p-8 text-center text-sm text-slate-500">No critical bills match.</p>
        ) : (
          <BillCardList
            bills={[...filteredCriticalBills].sort((a, b) => b.age_days - a.age_days)}
            onSelect={onSelectBill}
            className="md:grid-cols-2 3xl:grid-cols-3"
          />
        )}
      </div>
    </div>
  );
};
