import { AnnualTaxReport, StockModalitySummary } from '../tax-report.types';

const HEADER = [
  'competencia',
  'classeAtivo',
  'tipoEvento',
  'valorBase',
  'impostoRetidoOuDevido',
  'status',
];

interface CsvRow {
  competencia: string;
  classeAtivo: string;
  tipoEvento: string;
  valorBase: string;
  impostoRetidoOuDevido: string;
  status: string;
}

/**
 * Gera o CSV do relatório anual: uma linha por evento tributável (cada mês
 * de ações com venda, cada mês de cripto com venda, cada resgate de renda
 * fixa). IOF nunca aparece aqui — é tributo distinto de IR.
 */
export function buildAnnualTaxReportCsv(report: AnnualTaxReport): string {
  const rows: CsvRow[] = [];

  for (const month of report.months) {
    pushStockRow(
      rows,
      month.referenceMonth,
      'ACOES',
      'SWING',
      month.stocks.swing,
    );
    pushStockRow(rows, month.referenceMonth, 'ACOES', 'DAY', month.stocks.day);
    pushStockRow(rows, month.referenceMonth, 'CRYPTO', 'UNIFIED', month.crypto);

    for (const redemption of month.fixedIncome.redemptions) {
      rows.push({
        competencia: redemption.redemptionDate,
        classeAtivo: 'RENDA_FIXA',
        tipoEvento: `RESGATE_${redemption.paperType}`,
        valorBase: redemption.grossYield,
        impostoRetidoOuDevido: redemption.irWithheld,
        status:
          Number(redemption.irWithheld) > 0 ? 'RETIDO_NA_FONTE' : 'ISENTO',
      });
    }
  }

  const lines = [HEADER.join(','), ...rows.map((r) => toCsvLine(r))];
  return lines.join('\n');
}

function pushStockRow(
  rows: CsvRow[],
  referenceMonth: string,
  classeAtivo: 'ACOES' | 'CRYPTO',
  tipoEvento: string,
  summary: StockModalitySummary | null,
): void {
  if (!summary) return;
  rows.push({
    competencia: referenceMonth,
    classeAtivo,
    tipoEvento,
    valorBase: summary.totalSold,
    impostoRetidoOuDevido: summary.taxDue,
    status: summary.isExempt ? 'ISENTO' : 'TRIBUTADO',
  });
}

function toCsvLine(row: CsvRow): string {
  return HEADER.map((key) => escapeCsvField(row[key as keyof CsvRow])).join(
    ',',
  );
}

function escapeCsvField(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
