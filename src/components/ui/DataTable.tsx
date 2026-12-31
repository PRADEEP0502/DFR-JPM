import React, { useLayoutEffect, useRef } from 'react';
import { TABLET_UP, useMedia, WIDE } from './useMedia';

/**
 * A normal table on wide screens. On phones and tablets the CSS class `as-cards` turns each
 * row into a card (narrow tables stay tables on tablets, with `fitsTablet`); every cell gets its column name as a label, read from the header.
 */
export const DataTable: React.FC<React.TableHTMLAttributes<HTMLTableElement> & { fitsTablet?: boolean }> = ({
  className = '',
  fitsTablet = false,
  children,
  ...rest
}) => {
  const asCards = !useMedia(fitsTablet ? TABLET_UP : WIDE);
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
    <table ref={ref} className={`data-table ${asCards ? 'as-cards' : ''} ${className}`} {...rest}>
      {children}
    </table>
  );
};
