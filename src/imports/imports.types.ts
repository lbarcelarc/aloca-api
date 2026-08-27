import { OperationType } from '../operations/entities/operation.entity';
import { AssetClass } from '../assets/entities/asset.entity';
import { ColumnMapping } from './utils/b3-mapping.util';
import { ImportPositionPreview } from './dto/import-b3.dto';

/** Uma linha do arquivo já interpretada. */
export interface ParsedTrade {
  /** Número da linha no arquivo (1 = primeira linha de dado), para a tela. */
  line: number;
  date: string;
  type: OperationType;
  ticker: string;
  quantity: string;
  unitPrice: string;
  institution: string;
  fractional: boolean;
  /**
   * Taxa deste negócio: da coluna, quando o arquivo traz; ou a parte que
   * lhe coube no rateio do custo da nota. `null` quando não há nenhuma
   * das duas — e aí o preço médio nasce subestimado.
   */
  fees: string | null;
}

export interface RejectedRow {
  line: number;
  reason: string;
  raw: string[];
}

export interface NewAssetPreview {
  ticker: string;
  /** Proposta do heurístico — editável, porque dirige a regra fiscal. */
  proposedClass: AssetClass;
  tradeCount: number;
}

export interface NewCustodianPreview {
  name: string;
  tradeCount: number;
}

/** Uma nota conferida: quanto foi informado e quanto foi distribuído. */
export interface NoteCostSummary {
  date: string;
  institution: string;
  total: string;
  tradeCount: number;
  allocated: string;
}

export interface ImportPreview {
  fileName: string;
  fileHash: string;
  /** Cabeçalhos encontrados, para quem precisar corrigir o mapeamento. */
  headers: string[];
  columnMapping: ColumnMapping;
  rowCount: number;
  /** Negócios que serão criados. */
  importable: number;
  /** Já existentes no ledger, que serão ignorados. */
  duplicates: number;
  rejected: RejectedRow[];
  /** Total de linhas rejeitadas, que `rejected` pode não trazer inteiro. */
  rejectedCount: number;
  rejectedTruncated: boolean;
  noteCosts: NoteCostSummary[];
  /** Negócios sem taxa nenhuma — o preço médio deles fica subestimado. */
  tradesWithoutFees: number;
  newAssets: NewAssetPreview[];
  newCustodians: NewCustodianPreview[];
  /** Conferência: quantidade e preço médio resultantes por par. */
  positions: ImportPositionPreview[];
  warnings: string[];
  /** Amostra: com arquivo grande, vem truncado (ver `tradesTruncated`). */
  trades: ParsedTrade[];
  tradesTruncated: boolean;
}

export interface ImportResult {
  batchId: number;
  fileName: string;
  operationCount: number;
  duplicatesIgnored: number;
  createdAssets: string[];
  createdCustodians: string[];
  positions: ImportPositionPreview[];
  noteCosts: NoteCostSummary[];
  tradesWithoutFees: number;
  warnings: string[];
}
