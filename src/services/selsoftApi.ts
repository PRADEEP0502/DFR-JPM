import { ErpBill, SelsoftApiResponse, ProcessStage } from '../types/dfr';
import { getMockSelsoftDataset } from './mockData';
import { authService } from './authService';

export interface SelsoftApiConfig {
  baseUrl: string;
  endpoint: string;
  defaultPageSize: number;
  useLiveApi: boolean;
}

export interface SelsoftApiConfig {
  baseUrl: string;
  endpoint: string;
  defaultPageSize: number;
  useLiveApi: boolean;
}

export const DEFAULT_SELSOFT_CONFIG: SelsoftApiConfig = {
  baseUrl: ((import.meta as any).env?.VITE_SELSOFT_API_URL as string) || '/api/selsoft',
  endpoint: 'GetBillsInward',
  defaultPageSize: 500, // Fetch all bills in a single ultra-fast request (<0.5s)
  useLiveApi: true, // Connects directly to live Selsoft API
};

/**
 * Normalizes raw date string from ERP into standard YYYY-MM-DD
 */
export const normalizeErpDate = (dateStr?: string | null, fallbackToToday: boolean = false): string => {
  if (!dateStr || !dateStr.trim()) {
    return fallbackToToday ? new Date().toISOString().split('T')[0] : '';
  }
  let str = dateStr.trim();
  if (str.includes('1900-') || str.includes('/1900') || str.startsWith('0001')) {
    return '';
  }
  if (str.includes('T')) {
    str = str.split('T')[0];
  }
  // Handles DD/MM/YYYY or YYYY/MM/DD
  if (str.includes('/')) {
    const parts = str.split('/');
    if (parts.length === 3) {
      const [p1, p2, p3] = parts;
      if (p3.length === 4) {
        // DD/MM/YYYY -> YYYY-MM-DD
        return `${p3}-${p2.padStart(2, '0')}-${p1.padStart(2, '0')}`;
      } else if (p1.length === 4) {
        // YYYY/MM/DD -> YYYY-MM-DD
        return `${p1}-${p2.padStart(2, '0')}-${p3.padStart(2, '0')}`;
      }
    }
  }
  if (str.includes('-')) {
    const parts = str.split('-');
    if (parts.length === 3) {
      const [p1, p2, p3] = parts;
      if (p1.length === 4) {
        return `${p1}-${p2.padStart(2, '0')}-${p3.padStart(2, '0')}`;
      } else if (p3.length === 4) {
        return `${p3}-${p2.padStart(2, '0')}-${p1.padStart(2, '0')}`;
      }
    }
  }
  return str;
};

/**
 * Stage Mapping from Selsoft ERP API response:
 * Bill Inward → IAD → AO → JMD → Accounts / Tally
 */
export const mapErpToDfrStage = (erpBill: Partial<ErpBill>): ProcessStage => {
  const tally = (erpBill.tally_status || '').trim().toUpperCase();
  const next = (erpBill.next_approver || '').trim().toUpperCase();
  const approval = (erpBill.approval_status || '').trim().toUpperCase();

  // 1. Accounts & Tally stage: Approved, exported, or with Accounts
  if (
    tally === 'EXPORTED' ||
    tally === 'POSTED' ||
    next.includes('ACCOUNT') ||
    next.includes('ACCOUNTS') ||
    approval === 'APPROVED'
  ) {
    return 'ACCOUNTS';
  }

  // 2. JMD stage
  if (next.includes('MD') || next.includes('JMD')) {
    return 'JMD';
  }

  // 3. AO stage
  if (next.includes('AO') || next.includes('ADMIN')) {
    return 'AO';
  }

  // 4. IAD stage
  if (next.includes('IAD') || approval === 'WAITING FOR APPROVAL') {
    return 'IAD';
  }

  // 5. Default initial inward intake (Preparation Pending / New)
  return 'BILL_INWARD';
};

class SelsoftApiClient {
  private config: SelsoftApiConfig;

  constructor(config: SelsoftApiConfig = DEFAULT_SELSOFT_CONFIG) {
    this.config = config;
  }

  public updateConfig(newConfig: Partial<SelsoftApiConfig>) {
    this.config = { ...this.config, ...newConfig };
  }

  public getConfig(): SelsoftApiConfig {
    return { ...this.config };
  }

  /**
   * Constructs the full URL reliably without stripping base URL subpaths
   */
  private buildRequestUrl(pageNumber: number, pageSize: number, modifiedAfter?: string): string {
    const rawBase = (this.config.baseUrl || '').trim();
    const rawEndpoint = (this.config.endpoint || 'GetBillsInward').trim().replace(/^\/+/, '');
    const isAbsolute = rawBase.startsWith('http://') || rawBase.startsWith('https://');

    let urlObj: URL;
    if (isAbsolute) {
      const cleanBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
      urlObj = new URL(rawEndpoint, cleanBase);
    } else {
      const cleanPath = `/${rawBase}/${rawEndpoint}`.replace(/\/+/g, '/');
      const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
      urlObj = new URL(cleanPath, origin);
    }

    urlObj.searchParams.set('pageNumber', pageNumber.toString());
    urlObj.searchParams.set('pagesize', pageSize.toString());

    if (modifiedAfter) {
      urlObj.searchParams.set('modifiedAfter', modifiedAfter);
    }

    return urlObj.toString();
  }

  /**
   * Fetches a single page from Selsoft GetBillsInward API
   */
  public async fetchBillsPage(
    pageNumber: number = 1,
    pageSize: number = this.config.defaultPageSize,
    modifiedAfter?: string
  ): Promise<SelsoftApiResponse<ErpBill[]>> {
    if (!this.config.useLiveApi) {
      return this.fetchMockBillsPage(pageNumber, pageSize);
    }

    try {
      const url = this.buildRequestUrl(pageNumber, pageSize, modifiedAfter);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25000);

      const response = await authService.apiFetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      }).finally(() => clearTimeout(timeoutId));

      if (!response.ok) {
        throw new Error(`Selsoft API HTTP ${response.status}: ${response.statusText}`);
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(`Expected JSON response from ERP endpoint, received '${contentType}'. Ensure proxy is active.`);
      }

      const json = await response.json();

      if (!json.Success && json.Data === undefined) {
        throw new Error(json.ErrorMessage || 'Selsoft ERP API returned an error');
      }

      // Map raw API fields to internal ErpBill schema
      const mappedData: ErpBill[] = (json.Data || []).map((raw: any) => {
        let rawCategory = (raw.Category || '').trim().toUpperCase();
        if (rawCategory.includes('MAINTENANCE')) {
          rawCategory = 'MAINTENANCE';
        }
        const rawBrNo = (raw.BRNo || '').trim().toUpperCase();
        let category = rawCategory || 'GENERAL';
        if ((!rawCategory || category === 'GENERAL') && (rawBrNo.startsWith('SB') || rawBrNo.startsWith('SB-') || rawBrNo.startsWith('SB/'))) {
          category = 'SERVICE';
        }

        const rawTallyStatus = (raw.TallyStatus || '').trim();
        const upperTallyStatus = rawTallyStatus.toUpperCase();
        const isExported = upperTallyStatus === 'EXPORTED' || upperTallyStatus === 'POSTED';

        const rawTallyDate =
          raw.TallyExportedDate ||
          raw.TallyExportDate ||
          raw.TallyDate ||
          raw.ExportedDate ||
          raw.Tally_Exported_Date;
        const normalizedTallyDate = isExported && rawTallyDate ? normalizeErpDate(rawTallyDate) : undefined;

        return {
          header_id: raw.HeaderId,
          br_no: raw.BRNo || `BR-${raw.HeaderId}`,
          br_date: normalizeErpDate(raw.BRDate, true),
          category: category,
          supplier: raw.Supplier || 'Unknown Supplier',
          bill_no: raw.BillNo || '—',
          bill_date: normalizeErpDate(raw.BillDate, true),
          amount: Number(raw.Amount) || 0,
          approval_status: raw.ApprovalStatus || 'Pending',
          next_approver: raw.NextApprover || '',
          rejected_by: raw.RejectedBy || '',
          rejection_reason: raw.RejectionReason || '',
          tally_status: isExported ? 'EXPORTED' : rawTallyStatus || (normalizedTallyDate ? 'Exported' : 'Waiting to Export'),
          bill_status: raw.BillStatus || 'Active',
          tally_exported_date: normalizedTallyDate || undefined,
          last_modified_datetime: raw.LastModifiedDateTime || raw.BRDate || new Date().toISOString(),
        };
      });

      return {
        Success: json.Success !== false,
        PageNumber: json.PageNumber || pageNumber,
        PageSize: json.PageSize || pageSize,
        TotalCount: json.TotalCount || mappedData.length,
        TotalPages: json.TotalPages || Math.ceil((json.TotalCount || mappedData.length) / pageSize),
        // The ERP sends UTC without a zone marker, which browsers would read as local time
        SyncTimestampUtc: json.SyncTimestampUtc
          ? String(json.SyncTimestampUtc).replace(/^([^+Z]*T[^+Z-]*)$/, '$1Z')
          : new Date().toISOString(),
        Data: mappedData,
      };
    } catch (err: any) {
      console.error('Live Selsoft API fetch error:', err);
      throw err;
    }
  }

  /**
   * Fetches ALL available pages sequentially until all records are processed
   */
  public async fetchAllBills(
    pageSize: number = this.config.defaultPageSize,
    modifiedAfter?: string,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<{ allBills: ErpBill[]; totalCount: number; syncTimestampUtc: string }> {
    let currentPage = 1;
    let totalPages = 1;
    let totalCount = 0;
    const allBillsMap = new Map<number, ErpBill>();
    let latestSyncTimestamp = new Date().toISOString();

    do {
      const resp = await this.fetchBillsPage(currentPage, pageSize, modifiedAfter);
      if (!resp.Success && resp.Data.length === 0) {
        break;
      }

      totalPages = resp.TotalPages || 1;
      totalCount = resp.TotalCount || resp.Data.length;
      latestSyncTimestamp = resp.SyncTimestampUtc || latestSyncTimestamp;

      for (const bill of resp.Data) {
        allBillsMap.set(bill.header_id, bill);
      }

      if (onProgress) {
        onProgress(allBillsMap.size, totalCount);
      }

      currentPage++;
    } while (currentPage <= totalPages);

    return {
      allBills: Array.from(allBillsMap.values()),
      totalCount: allBillsMap.size,
      syncTimestampUtc: latestSyncTimestamp,
    };
  }

  /**
   * Mock Data Fallback
   */
  private async fetchMockBillsPage(
    pageNumber: number,
    pageSize: number
  ): Promise<SelsoftApiResponse<ErpBill[]>> {
    const fullDataset = getMockSelsoftDataset();
    const totalCount = fullDataset.length;
    const totalPages = Math.ceil(totalCount / pageSize);
    const startIdx = (pageNumber - 1) * pageSize;
    const pageData = fullDataset.slice(startIdx, startIdx + pageSize);

    return {
      Success: true,
      PageNumber: pageNumber,
      PageSize: pageSize,
      TotalCount: totalCount,
      TotalPages: totalPages,
      SyncTimestampUtc: new Date().toISOString(),
      Data: pageData,
    };
  }
}

export const selsoftApiClient = new SelsoftApiClient();
