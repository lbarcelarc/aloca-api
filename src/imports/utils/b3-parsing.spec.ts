import { parseCsv } from './csv.util';
import {
  detectMapping,
  guessAssetClass,
  isFractionalMarket,
  missingFields,
  normalizeTicker,
  parseBrazilianDate,
  parseBrazilianNumber,
  parseSide,
} from './b3-mapping.util';
import { AssetClass } from '../../assets/entities/asset.entity';
import { OperationType } from '../../operations/entities/operation.entity';

describe('leitura do CSV', () => {
  it('detecta ponto e vírgula, que é o que o export brasileiro usa', () => {
    const table = parseCsv('A;B;C\n1;2;3');
    expect(table.delimiter).toBe(';');
    expect(table.headers).toEqual(['A', 'B', 'C']);
    expect(table.rows).toEqual([['1', '2', '3']]);
  });

  it('come o BOM do Excel', () => {
    // Sem isso o BOM gruda em "Data do Negócio" e a detecção de coluna
    // falha por um caractere invisível.
    const table = parseCsv('﻿Data do Negócio;Quantidade\n05/01/2026;100');
    expect(table.headers[0]).toBe('Data do Negócio');
  });

  it('respeita aspas, inclusive com o separador dentro', () => {
    const table = parseCsv('A;B\n"XP, CCTVM S/A";100');
    expect(table.rows[0]).toEqual(['XP, CCTVM S/A', '100']);
  });

  it('trata aspas escapadas e CRLF', () => {
    const table = parseCsv('A;B\r\n"diz ""oi""";2\r\n');
    expect(table.rows).toEqual([['diz "oi"', '2']]);
  });

  it('ignora a linha vazia do fim do arquivo', () => {
    const table = parseCsv('A;B\n1;2\n\n');
    expect(table.rows).toHaveLength(1);
  });
});

describe('mapeamento de colunas da B3', () => {
  const headers = [
    'Data do Negócio',
    'Tipo de Movimentação',
    'Mercado',
    'Instituição',
    'Código de Negociação',
    'Quantidade',
    'Preço',
    'Valor',
  ];

  it('detecta o layout provável do relatório de negociação', () => {
    const mapping = detectMapping(headers);
    expect(mapping.date).toBe('Data do Negócio');
    expect(mapping.side).toBe('Tipo de Movimentação');
    expect(mapping.ticker).toBe('Código de Negociação');
    expect(mapping.quantity).toBe('Quantidade');
    expect(mapping.unitPrice).toBe('Preço');
    expect(mapping.institution).toBe('Instituição');
    expect(mapping.market).toBe('Mercado');
    expect(missingFields(mapping)).toEqual([]);
  });

  it('detecta o relatório de movimentação, que tem outros nomes', () => {
    // A B3 publica mais de um relatório: por isso a detecção é palpite, e
    // o preview deixa sobrescrever.
    const mapping = detectMapping([
      'Entrada/Saída',
      'Data',
      'Produto',
      'Instituição',
      'Quantidade',
      'Preço unitário',
    ]);
    expect(mapping.side).toBe('Entrada/Saída');
    expect(mapping.ticker).toBe('Produto');
    expect(mapping.unitPrice).toBe('Preço unitário');
    expect(missingFields(mapping)).toEqual([]);
  });

  it('acusa o que não conseguiu identificar em vez de adivinhar', () => {
    const mapping = detectMapping(['Coluna 1', 'Coluna 2']);
    // Adivinhar aqui produziria um ledger inteiro errado com aparência de
    // correto — o preview devolve os cabeçalhos e pede o mapeamento.
    expect(missingFields(mapping)).toEqual([
      'date',
      'side',
      'ticker',
      'quantity',
      'unitPrice',
    ]);
  });

  it('ignora acento e caixa no cabeçalho', () => {
    const mapping = detectMapping(['DATA DO NEGOCIO', 'QUANTIDADE']);
    expect(mapping.date).toBe('DATA DO NEGOCIO');
    expect(mapping.quantity).toBe('QUANTIDADE');
  });
});

describe('conversão de valores pt-BR', () => {
  it('lê 1.234,56 como mil duzentos e trinta e quatro', () => {
    // Number('1.234,56') daria 1.234 — errado por três ordens de
    // grandeza, e sem erro nenhum.
    expect(parseBrazilianNumber('1.234,56')?.toFixed(2)).toBe('1234.56');
  });

  it('aceita também o formato com ponto decimal', () => {
    expect(parseBrazilianNumber('1234.56')?.toFixed(2)).toBe('1234.56');
  });

  it('tira R$ e espaço', () => {
    expect(parseBrazilianNumber('R$ 34,90')?.toFixed(2)).toBe('34.90');
  });

  it('devolve null no que não é número', () => {
    expect(parseBrazilianNumber('n/d')).toBeNull();
    expect(parseBrazilianNumber('')).toBeNull();
  });

  it('converte DD/MM/AAAA para ISO', () => {
    expect(parseBrazilianDate('05/01/2026')).toBe('2026-01-05');
    expect(parseBrazilianDate('2026-01-05')).toBe('2026-01-05');
    expect(parseBrazilianDate('5/1/26')).toBeNull();
  });

  it('entende compra/venda e entrada/saída', () => {
    expect(parseSide('Compra')).toBe(OperationType.BUY);
    expect(parseSide('V')).toBe(OperationType.SELL);
    expect(parseSide('Entrada')).toBe(OperationType.BUY);
    expect(parseSide('Saída')).toBe(OperationType.SELL);
    expect(parseSide('Transferência')).toBeNull();
  });
});

describe('mercado fracionário e classe do ativo', () => {
  it('unifica PETR4F com PETR4 quando o mercado é fracionário', () => {
    // Mesmo ativo para custódia e preço médio: separados, a posição
    // ficaria partida e o PM de cada metade sairia errado.
    expect(isFractionalMarket('Mercado Fracionário')).toBe(true);
    expect(normalizeTicker('PETR4F', true)).toBe('PETR4');
  });

  it('NÃO corta o F sem o mercado dizer que é fracionário', () => {
    // Cortar a última letra por conta própria transformaria um ticker
    // legítimo em outro.
    expect(normalizeTicker('PETR4F', false)).toBe('PETR4F');
    expect(isFractionalMarket(undefined)).toBe(false);
  });

  it('propõe BDR pelo final do ticker e ACAO no resto', () => {
    // Proposta, nunca decisão: a classe dirige a regra fiscal (BDR não
    // tem a isenção de R$ 20 mil), então o preview deixa corrigir.
    expect(guessAssetClass('AAPL34')).toBe(AssetClass.BDR);
    expect(guessAssetClass('PETR4')).toBe(AssetClass.ACAO);
    expect(guessAssetClass('BOVA11')).toBe(AssetClass.ACAO);
  });
});
