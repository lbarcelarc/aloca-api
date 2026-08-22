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
  newAssets: NewAssetPreview[];
  newCustodians: NewCustodianPreview[];
  /** Conferência: quantidade e preço médio resultantes por par. */
  positions: ImportPositionPreview[];
  warnings: string[];
  trades: ParsedTrade[];
}

export interface ImportResult {
  batchId: string;
  fileName: string;
  operationCount: number;
  duplicatesIgnored: number;
  createdAssets: string[];
  createdCustodians: string[];
  positions: ImportPositionPreview[];
  warnings: string[];
}
