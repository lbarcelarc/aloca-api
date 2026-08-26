import { Injectable, Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DailyRate } from './market-data.types';

/** Série 12 do SGS: taxa CDI/DI over, em % ao dia útil. */
export const SGS_CDI_SERIES = 12;
export const SGS_CDI_SOURCE = `BCB_SGS_${SGS_CDI_SERIES}`;

const BASE_URL = 'https://api.bcb.gov.br/dados/serie';

/**
 * O SGS limita a janela por requisição em séries diárias. 10 anos é o
 * limite prático publicado; pedir mais devolve erro, não devolve menos —
 * por isso a janela é fatiada em vez de truncada. Uma aplicação de 2015
 * ainda tem que conseguir apurar.
 */
const MAX_DAYS_PER_REQUEST = 3650;

const REQUEST_TIMEOUT_MS = 15_000;

type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

interface SgsRow {
  data?: unknown;
  valor?: unknown;
}

/**
 * Cliente da API pública do SGS (Banco Central).
 *
 * ZERO DEPENDÊNCIA NOVA: usa o `fetch` nativo do Node 22, que é o que o
 * `.node-version` fixa. Um cliente HTTP a mais no `package.json` obrigaria
 * a `lock:regen`/`lock:verify` e é exatamente onde o deploy deste projeto
 * já quebrou duas vezes.
 *
 * Não tem chave, não tem limite documentado e o dado é público — por isso
 * a fonte pôde ser escolhida sem negociar custo, ao contrário de cotação
 * de ação.
 */
@Injectable()
export class BcbSgsClient {
  private readonly logger = new Logger(BcbSgsClient.name);

  /**
   * Trocado nos testes por uma série fixa. NENHUM teste unitário deste
   * projeto faz HTTP: teste que depende de rede falha por motivo que não é
   * o código, e um cálculo financeiro precisa de fixture determinística
   * para que a falha signifique alguma coisa.
   */
  fetchImpl: FetchLike = (url, init) => fetch(url, init);

  /**
   * Baixa a série diária no intervalo fechado `[from, to]`, fatiando a
   * janela quando ela excede o limite do SGS.
   *
   * Devolve só o que o Banco Central publicou: dia de fim de semana,
   * feriado e dia ainda não divulgado simplesmente não vêm, e é dessa
   * ausência que sai o calendário de dias úteis. Nada é preenchido aqui.
   */
  async fetchDailySeries(
    series: number,
    from: string,
    to: string,
  ): Promise<DailyRate[]> {
    const collected: DailyRate[] = [];

    for (const [chunkFrom, chunkTo] of splitWindow(from, to)) {
      const url =
        `${BASE_URL}/bcdata.sgs.${series}/dados` +
        `?formato=json&dataInicial=${toBrDate(chunkFrom)}&dataFinal=${toBrDate(chunkTo)}`;

      const payload = await this.getJson(url);
      collected.push(...parseSeries(payload));
    }

    return collected;
  }

  private async getJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchImpl(url, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`SGS respondeu HTTP ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      this.logger.warn(
        `Falha ao consultar a série do Banco Central: ${(error as Error).message}`,
      );
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

/** `YYYY-MM-DD` -> `DD/MM/YYYY`, que é o formato que o SGS aceita. */
function toBrDate(date: string): string {
  const [year, month, day] = date.split('-');
  return `${day}/${month}/${year}`;
}

/** `DD/MM/YYYY` -> `YYYY-MM-DD`. */
function fromBrDate(date: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
  if (!match) return null;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export function splitWindow(from: string, to: string): [string, string][] {
  const chunks: [string, string][] = [];
  let cursor = from;

  while (cursor <= to) {
    const end = addDaysIso(cursor, MAX_DAYS_PER_REQUEST - 1);
    const chunkEnd = end < to ? end : to;
    chunks.push([cursor, chunkEnd]);
    cursor = addDaysIso(chunkEnd, 1);
  }

  return chunks;
}

function addDaysIso(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

/**
 * Linha malformada é DESCARTADA, não vira zero.
 *
 * Taxa zero é um número plausível numa tela e produziria um CDB que não
 * rende naquele dia, sem nada acusando. Descartada, a linha vira ausência
 * — e ausência o resto do sistema já sabe declarar como cobertura
 * incompleta.
 */
export function parseSeries(payload: unknown): DailyRate[] {
  if (!Array.isArray(payload)) {
    throw new Error('Resposta do SGS não é uma lista');
  }

  const rates: DailyRate[] = [];
  for (const row of payload as SgsRow[]) {
    if (typeof row?.data !== 'string' || typeof row?.valor !== 'string') {
      continue;
    }

    const referenceDate = fromBrDate(row.data);
    if (!referenceDate) continue;

    // O SGS devolve ponto decimal em `formato=json`, mas a tolerância à
    // vírgula custa uma linha e o parser de CSV da importação já provou
    // que o formato da fonte muda sem aviso.
    const normalized = row.valor.trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(normalized)) continue;

    rates.push({ referenceDate, dailyRate: new Decimal(normalized) });
  }

  return rates;
}
