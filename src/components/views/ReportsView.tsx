import { PageHeader } from '../ui/PageHeader';
import { DataTable } from '../ui/DataTable';
import React, { useState } from 'react';
import { FileText, Download, Filter, CheckCircle2, Table } from 'lucide-react';
import { BillRegisterItem, DfrUser, STAGE_DISPLAY_NAMES, isDeletedBill } from '../../types/dfr';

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

interface ReportsViewProps {
  bills: BillRegisterItem[];
  users: DfrUser[];
}

export const ReportsView: React.FC<ReportsViewProps> = ({ bills }) => {
  const [reportType, setReportType] = useState<'ALL' | 'PENDING' | 'CRITICAL' | 'TALLY' | 'PAID'>(
    'ALL'
  );

  const getFilteredData = () => {
    const validBills = bills.filter(b => !isDeletedBill(b));
    switch (reportType) {
      case 'PENDING':
        return validBills.filter(
          b => b.bill_status !== 'PAID' && b.bill_status !== 'CLOSED' && b.dfr_status !== 'PAID'
        );
      case 'CRITICAL':
        return validBills.filter(
          b =>
            b.age_band === 'A-10' &&
            b.bill_status !== 'PAID' &&
            b.bill_status !== 'CLOSED' &&
            b.dfr_status !== 'PAID'
        );
      case 'TALLY':
        return validBills.filter(
          b =>
            b.tally_status !== 'EXPORTED' &&
            b.tally_status !== 'POSTED' &&
            b.bill_status !== 'PAID' &&
            b.bill_status !== 'CLOSED'
        );
      case 'PAID':
        return validBills.filter(b => b.bill_status === 'PAID' || b.dfr_status === 'PAID');
      default:
        return validBills;
    }
  };

  const data = getFilteredData();

  const handleDownloadCsv = () => {
    const headers = [
      'Header ID',
      'BR No',
      'BR Date',
      'Bill No',
      'Bill Date',
      'Supplier Party',
      'Category',
      'Amount',
      'Current Holder',
      'Current Stage',
      'Age (Days from BR Date)',
      'Ageing Band',
      'Approval Status',
      'Next Approver',
      'Tally Status',
      'Tally Exported Date',
      'Bill Status',
      'Rejected By',
      'Rejection Reason',
      'Multi-Labels',
    ];

    const rows = data.map(b => [
      b.header_id,
      `"${b.br_no}"`,
      `"${formatDateOnly(b.br_date)}"`,
      `"${b.bill_no}"`,
      `"${formatDateOnly(b.bill_date)}"`,
      `"${b.supplier.replace(/"/g, '""')}"`,
      `"${b.category}"`,
      b.amount,
      `"${b.current_holder_name}"`,
      `"${STAGE_DISPLAY_NAMES[b.current_stage] || b.current_stage}"`,
      b.age_days,
      b.age_band,
      `"${b.approval_status}"`,
      `"${b.next_approver || ''}"`,
      `"${b.tally_status || ''}"`,
      b.tally_exported_date ? `"${formatDateOnly(b.tally_exported_date)}"` : '',
      `"${b.bill_status}"`,
      `"${b.rejected_by || ''}"`,
      `"${b.rejection_reason || ''}"`,
      `"${b.labels.map(l => l.name).join(', ')}"`,
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `DFR_JPM_Report_${reportType}_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 max-w-full overflow-hidden">
      <PageHeader
        title="Reports / Export"
        subtitle="Choose which bills you need, then download them as a CSV file for Excel."
        actions={
          <button onClick={handleDownloadCsv} disabled={data.length === 0} className="btn-primary w-full sm:w-auto">
            <Download className="h-4 w-4" />
            Download CSV ({data.length} bills)
          </button>
        }
      />

      {/* Preset Selector */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4 text-slate-900">
        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
          Select Report Scope
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
          {[
            { id: 'ALL', label: 'Complete Register', desc: 'Every bill' },
            { id: 'PENDING', label: 'Active Pending', desc: 'Excludes paid' },
            { id: 'CRITICAL', label: 'Critical (A-10)', desc: 'Overdue ≥10 days' },
            { id: 'TALLY', label: 'Awaiting Tally', desc: 'Pending export' },
            { id: 'PAID', label: 'Completed Paid', desc: 'Historical archive' },
          ].map(p => (
            <button
              key={p.id}
              onClick={() => setReportType(p.id as any)}
              className={`p-3 rounded-xl border text-left transition ${
                reportType === p.id
                  ? 'bg-sky-50 border-sky-500 text-sky-900 shadow-2xs font-bold'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-300'
              }`}
            >
              <p className="font-bold text-xs text-slate-900">{p.label}</p>
              <span className="text-[11px] text-slate-500 mt-0.5 block">{p.desc}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Preview Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs text-slate-500 font-semibold bg-slate-50">
          <span>Preview: first {Math.min(10, data.length)} of {data.length} bills</span>
        </div>
        <div className="overflow-x-auto">
          <DataTable className="w-full text-left text-xs min-w-[850px]">
            <thead className="bg-slate-100/90 text-slate-700 uppercase tracking-wider font-bold border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">Header ID</th>
                <th className="py-3 px-4">BR No</th>
                <th className="py-3 px-4">Supplier Party</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Amount</th>
                <th className="py-3 px-4">Current Holder</th>
                <th className="py-3 px-4">Stage</th>
                <th className="py-3 px-4">Age (BR Date)</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {data.slice(0, 10).map(b => (
                <tr key={b.header_id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono font-bold text-slate-500 whitespace-nowrap">#{b.header_id}</td>
                  <td className="py-2.5 px-4 font-extrabold text-sky-600 whitespace-nowrap">{b.br_no}</td>
                  <td className="py-2.5 px-4 font-bold text-slate-900 whitespace-nowrap">{b.supplier}</td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <span className="inline-flex items-center justify-center whitespace-nowrap px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold text-[11px] border border-slate-200 leading-normal">
                      {b.category}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 font-bold text-slate-900 whitespace-nowrap">
                    ₹{b.amount.toLocaleString('en-IN')}
                  </td>
                  <td className="py-2.5 px-4 text-sky-700 font-bold whitespace-nowrap">{b.current_holder_name}</td>
                  <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                    {STAGE_DISPLAY_NAMES[b.current_stage] || b.current_stage}
                  </td>
                  <td className="py-2.5 px-4 text-amber-700 font-bold whitespace-nowrap">
                    {b.age_days}d ({b.age_band})
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 font-semibold whitespace-nowrap">{b.bill_status}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      </div>
    </div>
  );
};
