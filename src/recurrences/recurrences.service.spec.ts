import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import Decimal from 'decimal.js';
import { RecurrencesService } from './recurrences.service';
import {
  RecurrenceKind,
  RecurrenceRule,
} from './entities/recurrence-rule.entity';
import {
  Transaction,
  TransactionStatus,
} from '../transactions/entities/transaction.entity';
import {
  Category,
  TransactionType,
} from '../transactions/entities/category.entity';
import { Account, AccountType } from '../accounts/entities/account.entity';
import { HORIZONTE_MESES } from './utils/recurrence.util';
import { RELOGIO_DA_SUITE } from '../test-setup';

/**
 * O fake de banco deste spec MODELA A UNIQUE, e essa é a decisão que o
 * torna honesto.
 *
 * `uq_transactions_recurrence_competence` é (recurrenceId, competenceDate)
 * SEM filtro de `deletedAt` — a linha soft-deletada é lápide, e foi
 * medido contra Postgres 16 que com o filtro o top-up RESSUSCITA o mês
 * excluído. O fake reproduz exatamente isso, porque metade das
 * propriedades deste service depende dela.
 *
 * O que o fake NÃO prova é que o BANCO recusa a duplicata: isso está em
 * `transaction-constraints.spec.ts`, contra Postgres de verdade. Aqui se
 * prova a lógica; lá, a garantia.
 */
/**
 * ⚠️ O FAKE DEVOLVE CÓPIA E GRAVA DE VOLTA, e isto NÃO é capricho: sem
 * isso, os dois testes centrais deste arquivo eram VAZIOS.
 *
 * Medido em 10/09/2026: com o fake devolvendo a MESMA instância guardada
 * na "tabela", `rule.amount = ...` já alterava a linha armazenada, e
 * apagar o `manager.save` do service não derrubava teste nenhum. O teste
 * que existe para provar que as DUAS metades são gravadas passava com uma
 * delas removida — a oitava aparição da família de teste vazio que este
 * projeto cataloga.
 *
 * Com cópia, a gravação volta a ser observável: quem não chama `save` não
 * persiste, exatamente como no Postgres.
 */
function copia<T>(row: T): T {
  return { ...(row as object) } as T;
}

interface Banco {
  rules: RecurrenceRule[];
  transactions: Transaction[];
  categories: Category[];
  accounts: Account[];
}

function fakeManager(db: Banco) {
  let proximoId = 1000;

  const tabela = (entity: unknown): unknown[] => {
    if (entity === RecurrenceRule) return db.rules;
    if (entity === Transaction) return db.transactions;
    if (entity === Category) return db.categories;
    if (entity === Account) return db.accounts;
    throw new Error('entidade não modelada pelo fake');
  };

  const casa = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([campo, esperado]) => {
      const atual = row[campo];
      if (esperado && typeof esperado === 'object' && 'type' in esperado) {
        const op = esperado as { type: string; value: unknown };
        // Operador desconhecido ESTOURA em vez de casar tudo — a regra do
        // `in-memory-repository.fake`, pela mesma razão: um fake frouxo
        // devolve linha demais e vira o problema que veio resolver.
        if (op.type === 'moreThanOrEqual') {
          return (atual as string) >= (op.value as string);
        }
        if (op.type === 'isNull') return atual === null || atual === undefined;
        if (op.type === 'in') {
          return (op.value as unknown[]).includes(atual);
        }
        throw new Error(`operador não suportado pelo fake: ${op.type}`);
      }
      return atual === esperado;
    });

  const vivas = (linhas: unknown[]) =>
    linhas.filter((l) => (l as { deletedAt?: Date | null }).deletedAt == null);

  const manager = {
    create: (_e: unknown, data: Record<string, unknown>) => ({ ...data }),
    save: (entity: unknown, data: unknown) => {
      const alvo = tabela(entity) as Record<string, unknown>[];
      const linhas = Array.isArray(data) ? data : [data];
      for (const linha of linhas as Record<string, unknown>[]) {
        if (linha.id === undefined) linha.id = proximoId++;
        const i = alvo.findIndex((r) => r.id === linha.id);
        if (i >= 0) alvo[i] = linha;
        else alvo.push(linha);
      }
      return Promise.resolve(data);
    },
    update: (
      entity: unknown,
      where: Record<string, unknown>,
      patch: object,
    ) => {
      for (const row of tabela(entity) as Record<string, unknown>[]) {
        if (casa(row, where)) Object.assign(row, patch);
      }
      return Promise.resolve({ affected: 1 });
    },
    find: (
      entity: unknown,
      options: { where?: Record<string, unknown> } = {},
    ) =>
      Promise.resolve(
        vivas(tabela(entity))
          .filter((r) =>
            casa(r as Record<string, unknown>, options.where ?? {}),
          )
          .map(copia),
      ),
    count: (
      entity: unknown,
      options: { where?: Record<string, unknown> } = {},
    ) =>
      Promise.resolve(
        vivas(tabela(entity)).filter((r) =>
          casa(r as Record<string, unknown>, options.where ?? {}),
        ).length,
      ),
    softRemove: (entity: unknown, data: unknown) => {
      const alvo = tabela(entity) as Record<string, unknown>[];
      const linhas = Array.isArray(data) ? data : [data];
      for (const linha of linhas as { id: number; deletedAt: Date | null }[]) {
        linha.deletedAt = new Date();
        const i = alvo.findIndex((r) => r.id === linha.id);
        if (i >= 0) alvo[i] = linha;
      }
      return Promise.resolve(data);
    },
    createQueryBuilder: () => ({
      insert: () => ({
        into: () => ({
          values: (linhas: Record<string, unknown>[]) => ({
            /**
             * `ON CONFLICT DO NOTHING` sobre a unique SEM filtro de
             * `deletedAt`: a linha apagada continua ocupando a chave.
             */
            orIgnore: () => ({
              execute: () => {
                const criadas: unknown[] = [];
                for (const linha of linhas) {
                  const ocupada = db.transactions.some(
                    (t) =>
                      t.recurrenceId === linha.recurrenceId &&
                      t.competenceDate === linha.competenceDate,
                  );
                  if (ocupada) continue;
                  const nova = { ...linha, id: proximoId++, deletedAt: null };
                  db.transactions.push(nova as unknown as Transaction);
                  criadas.push(nova);
                }
                return Promise.resolve({ raw: criadas });
              },
            }),
          }),
        }),
      }),
    }),
  };

  return manager;
}

function repoFake(linhas: unknown[]) {
  const casa = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([campo, esperado]) => {
      const atual = row[campo];
      if (esperado && typeof esperado === 'object' && 'type' in esperado) {
        const op = esperado as { type: string; value: unknown };
        if (op.type === 'isNull') return atual === null || atual === undefined;
        if (op.type === 'in') return (op.value as unknown[]).includes(atual);
        throw new Error(`operador não suportado pelo fake: ${op.type}`);
      }
      return atual === esperado;
    });
  const vivas = (incluirApagadas = false) =>
    incluirApagadas
      ? linhas
      : linhas.filter(
          (l) => (l as { deletedAt?: Date | null }).deletedAt == null,
        );

  return {
    findOne: ({
      where,
      withDeleted,
    }: {
      where: Record<string, unknown>;
      withDeleted?: boolean;
    }) =>
      Promise.resolve(
        (() => {
          const achada = vivas(withDeleted).find((r) =>
            casa(r as Record<string, unknown>, where),
          );
          return achada ? copia(achada) : null;
        })(),
      ),
    find: ({
      where,
      withDeleted,
    }: { where?: Record<string, unknown>; withDeleted?: boolean } = {}) =>
      Promise.resolve(
        vivas(withDeleted)
          .filter((r) => casa(r as Record<string, unknown>, where ?? {}))
          .map(copia),
      ),
    update: (where: Record<string, unknown>, patch: object) => {
      let afetadas = 0;
      for (const row of vivas() as Record<string, unknown>[]) {
        if (!casa(row, where)) continue;
        Object.assign(row, patch);
        afetadas++;
      }
      return Promise.resolve({ affected: afetadas });
    },
    count: ({ where }: { where?: Record<string, unknown> } = {}) =>
      Promise.resolve(
        vivas().filter((r) => casa(r as Record<string, unknown>, where ?? {}))
          .length,
      ),
    createQueryBuilder: () => {
      throw new Error('não usado neste spec');
    },
  };
}

const USER = 7;

describe('RecurrencesService', () => {
  let service: RecurrencesService;
  let db: Banco;

  const conta = (over: Partial<Account> = {}): Account =>
    ({
      id: 1,
      userId: USER,
      name: 'Corrente',
      type: AccountType.CHECKING,
      archivedAt: null,
      closingDay: null,
      dueDay: null,
      deletedAt: null,
      ...over,
    }) as Account;

  const categoria = (over: Partial<Category> = {}): Category =>
    ({
      id: 5,
      userId: USER,
      name: 'Moradia',
      type: TransactionType.EXPENSE,
      archivedAt: null,
      deletedAt: null,
      ...over,
    }) as Category;

  const dto = (over: Record<string, unknown> = {}) => ({
    type: RecurrenceKind.EXPENSE,
    description: 'Aluguel',
    categoryId: 5,
    accountId: 1,
    amount: '1500.00',
    intervalMonths: 1,
    startDate: '2026-09-01',
    firstDueDate: '2026-09-10',
    ...over,
  });

  async function montar(banco: Partial<Banco> = {}) {
    db = {
      rules: banco.rules ?? [],
      transactions: banco.transactions ?? [],
      categories: banco.categories ?? [categoria()],
      accounts: banco.accounts ?? [conta()],
    };

    const manager = fakeManager(db);
    const moduleRef = await Test.createTestingModule({
      providers: [
        RecurrencesService,
        {
          provide: getRepositoryToken(RecurrenceRule),
          useValue: repoFake(db.rules),
        },
        {
          provide: getRepositoryToken(Transaction),
          useValue: repoFake(db.transactions),
        },
        {
          provide: getRepositoryToken(Category),
          useValue: repoFake(db.categories),
        },
        {
          provide: getRepositoryToken(Account),
          useValue: repoFake(db.accounts),
        },
        {
          provide: DataSource,
          useValue: {
            transaction: (fn: (m: unknown) => unknown) => fn(manager),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(RecurrencesService);
  }

  /**
   * ⚠️ RELÊ do banco em vez de segurar a referência da linha.
   *
   * Medido: um teste que guardava a ocorrência numa variável e conferia
   * `paga.amount` no fim passava mesmo com o service editando a linha
   * PAGA — porque `save` troca o objeto guardado na tabela e a variável
   * fica apontando para o anterior. Teste com nome de garantia conferindo
   * uma cópia velha.
   */
  const noMes = (competencia: string) =>
    db.transactions.find(
      (t) => t.competenceDate === competencia && t.deletedAt == null,
    )!;

  const ocorrencias = () =>
    db.transactions
      .filter((t) => t.deletedAt == null)
      .sort((a, b) => a.competenceDate.localeCompare(b.competenceDate));

  beforeEach(() => montar());

  it('cria a regra e materializa até o horizonte, tudo PENDENTE', async () => {
    await service.create(USER, dto());

    const geradas = ocorrencias();
    expect(geradas).toHaveLength(HORIZONTE_MESES + 1);
    expect(geradas.every((t) => t.status === TransactionStatus.PENDING)).toBe(
      true,
    );
    expect(geradas.every((t) => t.amount.equals(new Decimal('1500')))).toBe(
      true,
    );
    // O snapshot da categoria é congelado na ocorrência, como em qualquer
    // lançamento: o CHECK do banco exige, e renomear a categoria depois
    // não reescreve o passado.
    expect(geradas[0].categoryNameSnapshot).toBe('Moradia');
  });

  it('gerar de novo não duplica nada: a unique decide, não o service', async () => {
    await service.create(USER, dto());
    const antes = ocorrencias().length;

    await service.topUp(USER);
    await service.topUp(USER);

    expect(ocorrencias()).toHaveLength(antes);
  });

  it('ocorrência excluída não volta: a linha apagada é lápide', async () => {
    await service.create(USER, dto());
    const alvo = ocorrencias()[3];
    const competenciaExcluida = alvo.competenceDate;
    alvo.deletedAt = new Date();

    // ⚠️ O RELÓGIO PRECISA ANDAR, senão o top-up nem chega ao insert: uma
    // regra já materializada até o limite é pulada de propósito, para não
    // gravar a cada leitura de tela. Sem este avanço o teste passaria com
    // a lápide desligada — foi medido.
    const umMesDepois = new Date(RELOGIO_DA_SUITE);
    umMesDepois.setUTCMonth(umMesDepois.getUTCMonth() + 1);
    jest.setSystemTime(umMesDepois);

    const criadas = await service.topUp(USER);

    expect(criadas).toBeGreaterThan(0); // o insert REALMENTE rodou
    expect(
      db.transactions.filter(
        (t) => t.competenceDate === competenciaExcluida && t.deletedAt == null,
      ),
    ).toHaveLength(0);
  });

  describe('⚠️ as duas metades de "todas as futuras"', () => {
    /**
     * O TESTE QUE IMPORTA DESTE BLOCO INTEIRO.
     *
     * Ver as doze linhas mudarem não prova nada sobre a metade que
     * fabrica a décima terceira. Aqui o relógio avança ALÉM do horizonte
     * e o mês novo é conferido: se a edição tivesse mexido só nas linhas,
     * ele nasceria com o valor ANTIGO — e o defeito só apareceria meses
     * depois, com a causa fora de vista.
     */
    it('o mês além do horizonte NASCE com o valor novo', async () => {
      await service.create(USER, dto());
      const regra = db.rules[0];

      await service.update(regra.id, USER, { amount: '1600.00' });

      const antesDoAvanco = ocorrencias();
      expect(
        antesDoAvanco.every((t) => t.amount.equals(new Decimal('1600'))),
      ).toBe(true);

      // Um mês adiante: o horizonte anda, e uma competência que NÃO
      // existia passa a caber.
      const umMesDepois = new Date(RELOGIO_DA_SUITE);
      umMesDepois.setUTCMonth(umMesDepois.getUTCMonth() + 1);
      jest.setSystemTime(umMesDepois);

      await service.topUp(USER);

      const depois = ocorrencias();
      expect(depois.length).toBe(antesDoAvanco.length + 1);
      const nova = depois[depois.length - 1];
      expect(nova.amount.equals(new Decimal('1600'))).toBe(true);
    });

    it('a edição alcança da competência âncora em diante, e não as anteriores', async () => {
      await service.create(USER, dto());
      const regra = db.rules[0];
      const ancora = ocorrencias()[3].competenceDate;

      await service.updateFromOccurrence(regra.id, USER, ancora, {
        amount: '1600.00',
      });

      const porMes = ocorrencias();
      expect(
        porMes
          .filter((t) => t.competenceDate < ancora)
          .every((t) => t.amount.equals(new Decimal('1500'))),
      ).toBe(true);
      expect(
        porMes
          .filter((t) => t.competenceDate >= ancora)
          .every((t) => t.amount.equals(new Decimal('1600'))),
      ).toBe(true);
    });

    it('ocorrência JÁ PAGA não é tocada — fato consumado não muda para trás', async () => {
      await service.create(USER, dto());
      const regra = db.rules[0];
      const competencia = ocorrencias()[0].competenceDate;
      noMes(competencia).status = TransactionStatus.PAID;
      noMes(competencia).paidAt = new Date();

      await service.update(regra.id, USER, { amount: '1600.00' });

      expect(noMes(competencia).amount.equals(new Decimal('1500'))).toBe(true);
    });

    it('encurtar o fim poda o que ficou além dele', async () => {
      await service.create(USER, dto());
      const regra = db.rules[0];

      await service.update(regra.id, USER, { endDate: '2026-11-30' });

      expect(ocorrencias().map((t) => t.competenceDate)).toEqual([
        '2026-09-01',
        '2026-10-01',
        '2026-11-01',
      ]);
    });
  });

  describe('⚠️ a regra se suspende, e diz por quê', () => {
    it('conta arquivada suspende a regra em vez de gerar à revelia', async () => {
      await service.create(USER, dto());
      const geradasAntes = ocorrencias().length;
      db.accounts[0].archivedAt = new Date();

      // Avança o horizonte: sem a suspensão, este top-up geraria.
      const umMesDepois = new Date(RELOGIO_DA_SUITE);
      umMesDepois.setUTCMonth(umMesDepois.getUTCMonth() + 1);
      jest.setSystemTime(umMesDepois);
      await service.topUp(USER);

      const regra = db.rules[0];
      expect(regra.suspendedAt).toBeInstanceOf(Date);
      expect(regra.suspendedReason).toContain('Corrente');
      expect(regra.suspendedReason).toContain('arquivada');
      expect(ocorrencias()).toHaveLength(geradasAntes);
    });

    it('categoria arquivada suspende, e a razão aponta a categoria', async () => {
      await service.create(USER, dto());
      db.categories[0].archivedAt = new Date();

      const umMesDepois = new Date(RELOGIO_DA_SUITE);
      umMesDepois.setUTCMonth(umMesDepois.getUTCMonth() + 1);
      jest.setSystemTime(umMesDepois);
      await service.topUp(USER);

      expect(db.rules[0].suspendedReason).toContain('Moradia');
    });

    it('retomar é recusado enquanto a causa continua de pé', async () => {
      await service.create(USER, dto());
      const regra = db.rules[0];
      regra.suspendedAt = new Date();
      regra.suspendedReason = 'x';
      db.accounts[0].archivedAt = new Date();

      await expect(service.resume(regra.id, USER)).rejects.toThrow(
        ConflictException,
      );
    });

    /**
     * Voltar é ATO EXPLÍCITO. Se a regra se retomasse sozinha ao
     * desarquivar a conta, meses de ocorrências apareceriam de uma vez
     * sem ninguém ter pedido — e o dono descobriria pelo total do mês.
     */
    it('desarquivar NÃO retoma sozinho; o /resume retoma e volta a gerar', async () => {
      await service.create(USER, dto());
      const regra = db.rules[0];
      db.accounts[0].archivedAt = new Date();

      const umMesDepois = new Date(RELOGIO_DA_SUITE);
      umMesDepois.setUTCMonth(umMesDepois.getUTCMonth() + 1);
      jest.setSystemTime(umMesDepois);
      await service.topUp(USER);
      const suspensa = ocorrencias().length;

      db.accounts[0].archivedAt = null;
      await service.topUp(USER);
      expect(ocorrencias()).toHaveLength(suspensa);

      await service.resume(regra.id, USER);
      expect(ocorrencias().length).toBeGreaterThan(suspensa);
      expect(db.rules[0].suspendedAt).toBeNull();
    });
  });

  describe('exclusão da regra', () => {
    it('as futuras somem, as passadas ficam COM o vínculo', async () => {
      await service.create(USER, dto());
      const regra = db.rules[0];
      const passada = ocorrencias()[0];
      passada.status = TransactionStatus.PAID;

      const recibo = await service.remove(regra.id, USER);

      expect(recibo.removedOccurrences).toBe(HORIZONTE_MESES);
      const sobreviventes = ocorrencias();
      expect(sobreviventes).toHaveLength(1);
      // O vínculo NÃO é nulado: perderia "esta despesa era o aluguel", e
      // uma regra recriada depois seria indistinguível da antiga.
      expect(sobreviventes[0].recurrenceId).toBe(regra.id);
      expect(db.rules[0].deletedAt).toBeInstanceOf(Date);
    });
  });

  describe('recusas de criação', () => {
    it('começar num mês que já passou é 400 — a regra não fabrica dívida', async () => {
      await expect(
        service.create(USER, dto({ startDate: '2026-01-01' })),
      ).rejects.toThrow(BadRequestException);
    });

    it('fim por data E por contagem juntos é 400', async () => {
      await expect(
        service.create(
          USER,
          dto({ endDate: '2027-01-01', maxOccurrences: 12 }),
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('conta de caixa sem vencimento é 400; cartão COM vencimento é 400', async () => {
      await expect(
        service.create(USER, dto({ firstDueDate: undefined })),
      ).rejects.toThrow(BadRequestException);

      await montar({
        accounts: [
          conta({ type: AccountType.CREDIT_CARD, closingDay: 25, dueDay: 5 }),
        ],
      });
      await expect(
        service.create(USER, dto({ firstDueDate: '2026-09-10' })),
      ).rejects.toThrow(BadRequestException);
    });

    it('cartão com início no dia 29 é 400: fevereiro colidiria', async () => {
      await montar({
        accounts: [
          conta({ type: AccountType.CREDIT_CARD, closingDay: 28, dueDay: 1 }),
        ],
      });

      await expect(
        service.create(
          USER,
          dto({ startDate: '2026-09-29', firstDueDate: undefined }),
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('conta arquivada é 409 na criação, e não uma regra que nasce morta', async () => {
      await montar({ accounts: [conta({ archivedAt: new Date() })] });
      await expect(service.create(USER, dto())).rejects.toThrow(
        ConflictException,
      );
    });
  });

  /**
   * ⚠️ SUSPENDER NA HORA DO ARQUIVAMENTO — o defeito visto MEDINDO A TELA.
   *
   * Ao arquivar a conta, a resposta já dizia "1 regra para de gerar", no
   * presente, e a regra continuava marcada como ativa: a tela mostrava o
   * horizonte normalmente, e ela só se suspendia quando o horizonte
   * precisasse avançar — o que pode levar até um mês.
   */
  describe('suspensão na hora do arquivamento', () => {
    it('marca as ativas da conta e devolve quantas foram', async () => {
      await service.create(USER, dto());

      const quantas = await service.suspendByAccount(USER, 1, 'Corrente');

      expect(quantas).toBe(1);
      expect(db.rules[0].suspendedAt).toBeInstanceOf(Date);
      expect(db.rules[0].suspendedReason).toContain('Corrente');
    });

    /** Já suspensa não conta de novo: anunciaria uma consequência que já aconteceu. */
    it('não conta a que já estava suspensa', async () => {
      await service.create(USER, dto());
      db.rules[0].suspendedAt = new Date();
      db.rules[0].suspendedReason = 'x';

      expect(await service.suspendByAccount(USER, 1, 'Corrente')).toBe(0);
    });

    it('não alcança regra de OUTRA conta', async () => {
      await service.create(USER, dto());

      expect(await service.suspendByAccount(USER, 999, 'Outra')).toBe(0);
      expect(db.rules[0].suspendedAt).toBeNull();
    });

    /**
     * A razão é a MESMA que o gerador escreveria. Duas cópias divergiriam na
     * primeira reescrita, e a pessoa veria motivos diferentes para a mesma
     * coisa conforme por onde passou.
     */
    it('a razão do arquivamento é a mesma que o gerador produz', async () => {
      await service.create(USER, dto());
      const pelaPorta = await (async () => {
        await service.suspendByAccount(USER, 1, 'Corrente');
        return db.rules[0].suspendedReason;
      })();

      // Agora pelo gerador: regra nova, conta arquivada, top-up.
      await montar({ accounts: [conta({ archivedAt: new Date() })] });
      const regra = {
        id: 1,
        userId: USER,
        accountId: 1,
        categoryId: 5,
        suspendedAt: null,
        materializedThrough: null,
        intervalMonths: 1,
        startDate: '2026-09-01',
        firstDueDate: '2026-09-10',
        endDate: null,
        maxOccurrences: null,
        amount: new Decimal('10'),
        description: 'x',
        type: RecurrenceKind.EXPENSE,
        notes: null,
        deletedAt: null,
      } as unknown as RecurrenceRule;
      db.rules.push(regra);
      await service.topUp(USER);

      expect(db.rules[0].suspendedReason).toBe(pelaPorta);
    });
  });
});
