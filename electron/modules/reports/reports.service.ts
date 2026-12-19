import type { Clock } from '../../core/clock';
import { localDate } from '../../core/clock';
import { ValidationError } from '../../core/errors';
import { reportFiltersSchema, reportRunSchema, type ReportFilters } from '../../../shared/schemas';
import type { FilterOptions, ReportSummary, ReportTable } from '../../../shared/types';
import { ReportsRepository } from './reports.repository';
import { buildReport, reportToCsv } from './report-tables';
import type { Db } from '../../database/connection';

export class ReportsService {
  constructor(private readonly repo: ReportsRepository, private readonly clock: Clock, private readonly db: Db) {}

  parseFilters(raw: unknown): ReportFilters {
    const p = reportFiltersSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(p.error.issues[0]?.message ?? 'عوامل التصفية غير صحيحة.');
    return p.data;
  }

  filterOptions(): FilterOptions {
    return this.repo.filterOptions(localDate(this.clock.now()), this.repo.firstSaleDate());
  }

  summary(raw: unknown): ReportSummary {
    return this.repo.summary(this.parseFilters(raw));
  }

  run(raw: unknown): ReportTable {
    const p = reportRunSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(p.error.issues[0]?.message ?? 'بيانات غير صحيحة.');
    return buildReport(this.db, p.data.type, p.data.filters);
  }

  csv(raw: unknown): { csv: string; fileName: string } {
    const p = reportRunSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(p.error.issues[0]?.message ?? 'بيانات غير صحيحة.');
    const t = buildReport(this.db, p.data.type, p.data.filters);
    return { csv: reportToCsv(t), fileName: `AlBarakaPOS_${p.data.type}_${p.data.filters.dateFrom}_${p.data.filters.dateTo}.csv` };
  }
}
