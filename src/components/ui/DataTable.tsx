import React, { useLayoutEffect, useRef } from 'react';

/**
 * A normal table on wide screens. On phones the CSS class `data-table` turns each
 * row into a card; every cell gets its column name as a label, read from the header.
 */
export const DataTable: React.FC<React.TableHTMLAttributes<HTMLTableElement>> = ({ className = '', children, ...rest }) => {
  const ref = useRef<HTMLTableElement>(null);

  useLayoutEffect(() => {
    const table = ref.current;
    if (!table?.tHead) return;
    const labels = Array.from(table.tHead.rows[0]?.cells || []).map(c => (c.textContent || '').trim());
    for (const body of Array.from(table.tBodies)) {
      for (const row of Array.from(body.rows)) {
        Array.from(row.cells).forEach((cell, i) => {
          if (cell.colSpan > 1) return;
          const label = labels[i] || '';
          cell.dataset.label = label;
          if (/supplier|party|details|action$|actions$|full name/i.test(label)) cell.dataset.wide = '';
        });
      }
    }
  });

  return (
    <table ref={ref} className={`data-table ${className}`} {...rest}>
      {children}
    </table>
  );
};
