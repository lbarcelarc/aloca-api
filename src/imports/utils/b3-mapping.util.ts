import Decimal from 'decimal.js';
import { AssetClass } from '../../assets/entities/asset.entity';
import { OperationType } from '../../operations/entities/operation.entity';

/**
 * Campos que a importação precisa extrair de uma linha do relatório.
 * `market` é opcional em um sentido específico: sem ele o import roda,
 * mas não normaliza ticker de mercado fracionário (e avisa).
 */
export type B3Field =
  | 'date'
  | 'side'
  | 'ticker'
  | 'quantity'
  | 'unitPrice'
  | 'institution'
  | 'market'
  | 'fees';

export type ColumnMapping = Partial<Record<B3Field, string>>;

export const REQUIRED_FIELDS: B3Field[] = [
  'date',
  'side',
  'ticker',
  'quantity',
  'unitPrice',
];

/**
 * Apelidos de cabeçalho conhecidos.
 *
 * **NÃO É UMA ESPECIFICAÇÃO DO FORMATO — é um palpite informado.** A B3
 * publica mais de um relatório (Negociação e Movimentação têm colunas
 * diferentes), o export às vezes vem em xlsx, e o layout muda sem aviso.
 * Por isso a detecção apenas PROPÕE: o preview mostra o mapeamento
 * escolhido, aceita sobrescrita coluna a coluna, e quando não encontra o
 * essencial devolve os cabeçalhos do arquivo em vez de adivinhar.
 *
 * Adivinhar em silêncio, aqui, produziria um ledger inteiro errado com
 * aparência de correto.
 */
const HEADER_ALIASES: Record<B3Field, string[]> = {
  date: ['data do negocio', 'data', 'data negocio', 'data da operacao'],
  side: [
    'tipo de movimentacao',
    'tipo movimentacao',
    'compra/venda',
    'c/v',
    'entrada/saida',
    'tipo',
  ],
  ticker: [
    'codigo de negociacao',
    'codigo',
    'ticker',
    'produto',
    'ativo',
    'papel',
  ],
  quantity: ['quantidade', 'qtde', 'qtd'],
  unitPrice: ['preco', 'preco unitario', 'preco medio', 'valor unitario'],
  institution: ['instituicao', 'corretora', 'participante'],
  market: ['mercado', 'tipo de mercado'],
  // Não existe no relatório da B3 (as taxas estão na NOTA), mas existe em
  // export de corretora. Quando a coluna vem, ela é a fonte e o rateio por
  // nota é recusado — duas fontes de taxa no mesmo import somariam duas
  // vezes.
  fees: ['taxas', 'corretagem', 'custos', 'taxa', 'despesas'],
};

/** Sem acento, sem caixa, sem espaço duplo — o cabeçalho vem inconsistente. */
export function normalizeHeader(header: string): string {
  return header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectMapping(headers: string[]): ColumnMapping {
  const normalized = headers.map(normalizeHeader);
  const mapping: ColumnMapping = {};

  for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<
    [B3Field, string[]]
  >) {
    // Casamento exato primeiro; só depois "começa com", que é o que pega
    // "Preço (R$)" e "Quantidade Executada".
    let index = normalized.findIndex((h) => aliases.includes(h));
    if (index === -1) {
      index = normalized.findIndex((h) =>
        aliases.some((alias) => h.startsWith(alias)),
      );
    }
    if (index !== -1) mapping[field] = headers[index];
  }

  return mapping;
}

export function missingFields(mapping: ColumnMapping): B3Field[] {
  return REQUIRED_FIELDS.filter((field) => !mapping[field]);
}

/**
 * Número no formato pt-BR: `1.234,56`. O ponto é separador de milhar e a
 * vírgula é decimal — ler com `Number()` daria 1.234, errado por três
 * ordens de grandeza e sem erro nenhum.
 *
 * Aceita também o formato com ponto decimal (`1234.56`), porque nem todo
 * export vem localizado.
 */
export function parseBrazilianNumber(raw: string): Decimal | null {
  const cleaned = raw.replace(/[R$\s]/g, '').trim();
  if (!cleaned) return null;

  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;

  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  return new Decimal(normalized);
}

/** `DD/MM/AAAA` (ou com `-`) para o `YYYY-MM-DD` que as colunas `date` usam. */
export function parseBrazilianDate(raw: string): string | null {
  const match = raw.trim().match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;

  // Já ISO: aceita direto, para o caso de um export não localizado.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return raw.trim();
  return null;
}

export function parseSide(raw: string): OperationType | null {
  const value = normalizeHeader(raw);
  if (value.startsWith('c') || value.includes('compra')) {
    return OperationType.BUY;
  }
  if (value.startsWith('v') || value.includes('venda')) {
    return OperationType.SELL;
  }
  // "Entrada"/"Saída" do relatório de Movimentação — mesmo eixo, outro nome.
  if (value.startsWith('entrada')) return OperationType.BUY;
  if (value.startsWith('saida')) return OperationType.SELL;
  return null;
}

export function isFractionalMarket(raw: string | undefined): boolean {
  return raw ? normalizeHeader(raw).includes('fracionario') : false;
}

/**
 * `PETR4F` e `PETR4` são o MESMO ativo para custódia e preço médio — o
 * fracionário é só o lote em que o negócio foi executado. Deixá-los
 * separados fragmentaria a posição e o preço médio de cada uma sairia
 * errado.
 *
 * O `F` só cai quando a coluna de mercado diz "Fracionário": cortar a
 * última letra por conta própria transformaria um ticker legítimo
 * terminado em F em outro ticker.
 */
export function normalizeTicker(ticker: string, fractional: boolean): string {
  const upper = ticker.trim().toUpperCase();
  if (fractional && /^[A-Z]{4}\d{1,2}F$/.test(upper)) return upper.slice(0, -1);
  return upper;
}

/**
 * Classe PROPOSTA, nunca decidida: é chute de ticker, e a classe dirige a
 * regra fiscal (BDR não tem a isenção de R$ 20 mil das ações). Errar aqui
 * em silêncio invalidaria a apuração do ano inteiro sem nada acusar, então
 * o preview devolve a proposta para o dono confirmar ou corrigir.
 */
export function guessAssetClass(ticker: string): AssetClass {
  return /^[A-Z]{4}3[2-5]$/.test(ticker.toUpperCase())
    ? AssetClass.BDR
    : AssetClass.ACAO;
}
