import { BcbSgsClient, parseSeries, splitWindow } from './bcb-sgs.client';

describe('parseSeries', () => {
  it('converte data BR e valor decimal', () => {
    const rates = parseSeries([
      { data: '02/01/2026', valor: '0.052531' },
      { data: '05/01/2026', valor: '0.052531' },
    ]);

    expect(rates.map((r) => r.referenceDate)).toEqual([
      '2026-01-02',
      '2026-01-05',
    ]);
    expect(rates[0].dailyRate.toString()).toBe('0.052531');
  });

  it('tolera vírgula decimal', () => {
    // O SGS devolve ponto em formato=json, mas o parser de CSV da
    // importação já provou que formato de fonte muda sem aviso.
    expect(
      parseSeries([
        { data: '02/01/2026', valor: '0,052531' },
      ])[0].dailyRate.toString(),
    ).toBe('0.052531');
  });

  it('DESCARTA linha malformada em vez de virar zero', () => {
    // Taxa zero é plausível na tela e produziria um dia que não rendeu,
    // sem nada acusando. Descartada, a linha vira ausência — e ausência o
    // sistema já sabe declarar como cobertura incompleta.
    const rates = parseSeries([
      { data: '02/01/2026', valor: '0.052531' },
      { data: '03/01/2026', valor: '' },
      { data: 'ontem', valor: '0.05' },
      { data: '04/01/2026', valor: 'n/d' },
      { valor: '0.05' },
      null,
    ]);

    expect(rates).toHaveLength(1);
    expect(rates[0].referenceDate).toBe('2026-01-02');
  });

  it('estoura quando a resposta não é lista', () => {
    expect(() => parseSeries({ erro: 'x' })).toThrow(/não é uma lista/);
  });
});

describe('splitWindow', () => {
  it('não fatia janela curta', () => {
    expect(splitWindow('2026-01-01', '2026-03-01')).toEqual([
      ['2026-01-01', '2026-03-01'],
    ]);
  });

  it('fatia janela longa em pedaços contíguos, sem buraco nem sobreposição', () => {
    // O SGS limita a janela por requisição; pedir mais devolve ERRO, não
    // devolve menos. Uma aplicação de 2015 ainda tem que conseguir apurar.
    const chunks = splitWindow('2010-01-01', '2026-08-25');

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0][0]).toBe('2010-01-01');
    expect(chunks[chunks.length - 1][1]).toBe('2026-08-25');

    chunks.slice(1).forEach(([from], index) => {
      const previousEnd = new Date(`${chunks[index][1]}T00:00:00Z`);
      const expected = new Date(previousEnd.getTime() + 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(from).toBe(expected);
    });
  });
});

describe('BcbSgsClient', () => {
  it('monta a URL com datas em DD/MM/AAAA e emenda os pedaços', async () => {
    const client = new BcbSgsClient();
    const urls: string[] = [];

    // Nenhum teste faz HTTP: o fetch é trocado por uma série fixa.
    client.fetchImpl = (url: string) => {
      urls.push(url);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve([{ data: '02/01/2026', valor: '0.052531' }]),
      });
    };

    const rates = await client.fetchDailySeries(12, '2026-01-01', '2026-01-31');

    expect(urls[0]).toContain('bcdata.sgs.12/dados');
    expect(urls[0]).toContain('dataInicial=01/01/2026');
    expect(urls[0]).toContain('dataFinal=31/01/2026');
    expect(rates).toHaveLength(1);
  });

  it('estoura em HTTP de erro, em vez de devolver série vazia', async () => {
    // Série vazia seria indistinguível de "não teve pregão" e o rendimento
    // sairia zerado. Estourar deixa a decisão para quem sabe se há
    // histórico local — ver CdiSeriesService.
    const client = new BcbSgsClient();
    client.fetchImpl = () =>
      Promise.resolve({
        ok: false,
        status: 503,
        json: () => Promise.resolve([]),
      });

    await expect(
      client.fetchDailySeries(12, '2026-01-01', '2026-01-31'),
    ).rejects.toThrow(/HTTP 503/);
  });
});
