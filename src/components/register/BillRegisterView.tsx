import React, { useState, useMemo, useEffect } from 'react';
import {
  FileSpreadsheet,
  Filter,
  ArrowUpDown,
  Calendar,
  X,
  RotateCcw,
  Check,
  User,
  Layers,
  Sparkles,
  IndianRupee,
  Clock,
  AlertOctagon,
  ChevronRight,
} from 'lucide-react';
import { PageHeader } from '../ui/PageHeader';
import { DataTable } from '../ui/DataTable';
import { BillCardList, isRejected } from '../ui/BillCard';
import { useMedia, WIDE } from '../ui/useMedia';
import { formatLakh } from '../ui/BarList';
import {
  BillRegisterItem,
  DfrUser,
  DfrLabel,
  AgeBand,
  matchesAgeBand,
  ProcessStage,
  STAGE_DISPLAY_NAMES,
  isTallyExported,
  isBillHeldByUser,
  isDeletedBill,
} from '../../types/dfr';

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

interface BillRegisterViewProps {
  bills: BillRegisterItem[];
  users: DfrUser[];
  labels: DfrLabel[];
  searchQuery: string;
  onSelectBill: (bill: BillRegisterItem) => void;
  initialLabelFilter?: string;
  initialHolderFilter?: string;
  initialStageFilter?: string;
  initialBandFilter?: string;
  filterNonce?: number;
}

type DateFilterPreset =
  | 'ALL'
  | 'TODAY'
  | 'YESTERDAY'
  | 'LAST_7_DAYS'
  | 'LAST_30_DAYS'
  | 'THIS_MONTH'
  | 'LAST_MONTH'
  | 'CUSTOM';

export const BillRegisterView: React.FC<BillRegisterViewProps> = ({
  bills,
  users,
  labels,
  searchQuery,
  onSelectBill,
  initialLabelFilter,
  initialHolderFilter,
  initialStageFilter,
  initialBandFilter,
  filterNonce,
}) => {
  const showCards = !useMedia(WIDE);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Filter States
  const [holderFilter, setHolderFilter] = useState<string>(initialHolderFilter || 'ALL');
  const [stageFilter, setStageFilter] = useState<string>(initialStageFilter || 'ALL');
  const [bandFilter, setBandFilter] = useState<string>(initialBandFilter || 'ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [selectedLabelId, setSelectedLabelId] = useState<string>(initialLabelFilter || 'ALL');

  useEffect(() => {
    if (filterNonce !== undefined && filterNonce > 0) {
      setHolderFilter(initialHolderFilter || 'ALL');
      setStageFilter(initialStageFilter || 'ALL');
      setBandFilter(initialBandFilter || 'ALL');
      setSelectedLabelId(initialLabelFilter || 'ALL');
    } else {
      if (initialLabelFilter) setSelectedLabelId(initialLabelFilter);
      if (initialHolderFilter) setHolderFilter(initialHolderFilter);
      if (initialStageFilter) setStageFilter(initialStageFilter);
      if (initialBandFilter) setBandFilter(initialBandFilter);
    }
  }, [filterNonce, initialLabelFilter, initialHolderFilter, initialStageFilter, initialBandFilter]);

  // Date Filter States (Based strictly on BR Date / Inward Date)
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('ALL');
  const [customFromDate, setCustomFromDate] = useState<string>('');
  const [customToDate, setCustomToDate] = useState<string>('');
  const [appliedCustomFrom, setAppliedCustomFrom] = useState<string>('');
  const [appliedCustomTo, setAppliedCustomTo] = useState<string>('');

  // Sorting
  const [sortField, setSortField] = useState<keyof BillRegisterItem>('header_id');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  // Unique Categories extracted from active dataset
  const uniqueCategories = useMemo(() => {
    const set = new Set<string>();
    bills.forEach(b => {
      if (b.category) set.add(b.category);
    });
    return Array.from(set).sort();
  }, [bills]);

  // Date range calculator for BR Date & Inward Date (Dynamic Real-Time & Format Tolerant)
  const isWithinDateFilter = (bill: BillRegisterItem): boolean => {
    if (datePreset === 'ALL') return true;

    const formatDate = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    const normalizeDateStr = (raw?: string): string => {
      if (!raw) return '';
      let str = raw.trim();
      if (str.includes('T')) str = str.split('T')[0];
      if (str.includes('/')) {
        const parts = str.split('/');
        if (parts.length === 3) {
          const [d, m, y] = parts;
          return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
        }
      }
      const parts = str.split('-');
      if (parts.length === 3) {
        const [y, m, d] = parts;
        return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
      }
      const parsed = new Date(str);
      if (!isNaN(parsed.getTime())) return formatDate(parsed);
      return str;
    };

    const now = new Date();
    const todayStr = formatDate(now);
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const yesterdayStr = formatDate(yesterday);

    const brDateIso = normalizeDateStr(bill.br_date);
    const billDateIso = normalizeDateStr(bill.bill_date);

    // Check match against today or yesterday
    if (datePreset === 'TODAY') {
      return brDateIso === todayStr || billDateIso === todayStr;
    }

    if (datePreset === 'YESTERDAY') {
      return brDateIso === yesterdayStr || billDateIso === yesterdayStr;
    }

    if (datePreset === 'LAST_7_DAYS') {
      const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const cutoffStr = formatDate(cutoff);
      return (
        (brDateIso >= cutoffStr && brDateIso <= todayStr) ||
        (billDateIso >= cutoffStr && billDateIso <= todayStr)
      );
    }

    if (datePreset === 'LAST_30_DAYS') {
      const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const cutoffStr = formatDate(cutoff);
      return (
        (brDateIso >= cutoffStr && brDateIso <= todayStr) ||
        (billDateIso >= cutoffStr && billDateIso <= todayStr)
      );
    }

    if (datePreset === 'THIS_MONTH') {
      const checkStr = brDateIso || billDateIso;
      if (!checkStr) return false;
      const [y, m] = checkStr.split('-').map(Number);
      return y === now.getFullYear() && m === (now.getMonth() + 1);
    }

    if (datePreset === 'LAST_MONTH') {
      const checkStr = brDateIso || billDateIso;
      if (!checkStr) return false;
      const [y, m] = checkStr.split('-').map(Number);
      const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      return y === lastMonth.getFullYear() && m === (lastMonth.getMonth() + 1);
    }

    if (datePreset === 'CUSTOM') {
      const checkIso = brDateIso || billDateIso;
      if (appliedCustomFrom && checkIso < appliedCustomFrom) return false;
      if (appliedCustomTo && checkIso > appliedCustomTo) return false;
      return true;
    }

    return true;
  };

  const handleApplyCustomDate = () => {
    setAppliedCustomFrom(customFromDate);
    setAppliedCustomTo(customToDate);
  };

  const clearFilters = () => {
    setHolderFilter('ALL');
    setStageFilter('ALL');
    setBandFilter('ALL');
    setStatusFilter('ALL');
    setCategoryFilter('ALL');
    setSelectedLabelId('ALL');
    setDatePreset('ALL');
    setCustomFromDate('');
    setCustomToDate('');
    setAppliedCustomFrom('');
    setAppliedCustomTo('');
  };

  const hasActiveFilters =
    holderFilter !== 'ALL' ||
    stageFilter !== 'ALL' ||
    bandFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    categoryFilter !== 'ALL' ||
    selectedLabelId !== 'ALL' ||
    datePreset !== 'ALL';

  const fieldFilterCount = [holderFilter, stageFilter, bandFilter, statusFilter, categoryFilter, selectedLabelId].filter(
    v => v !== 'ALL'
  ).length;

  const filteredBills = useMemo(() => {
    return bills.filter(b => {
      // 0. Exclude all deleted / cancelled bills
      if (isDeletedBill(b)) return false;

      // 1. Exclude all exported / paid / closed bills from Master Bill Register
      if (isTallyExported(b)) return false;

      // 2. Date Filter (BR Date / Inward Date)
      if (!isWithinDateFilter(b)) return false;

      // 3. Current Holder Dropdown Filter (Exact 100% Parity with Leaderboard)
      if (holderFilter !== 'ALL') {
        const u = users.find(
          x =>
            x.id === holderFilter ||
            x.username?.toLowerCase() === holderFilter.toLowerCase() ||
            x.full_name?.toUpperCase() === holderFilter.toUpperCase()
        );
        if (u) {
          if (!isBillHeldByUser(b, u)) return false;
        } else if (
          b.current_holder_id !== holderFilter &&
          b.current_holder_name?.toUpperCase() !== holderFilter.toUpperCase()
        ) {
          return false;
        }
      }

      // 4. Current Stage Filter
      if (stageFilter !== 'ALL') {
        if (stageFilter === 'ACCOUNTS') {
          if (b.current_stage !== 'ACCOUNTS' && b.current_stage !== 'TALLY') return false;
        } else if (b.current_stage !== stageFilter) {
          return false;
        }
      }
      if (!matchesAgeBand(b.age_band, bandFilter)) return false;
      if (statusFilter !== 'ALL' && b.bill_status !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && b.category !== categoryFilter) return false;
      if (selectedLabelId !== 'ALL') {
        const hasLabel = b.labels.some(l => l.id === selectedLabelId);
        if (!hasLabel) return false;
      }

      // Search Query: Header ID, BR No, Bill No, Party / Supplier
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchHeader = b.header_id.toString().includes(q);
        const matchBr = b.br_no.toLowerCase().includes(q);
        const matchBillNo = b.bill_no.toLowerCase().includes(q);
        const matchSupplier = b.supplier.toLowerCase().includes(q);
        const matchCategory = b.category.toLowerCase().includes(q);
        const matchTag = b.labels.some(l => l.name.toLowerCase().includes(q));

        if (!matchHeader && !matchBr && !matchBillNo && !matchSupplier && !matchCategory && !matchTag) {
          return false;
        }
      }

      return true;
    });
  }, [
    bills,
    holderFilter,
    stageFilter,
    bandFilter,
    statusFilter,
    categoryFilter,
    selectedLabelId,
    datePreset,
    appliedCustomFrom,
    appliedCustomTo,
    searchQuery,
    users,
  ]);

  const sortedBills = useMemo(() => {
    return [...filteredBills].sort((a, b) => {
      let valA = a[sortField];
      let valB = b[sortField];
      if (typeof valA === 'string') valA = (valA as string).toLowerCase();
      if (typeof valB === 'string') valB = (valB as string).toLowerCase();

      if (valA! < valB!) return sortAsc ? -1 : 1;
      if (valA! > valB!) return sortAsc ? 1 : -1;
      return 0;
    });
  }, [filteredBills, sortField, sortAsc]);

  const handleSort = (field: keyof BillRegisterItem) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  // Summary Metrics for filtered view
  const totalFilteredAmount = useMemo(() => {
    return filteredBills.reduce((sum, b) => sum + b.amount, 0);
  }, [filteredBills]);

  const criticalFilteredCount = useMemo(() => {
    return filteredBills.filter(b => b.age_band === 'A-10').length;
  }, [filteredBills]);

  const avgAgeDays = useMemo(() => {
    if (filteredBills.length === 0) return 0;
    const total = filteredBills.reduce((sum, b) => sum + b.age_days, 0);
    return Math.round(total / filteredBills.length);
  }, [filteredBills]);

  const ageBandColors: Record<AgeBand, string> = {
    NORMAL: 'bg-emerald-50 text-emerald-700 border-emerald-300 font-bold',
    'A-3': 'bg-yellow-50 text-yellow-800 border-yellow-300 font-bold',
    'A-5': 'bg-amber-50 text-amber-800 border-amber-300 font-extrabold',
    'A-10': 'bg-red-50 text-red-700 border-red-300 font-black',
  };

  const stageBadgeColors: Record<ProcessStage, string> = {
    BILL_INWARD: 'bg-slate-100 text-slate-700 border-slate-300',
    IAD: 'bg-sky-50 text-sky-700 border-sky-200',
    AO: 'bg-blue-50 text-blue-700 border-blue-200',
    JMD: 'bg-purple-50 text-purple-700 border-purple-200',
    ACCOUNTS: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    TALLY: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    FILING: 'bg-teal-50 text-teal-700 border-teal-200',
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Bill Register"
        stats={[
          { label: 'Bills', value: sortedBills.length },
          { label: 'Total value', value: formatLakh(totalFilteredAmount) },
          { label: 'Average age', value: `${avgAgeDays} days` },
          { label: '10 days or more', value: criticalFilteredCount, tone: criticalFilteredCount > 0 ? 'red' : 'default' },
        ]}
      />

      <div className="space-y-3 md:panel md:p-4">
        <div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setFiltersOpen(true)}
              className={`flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl border px-3 text-sm font-semibold md:hidden ${
                fieldFilterCount > 0 ? 'border-sky-300 bg-sky-50 text-sky-800' : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <Filter className="h-4 w-4" />
              Filter{fieldFilterCount > 0 ? ` (${fieldFilterCount})` : ''}
            </button>
            <div className="scrollbar-none -mr-3 flex items-center gap-1.5 overflow-x-auto pr-3 md:mr-0 md:flex-wrap md:pr-0">
              {(
                [
                  { id: 'ALL', label: 'All Dates' },
                  { id: 'TODAY', label: 'Today' },
                  { id: 'YESTERDAY', label: 'Yesterday' },
                  { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
                  { id: 'LAST_30_DAYS', label: 'Last 30 Days' },
                  { id: 'THIS_MONTH', label: 'This Month' },
                  { id: 'LAST_MONTH', label: 'Last Month' },
                  { id: 'CUSTOM', label: 'Custom Range' },
                ] as const
              ).map(preset => (
                <button
                  key={preset.id}
                  onClick={() => setDatePreset(preset.id)}
                  className={`min-h-[40px] shrink-0 rounded-xl border px-3 text-sm font-medium transition ${
                    datePreset === preset.id
                      ? 'border-sky-700 bg-sky-700 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Custom Date Range Inputs */}
          {datePreset === 'CUSTOM' && (
            <div className="flex flex-wrap items-center gap-3 mt-3 pt-3 border-t border-slate-100 bg-slate-50 p-3 rounded-2xl">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">From:</span>
                <input
                  type="date"
                  value={customFromDate}
                  onChange={e => setCustomFromDate(e.target.value)}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-slate-900 focus:outline-none focus:border-sky-500 font-mono"
                />
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">To:</span>
                <input
                  type="date"
                  value={customToDate}
                  onChange={e => setCustomToDate(e.target.value)}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-slate-900 focus:outline-none focus:border-sky-500 font-mono"
                />
              </div>

              <button
                onClick={handleApplyCustomDate}
                className="px-3.5 py-1 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl transition flex items-center gap-1 shadow-2xs cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" /> Apply
              </button>
            </div>
          )}
        </div>

        <div
          className={filtersOpen ? 'modal-overlay z-50 md:static md:block md:bg-transparent md:p-0' : 'hidden md:block'}
          onClick={() => setFiltersOpen(false)}
        >
        <div
          onClick={e => e.stopPropagation()}
          className="grid grid-cols-2 gap-3 bg-white p-4 pb-[calc(16px+env(safe-area-inset-bottom))] md:grid-cols-3 md:p-0 3xl:grid-cols-6"
        >
          <div className="col-span-full flex items-center justify-between md:hidden">
            <h2 className="text-lg font-semibold">Filter bills</h2>
            <button onClick={() => setFiltersOpen(false)} aria-label="Close filters" className="flex h-11 w-11 items-center justify-center text-slate-500">
              <X className="h-5 w-5" />
            </button>
          </div>
          {/* Category */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Category (ERP)</label>
            <select
              value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              <option value="ALL">All Categories</option>
              {uniqueCategories.map(cat => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Current Holder */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Current Holder</label>
            <select
              value={holderFilter}
              onChange={e => setHolderFilter(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              <option value="ALL">All Holders</option>
              {users
                .filter(u => u.id !== 'user-000' && u.id !== 'user-006' && u.id !== 'user-008' && u.id !== 'user-009' && u.id !== 'user-010')
                .map(u => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
            </select>
          </div>

          {/* Current Stage */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Current Stage</label>
            <select
              value={stageFilter}
              onChange={e => setStageFilter(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              <option value="ALL">All Stages</option>
              {(
                [
                  'BILL_INWARD',
                  'IAD',
                  'AO',
                  'JMD',
                  'ACCOUNTS',
                ] as ProcessStage[]
              ).map(st => (
                <option key={st} value={st}>
                  {STAGE_DISPLAY_NAMES[st]}
                </option>
              ))}
            </select>
          </div>

          {/* Ageing Band */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Ageing Band</label>
            <select
              value={bandFilter}
              onChange={e => setBandFilter(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              <option value="ALL">All Bands</option>
              <option value="NORMAL">Normal (0-2d)</option>
              <option value="A-3">A-3 (3+ days)</option>
              <option value="A-5">A-5 (5+ days)</option>
              <option value="A-10">A-10 (≥10d)</option>
            </select>
          </div>

          {/* Bill Status */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Status (ERP)</label>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="Active">Active</option>
              <option value="OPEN">OPEN</option>
              <option value="PAID">PAID</option>
            </select>
          </div>

          {/* Multi-Label Tag */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Custom Labels</label>
            <select
              value={selectedLabelId}
              onChange={e => setSelectedLabelId(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              <option value="ALL">All Labels</option>
              {labels.map(l => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-full flex gap-2 md:hidden">
            <button onClick={clearFilters} className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700">
              Clear
            </button>
            <button onClick={() => setFiltersOpen(false)} className="btn-primary flex-1">
              Show {sortedBills.length} bills
            </button>
          </div>
        </div>
        </div>
        {hasActiveFilters && (
          <button onClick={clearFilters} className="flex min-h-[36px] items-center gap-1.5 text-sm font-semibold text-red-600">
            <RotateCcw className="h-3.5 w-3.5" /> Clear all filters
          </button>
        )}
      </div>

      {showCards ? (
        sortedBills.length === 0 ? (
          <p className="panel p-8 text-center text-sm text-slate-500">No bills match this search and filter.</p>
        ) : (
          <BillCardList bills={sortedBills} onSelect={onSelectBill} className="md:grid-cols-2" />
        )
      ) : (
      <div className="panel overflow-hidden">
        <div className="max-h-[calc(100dvh-150px)] overflow-auto">
          <DataTable className="w-full min-w-[1440px] border-collapse text-left text-xs">
            <thead className="bg-slate-100/95 text-slate-600 uppercase tracking-wider font-extrabold text-[11px] border-b border-slate-200 sticky top-0 z-10 backdrop-blur">
              <tr>
                {/* 1. Header ID */}
                <th
                  onClick={() => handleSort('header_id')}
                  className="py-4 px-4 w-24 min-w-[90px] cursor-pointer hover:text-slate-900 transition"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Header ID</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>

                {/* 2. BR No */}
                <th
                  onClick={() => handleSort('br_no')}
                  className="py-4 px-4 w-28 min-w-[110px] cursor-pointer hover:text-slate-900 transition"
                >
                  <div className="flex items-center gap-1.5">
                    <span>BR No</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>

                {/* 3. BR Date */}
                <th
                  onClick={() => handleSort('br_date')}
                  className="py-4 px-4 w-28 min-w-[110px] cursor-pointer hover:text-slate-900 transition"
                >
                  <div className="flex items-center gap-1.5">
                    <span>BR Date</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>

                {/* 4. Bill No */}
                <th className="py-4 px-4 w-28 min-w-[110px]">Bill No</th>

                {/* 5. Bill Date */}
                <th className="py-4 px-4 w-28 min-w-[110px]">Bill Date</th>

                {/* 6. Party / Supplier */}
                <th
                  onClick={() => handleSort('supplier')}
                  className="py-4 px-4 min-w-[200px] cursor-pointer hover:text-slate-900 transition"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Party / Supplier</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>

                {/* 7. Amount */}
                <th
                  onClick={() => handleSort('amount')}
                  className="py-4 px-4 w-32 min-w-[120px] cursor-pointer hover:text-slate-900 transition"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Amount</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>

                {/* 8. Category */}
                <th className="py-4 px-4 w-28 min-w-[110px]">Category</th>

                {/* 9. Current Holder */}
                <th className="py-4 px-4 w-36 min-w-[140px]">Current Holder</th>

                {/* 10. Current Stage */}
                <th className="py-4 px-4 w-32 min-w-[120px]">Current Stage</th>

                {/* 11. Age */}
                <th
                  onClick={() => handleSort('age_days')}
                  className="py-4 px-4 w-20 min-w-[80px] cursor-pointer hover:text-slate-900 transition"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Age</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>

                {/* 12. Ageing */}
                <th className="py-4 px-4 w-24 min-w-[90px]">Ageing</th>

                {/* 13. Status */}
                <th className="py-4 px-4 w-28 min-w-[110px]">Status</th>

                {/* 14. Labels */}
                <th className="py-4 px-4 w-36 min-w-[130px]">Labels</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800 bg-white">
              {sortedBills.length === 0 ? (
                <tr>
                  <td colSpan={14} className="py-16 text-center text-slate-500">
                    <p className="text-sm font-semibold">No bill records match your current search and filter selection.</p>
                    <button
                      onClick={clearFilters}
                      className="mt-3 px-4 py-1.5 bg-sky-50 text-sky-600 hover:bg-sky-100 rounded-xl text-xs font-bold transition"
                    >
                      Clear Filters
                    </button>
                  </td>
                </tr>
              ) : (
                sortedBills.map((b, idx) => (
                  <tr
                    key={b.header_id}
                    onClick={() => onSelectBill(b)}
                    className={`hover:bg-sky-50/70 transition cursor-pointer group ${
                      idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/40'
                    }`}
                  >
                    {/* 1. Header ID */}
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-500 whitespace-nowrap">
                      #{b.header_id}
                    </td>

                    {/* 2. BR No */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="font-extrabold text-sky-700 bg-sky-50 border border-sky-200/80 px-2 py-0.5 rounded-lg group-hover:bg-sky-100 transition">
                        {b.br_no}
                      </span>
                    </td>

                    {/* 3. BR Date */}
                    <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap font-mono text-[11px]">
                      {formatDateOnly(b.br_date)}
                    </td>

                    {/* 4. Bill No */}
                    <td className="py-3.5 px-4 text-slate-700 font-mono text-[11px] whitespace-nowrap font-bold">
                      {b.bill_no}
                    </td>

                    {/* 5. Bill Date */}
                    <td className="py-3.5 px-4 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                      {formatDateOnly(b.bill_date)}
                    </td>

                    {/* 6. Party / Supplier */}
                    <td className="py-3.5 px-4 font-bold text-slate-900 whitespace-nowrap">
                      {b.supplier}
                    </td>

                    {/* 7. Amount */}
                    <td className="py-3.5 px-4 font-black text-slate-900 whitespace-nowrap">
                      ₹{b.amount.toLocaleString('en-IN')}
                    </td>

                    {/* 8. Category */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="inline-flex items-center justify-center whitespace-nowrap px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-bold text-[11px] border border-slate-200 shadow-2xs leading-normal">
                        {b.category}
                      </span>
                    </td>

                    {/* 9. Current Holder */}
                    <td className="py-3.5 px-4 font-extrabold text-sky-800 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <div className="w-5 h-5 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center text-[11px] font-black border border-sky-200">
                          {b.current_holder_name.charAt(0)}
                        </div>
                        <span>{b.current_holder_name}</span>
                      </div>
                    </td>

                    {/* 10. Current Stage */}
                    <td className="py-3.5 px-4 whitespace-nowrap font-semibold">
                      <span
                        className={`px-2.5 py-1 rounded-lg text-[11px] border font-bold ${
                          stageBadgeColors[b.current_stage] || 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {STAGE_DISPLAY_NAMES[b.current_stage] || b.current_stage}
                      </span>
                    </td>

                    {/* 11. Age */}
                    <td className="py-3.5 px-4 whitespace-nowrap font-mono font-bold text-slate-700">
                      {b.tally_status?.toUpperCase() === 'EXPORTED' || b.tally_status?.toUpperCase() === 'POSTED' || b.dfr_status === 'TALLY_DONE' || b.bill_status === 'PAID'
                        ? '—'
                        : `${b.age_days}d`}
                    </td>

                    {/* 12. Ageing (A-3 / A-5 / A-10 inside Ageing) */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {b.tally_status?.toUpperCase() === 'EXPORTED' || b.tally_status?.toUpperCase() === 'POSTED' || b.dfr_status === 'TALLY_DONE' || b.bill_status === 'PAID' ? (
                        <span className="px-2.5 py-1 rounded-lg text-[11px] bg-slate-100 text-slate-500 border border-slate-200">
                          —
                        </span>
                      ) : (
                        <span
                          className={`px-2.5 py-1 rounded-lg text-[11px] border shadow-2xs ${
                            ageBandColors[b.age_band]
                          }`}
                        >
                          {b.age_band}
                        </span>
                      )}
                    </td>

                    {/* 13. Status */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {b.bill_status === 'PAID' ? (
                        <span className="text-[11px] font-extrabold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2.5 py-1 rounded-lg">
                          PAID
                        </span>
                      ) : isRejected(b) ? (
                        <span className="text-[11px] font-extrabold text-red-700 bg-red-100 border border-red-300 px-2.5 py-1 rounded-lg">
                          REJECTED
                        </span>
                      ) : b.tally_status === 'EXPORTED' || b.tally_status === 'POSTED' ? (
                        <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded-lg">
                          Tally Exported
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 font-semibold">
                          {b.bill_status}
                        </span>
                      )}
                    </td>

                    {/* 14. Labels */}
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap gap-1 max-w-[150px]">
                        {b.labels.length === 0 ? (
                          <span className="text-[11px] text-slate-400 italic">—</span>
                        ) : (
                          b.labels.map(l => (
                            <button
                              key={l.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedLabelId(l.id);
                              }}
                              className="text-[11px] font-bold px-2.5 py-0.5 rounded-full text-white shadow-2xs hover:scale-105 transition transform cursor-pointer"
                              style={{ backgroundColor: l.color }}
                              title={`Filter bills by "${l.name}"`}
                            >
                              {l.name}
                            </button>
                          ))
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </div>
      </div>
      )}
    </div>
  );
};
