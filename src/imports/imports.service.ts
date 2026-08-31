import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import { ImportBatch, ImportSource } from './entities/import-batch.entity';
import { Asset } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import {
  Operation,
  OperationType,
} from '../operations/entities/operation.entity';
import {
  calculatePosition,
  InsufficientCustodyError,
} from '../operations/utils/position-calculator.util';
import { parseCsv } from './utils/csv.util';
import {
  ColumnMapping,
  detectMapping,
  guessAssetClass,
  isFractionalMarket,
  missingFields,
  normalizeTicker,
  parseBrazilianDate,
  parseBrazilianNumber,
  parseSide,
} from './utils/b3-mapping.util';
import {
  ConfirmImportDto,
  NoteCostDto,
  PreviewImportDto,
} from './dto/import-b3.dto';
import { ImportPositionPreview } from './dto/import-b3.dto';
import {
  ImportPreview,
  ImportResult,
  NoteCostSummary,
  ParsedTrade,
  RejectedRow,
} from './imports.types';
import { allocateByValue, noteKey } from './utils/note-costs.util';
import { conflict, semCampo } from '../common/http/conflict';
import { dataBr } from '../common/text/pt-br';

export interface UploadedCsv {
  originalname: string;
  buffer: Buffer;
}

/**
 * Os dois avisos que a tela é OBRIGADA a mostrar, e que o `confirm` exige
 * que tenham sido lidos.
 *
 * O primeiro é o que o usuário pediu: o relatório de negociação não traz
 * evento corporativo, e desdobramento, grupamento e bonificação MUDAM o
 * preço médio. Importar só negociação e tratar como histórico completo
 * produz preço médio errado com aparência de correto.
 *
 * O segundo apareceu ao ler o formato, e é da mesma família: o relatório
 * também não traz CORRETAGEM. Como taxa entra no custo da compra, todo
 * lote nasce com preço médio ligeiramente SUBESTIMADO. É um erro pequeno,
 * silencioso e cumulativo — a mesma classe que a ponte de caixa evitou ao
 * usar o valor financeiro efetivo em vez de quantidade × preço.
 */
/**
 * LIMITES DE TAMANHO. O multer bufferiza o arquivo inteiro em memória e o
 * parser materializa todas as linhas: sem teto, um arquivo grande derruba
 * o serviço no free tier do Render (512 MB), e não só a importação.
 *
 * - 2 MB: uma linha do relatório da B3 tem ~100 bytes, então isto são
 *   ~20 mil negócios — mais que uma década de investidor pessoal. Com o
 *   parse, 2 MB viram algo como 20 MB de string e objetos em JS, que cabe
 *   folgado.
 * - 10.000 linhas: o teto de bytes não protege de um arquivo patológico
 *   com muitas linhas minúsculas.
 * - 500 negócios e 100 rejeições ecoados na RESPOSTA: quem chamou já tem
 *   o arquivo; o que a resposta precisa carregar é a conferência e os
 *   problemas. O pior caso é justamente o mapeamento errado, em que TODA
 *   linha é rejeitada. Os dois vêm com a contagem total e um sinalizador
 *   de truncado — número escondido é pior que número grande.
 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_ROWS = 10_000;
export const MAX_ECHOED_TRADES = 500;
export const MAX_ECHOED_REJECTED = 100;

export const CORPORATE_EVENTS_WARNING =
  'EVENTOS CORPORATIVOS NÃO SÃO IMPORTADOS. O relatório de negociação da B3 ' +
  'lista apenas compras e vendas. Desdobramento, grupamento e bonificação ' +
  'alteram o preço médio e precisam ser lançados à mão, como operações. Se a ' +
  'posição conferida abaixo divergir do extrato da corretora, é ' +
  'provavelmente isso que está faltando.';

export const IMPORT_WARNINGS = [CORPORATE_EVENTS_WARNING];

@Injectable()
export class ImportsService {
  constructor(
    @InjectRepository(ImportBatch)
    private readonly batches: Repository<ImportBatch>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    private readonly dataSource: DataSource,
  ) {}

  async preview(
    userId: number,
    file: UploadedCsv,
    dto: PreviewImportDto,
  ): Promise<ImportPreview> {
    const { hash, table, mapping, trades, rejected, fractionalSeen } =
      this.parseFile(file, dto);

    const existingBatch = await this.batches.findOne({
      where: { userId, fileHash: hash, undoneAt: IsNull() },
    });
    if (existingBatch) {
      throw conflict(
        `Este arquivo já foi importado em ${dataBr(existingBatch.createdAt)} ` +
          `(lote ${existingBatch.id}). Desfaça aquele lote para importá-lo de novo.`,
        'file',
      );
    }

    const noteCosts = this.applyNoteCosts(trades, mapping, dto.noteCosts ?? []);
    const plan = await this.buildPlan(userId, trades, dto);
    const withoutFees = trades.filter((trade) => trade.fees === null).length;

    return {
      fileName: file.originalname,
      fileHash: hash,
      headers: table.headers,
      columnMapping: mapping,
      rowCount: table.rows.length,
      importable: plan.toCreate.length,
      duplicates: plan.duplicates,
      rejected: rejected.slice(0, MAX_ECHOED_REJECTED),
      rejectedCount: rejected.length,
      rejectedTruncated: rejected.length > MAX_ECHOED_REJECTED,
      noteCosts,
      tradesWithoutFees: withoutFees,
      newAssets: plan.newAssets,
      newCustodians: plan.newCustodians,
      positions: plan.positions,
      warnings: this.warningsFor(
        mapping,
        fractionalSeen,
        withoutFees,
        trades.length,
      ),
      trades: trades.slice(0, MAX_ECHOED_TRADES),
      tradesTruncated: trades.length > MAX_ECHOED_TRADES,
    };
  }

  async confirm(
    userId: number,
    file: UploadedCsv,
    dto: ConfirmImportDto,
  ): Promise<ImportResult> {
    if (dto.cashAccountId) {
      throw new BadRequestException(
        'Importação não movimenta caixa, de propósito. O saldo inicial da ' +
          'conta já embute o efeito das compras e vendas passadas: gerar as ' +
          'transferências aqui tiraria o mesmo dinheiro duas vezes. Ligue ao ' +
          'caixa apenas as operações novas, ao registrá-las.',
      );
    }
    if (!dto.acknowledgedWarnings) {
      throw new BadRequestException(
        'Confirme a leitura dos avisos antes de importar — em especial ' +
          'o de que eventos corporativos NÃO são importados e precisam ser ' +
          'lançados à mão, sem o que o preço médio fica errado.',
      );
    }

    const { hash, mapping, trades, fractionalSeen } = this.parseFile(file, dto);
    if (hash !== dto.fileHash) {
      throw conflict(
        'O arquivo enviado não é o mesmo que foi conferido no preview ' +
          '(hash diferente). Refaça o preview antes de confirmar.',
        'file',
      );
    }

    const existingBatch = await this.batches.findOne({
      where: { userId, fileHash: hash, undoneAt: IsNull() },
    });
    if (existingBatch) {
      throw conflict(
        `Este arquivo já foi importado (lote ${existingBatch.id}). Desfaça ` +
          'aquele lote para importá-lo de novo.',
        'file',
      );
    }

    const noteCosts = this.applyNoteCosts(trades, mapping, dto.noteCosts ?? []);
    const plan = await this.buildPlan(userId, trades, dto);
    const withoutFees = trades.filter((trade) => trade.fees === null).length;
    if (plan.toCreate.length === 0) {
      throw new BadRequestException(
        'Nenhuma operação nova para importar: todas as linhas do arquivo já ' +
          'existem no ledger ou foram rejeitadas.',
      );
    }

    // Tudo numa transação: lote, cadastros criados e operações. Um import
    // pela metade seria pior que nenhum — o preço médio sairia de um
    // histórico truncado, e nada acusaria.
    return this.dataSource.transaction(async (manager) => {
      const batch = await manager.getRepository(ImportBatch).save(
        manager.getRepository(ImportBatch).create({
          userId,
          source: ImportSource.B3_NEGOTIATION,
          fileName: file.originalname,
          fileHash: hash,
          rowCount: trades.length,
          operationCount: plan.toCreate.length,
        }),
      );

      const assetIds = await this.ensureAssets(manager, userId, plan, batch.id);
      const custodianIds = await this.ensureCustodians(
        manager,
        userId,
        plan,
        batch.id,
        dto.custodianIds,
      );

      const rows = plan.toCreate.map((trade) =>
        manager.getRepository(Operation).create({
          userId,
          assetId: assetIds.get(trade.ticker)!,
          custodianId: custodianIds.get(trade.institution.toLowerCase())!,
          type: trade.type,
          operationDate: trade.date,
          quantity: new Decimal(trade.quantity),
          unitPrice: new Decimal(trade.unitPrice),
          // Da coluna, ou a parte que coube no rateio da nota. `null`
          // quando não veio nenhuma das duas — e aí o preço médio desta
          // operação nasce abaixo do real, que é o que o aviso diz.
          fees: trade.fees === null ? null : new Decimal(trade.fees),
          splitRatioFrom: null,
          splitRatioTo: null,
          bonusQuantity: null,
          bonusCostValue: null,
          totalAmount: null,
          notes: null,
          importBatchId: batch.id,
        }),
      );
      await manager.getRepository(Operation).save(rows);

      return {
        batchId: batch.id,
        fileName: file.originalname,
        operationCount: rows.length,
        duplicatesIgnored: plan.duplicates,
        createdAssets: plan.newAssets.map((a) => a.ticker),
        createdCustodians: plan.newCustodians.map((c) => c.name),
        positions: plan.positions,
        noteCosts,
        tradesWithoutFees: withoutFees,
        warnings: this.warningsFor(
          mapping,
          fractionalSeen,
          withoutFees,
          trades.length,
        ),
      };
    });
  }

  findAll(userId: number): Promise<ImportBatch[]> {
    return this.batches.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Desfaz o lote inteiro: operações, e também os ativos e corretoras que
   * a importação criou — mapeamento errado inventa cadastro, e deixar isso
   * para trás sujaria o catálogo permanentemente.
   *
   * RECUSA se a remoção deixar custódia negativa. O caso real: importei o
   * histórico, lancei uma venda à mão em cima dele, e agora desfaço o
   * lote. Sem a checagem, `calculatePosition` passaria a estourar em toda
   * leitura de portfólio e de apuração — o ledger ficaria impossível de
   * ler, e a causa estaria três passos atrás.
   */
  async undo(id: number, userId: number): Promise<void> {
    const batch = await this.batches.findOne({ where: { id, userId } });
    if (!batch)
      throw new NotFoundException('Lote de importação não encontrado');
    if (batch.undoneAt) {
      throw conflict(
        'Este lote já foi desfeito',
        semCampo('estado-ja-aplicado'),
      );
    }

    const imported = await this.operations.find({
      where: { userId, importBatchId: id },
    });
    await this.assertRemovalKeepsLedgerValid(userId, imported);

    await this.dataSource.transaction(async (manager) => {
      if (imported.length > 0) {
        await manager.getRepository(Operation).softRemove(imported);
      }

      // Cadastros criados pelo lote saem depois das operações, e só se
      // ninguém mais os referencia: um ativo que o usuário passou a usar
      // à mão deixa de ser lixo do import e fica.
      const operationsRepo = manager.getRepository(Operation);

      const importedAssets = await manager
        .getRepository(Asset)
        .find({ where: { userId, importBatchId: id } });
      for (const asset of importedAssets) {
        const stillUsed = await operationsRepo.count({
          where: { userId, assetId: asset.id },
        });
        if (stillUsed === 0) {
          await manager.getRepository(Asset).softRemove(asset);
        }
      }

      const importedCustodians = await manager
        .getRepository(Custodian)
        .find({ where: { userId, importBatchId: id } });
      for (const custodian of importedCustodians) {
        const stillUsed = await operationsRepo.count({
          where: { userId, custodianId: custodian.id },
        });
        if (stillUsed === 0) {
          await manager.getRepository(Custodian).softRemove(custodian);
        }
      }

      batch.undoneAt = new Date();
      await manager.getRepository(ImportBatch).save(batch);
    });
  }

  private async assertRemovalKeepsLedgerValid(
    userId: number,
    imported: Operation[],
  ): Promise<void> {
    const pairs = new Map<string, { assetId: number; custodianId: number }>();
    for (const op of imported) {
      pairs.set(`${op.assetId}|${op.custodianId}`, {
        assetId: op.assetId,
        custodianId: op.custodianId,
      });
    }
    const removedIds = new Set(imported.map((op) => op.id));

    for (const pair of pairs.values()) {
      const remaining = (
        await this.operations.find({ where: { userId, ...pair } })
      ).filter((op) => !removedIds.has(op.id));

      try {
        calculatePosition(remaining);
      } catch (error) {
        if (error instanceof InsufficientCustodyError) {
          throw conflict(
            'Desfazer este lote deixaria uma venda sem custódia que a ' +
              'sustente (provavelmente lançada à mão depois da importação), ' +
              'e o cálculo de posição passaria a falhar. Remova primeiro as ' +
              'operações que dependem do histórico importado.',
            semCampo('quebraria-o-ledger'),
          );
        }
        throw error;
      }
    }
  }

  private parseFile(file: UploadedCsv, dto: PreviewImportDto) {
    const hash = createHash('sha256').update(file.buffer).digest('hex');
    const table = parseCsv(file.buffer.toString('utf8'));

    if (table.headers.length === 0) {
      throw new BadRequestException('Arquivo vazio ou sem cabeçalho');
    }
    if (table.rows.length > MAX_ROWS) {
      throw new BadRequestException(
        `O arquivo tem ${table.rows.length} linhas e o limite é ${MAX_ROWS}. ` +
          'Divida o período em arquivos menores e importe um por vez — cada ' +
          'um vira um lote próprio, que pode ser desfeito separadamente.',
      );
    }

    const mapping: ColumnMapping = {
      ...detectMapping(table.headers),
      ...(dto.columnMapping ?? {}),
    };

    const missing = missingFields(mapping);
    if (missing.length > 0) {
      // Devolve os cabeçalhos em vez de adivinhar: o formato do relatório
      // da B3 não é estável, e um mapeamento chutado produziria um ledger
      // inteiro errado com aparência de correto.
      throw new BadRequestException({
        message:
          'Não consegui identificar todas as colunas necessárias. Indique ' +
          'qual coluna do arquivo corresponde a cada uma que faltou.',
        missingFields: missing,
        headers: table.headers,
        detected: mapping,
      });
    }

    const index = (field: keyof ColumnMapping): number =>
      table.headers.indexOf(mapping[field]!);

    const trades: ParsedTrade[] = [];
    const rejected: RejectedRow[] = [];
    let fractionalSeen = false;

    table.rows.forEach((row, i) => {
      const line = i + 1;
      const cell = (field: keyof ColumnMapping): string => {
        const at = index(field);
        return at === -1 ? '' : (row[at] ?? '');
      };

      const date = parseBrazilianDate(cell('date'));
      const type = parseSide(cell('side'));
      const quantity = parseBrazilianNumber(cell('quantity'));
      const unitPrice = parseBrazilianNumber(cell('unitPrice'));
      const rawTicker = cell('ticker');

      const problem = !date
        ? `data inválida: "${cell('date')}"`
        : !type
          ? `tipo de movimentação não reconhecido: "${cell('side')}"`
          : !rawTicker
            ? 'ticker vazio'
            : !quantity || quantity.lessThanOrEqualTo(0)
              ? `quantidade inválida: "${cell('quantity')}"`
              : !unitPrice || unitPrice.lessThanOrEqualTo(0)
                ? `preço inválido: "${cell('unitPrice')}"`
                : null;

      if (problem) {
        rejected.push({ line, reason: problem, raw: row });
        return;
      }

      const fractional = isFractionalMarket(cell('market'));
      if (fractional) fractionalSeen = true;

      // Taxa da COLUNA, quando o arquivo traz. Coluna mapeada mas célula
      // vazia é zero declarado, não ausência: quem mapeou a coluna está
      // dizendo que o arquivo é a fonte das taxas.
      const feesFromColumn = mapping.fees
        ? (parseBrazilianNumber(cell('fees')) ?? new Decimal(0))
        : null;

      trades.push({
        line,
        date: date!,
        type: type!,
        ticker: normalizeTicker(rawTicker, fractional),
        quantity: quantity!.toFixed(8),
        unitPrice: unitPrice!.toFixed(8),
        institution: cell('institution').trim() || 'Não informada',
        fractional,
        fees: feesFromColumn ? feesFromColumn.toFixed(2) : null,
      });
    });

    return { hash, table, mapping, trades, rejected, fractionalSeen };
  }

  /**
   * Distribui o total de cada nota entre os negócios dela, gravando a
   * parte de cada um em `trade.fees`.
   *
   * Recusa `noteCosts` junto com a coluna de taxas: duas fontes de taxa no
   * mesmo import somariam duas vezes, e o erro sairia como preço médio
   * alto demais — do lado oposto do que estamos consertando, e igualmente
   * invisível.
   *
   * Nota que não casa com negócio nenhum é ERRO, não aviso: é quase sempre
   * data ou nome de corretora digitados errado, e passar batido deixaria o
   * custo daquele pregão de fora sem ninguém notar.
   */
  private applyNoteCosts(
    trades: ParsedTrade[],
    mapping: ColumnMapping,
    noteCosts: NoteCostDto[],
  ): NoteCostSummary[] {
    if (noteCosts.length === 0) return [];

    if (mapping.fees) {
      throw new BadRequestException(
        'O arquivo já traz uma coluna de taxas mapeada, então o total das ' +
          'notas de corretagem não é aceito junto: as duas fontes somariam ' +
          'a taxa duas vezes. Use uma ou outra.',
      );
    }

    const byNote = new Map<string, ParsedTrade[]>();
    for (const trade of trades) {
      byNote.set(noteKey(trade.date, trade.institution), [
        ...(byNote.get(noteKey(trade.date, trade.institution)) ?? []),
        trade,
      ]);
    }

    const summaries: NoteCostSummary[] = [];

    for (const note of noteCosts) {
      // Sem corretora, a nota vale para todos os negócios do dia — só é
      // seguro para quem opera numa corretora só, e a descrição do campo
      // diz isso.
      const target = note.institution
        ? (byNote.get(noteKey(note.date, note.institution)) ?? [])
        : trades.filter((trade) => trade.date === note.date);

      if (target.length === 0) {
        throw new BadRequestException(
          `A nota de ${note.date}` +
            (note.institution ? ` (${note.institution})` : '') +
            ' não corresponde a nenhum negócio do arquivo. Confira a data e ' +
            'o nome da corretora — do jeito que estão, o custo desse pregão ' +
            'ficaria de fora sem aviso.',
        );
      }

      const total = new Decimal(note.total);
      const values = target.map((trade) =>
        new Decimal(trade.quantity).times(trade.unitPrice),
      );
      const parts = allocateByValue(total, values);

      target.forEach((trade, i) => {
        // Somar em vez de substituir: duas notas apontando para o mesmo
        // pregão (uma com corretora, outra sem) não podem se sobrescrever
        // em silêncio.
        trade.fees = new Decimal(trade.fees ?? 0).plus(parts[i]).toFixed(2);
      });

      summaries.push({
        date: note.date,
        institution: note.institution ?? 'todas',
        total: total.toFixed(2),
        tradeCount: target.length,
        allocated: parts
          .reduce((acc, part) => acc.plus(part), new Decimal(0))
          .toFixed(2),
      });
    }

    return summaries;
  }

  private warningsFor(
    mapping: ColumnMapping,
    fractionalSeen: boolean,
    tradesWithoutFees: number,
    totalTrades: number,
  ): string[] {
    const warnings = [...IMPORT_WARNINGS];

    // O aviso de corretagem agora depende do que foi informado: repetir
    // "as taxas não vêm no arquivo" para quem acabou de informar as notas
    // treinaria a ignorar o aviso.
    if (tradesWithoutFees === totalTrades && totalTrades > 0) {
      warnings.push(
        'NENHUM NEGÓCIO TEM TAXA. A corretagem não vem no relatório da B3 — ' +
          'está na NOTA. Sem ela, o preço médio importado nasce ABAIXO do ' +
          'real e a apuração de IR sai errada. Informe o total de cada nota ' +
          'de corretagem, por pregão e corretora, ou mapeie uma coluna de ' +
          'taxas se o arquivo tiver uma.',
      );
    } else if (tradesWithoutFees > 0) {
      warnings.push(
        `${tradesWithoutFees} de ${totalTrades} negócios ficaram SEM TAXA: ` +
          'o preço médio deles nasce abaixo do real. Faltou informar a nota ' +
          'de corretagem de algum pregão.',
      );
    }

    if (!mapping.market) {
      warnings.push(
        'A coluna de MERCADO não foi mapeada, então tickers do mercado ' +
          'fracionário (ex: PETR4F) NÃO foram unificados com o lote padrão ' +
          '(PETR4). Se o arquivo tiver negócios fracionários, a posição vai ' +
          'aparecer partida em dois ativos e o preço médio de cada um sai ' +
          'errado.',
      );
    } else if (fractionalSeen) {
      warnings.push(
        'Negócios do mercado fracionário foram unificados com o lote padrão ' +
          '(PETR4F vira PETR4): é o mesmo ativo para custódia e preço médio.',
      );
    }

    if (!mapping.institution) {
      warnings.push(
        'A coluna de INSTITUIÇÃO não foi mapeada: tudo será importado numa ' +
          'corretora "Não informada". Como custódia e venda são validadas ' +
          'POR CORRETORA, isso mistura posições de corretoras diferentes.',
      );
    }

    return warnings;
  }

  /**
   * Monta o plano do import sem gravar nada: o que é duplicata, o que
   * precisa ser criado, e qual posição resulta.
   */
  private async buildPlan(
    userId: number,
    trades: ParsedTrade[],
    dto: PreviewImportDto,
  ) {
    const tickers = [...new Set(trades.map((t) => t.ticker))];
    const institutions = [...new Set(trades.map((t) => t.institution))];

    const existingAssets = tickers.length
      ? await this.assets.find({ where: { userId, ticker: In(tickers) } })
      : [];
    const existingCustodians = await this.custodians.find({
      where: { userId },
    });

    const assetByTicker = new Map(existingAssets.map((a) => [a.ticker, a]));
    const custodianByName = new Map(
      existingCustodians.map((c) => [c.name.toLowerCase(), c]),
    );
    const custodianById = new Map(existingCustodians.map((c) => [c.id, c]));

    const newAssets = tickers
      .filter((ticker) => !assetByTicker.has(ticker))
      .map((ticker) => ({
        ticker,
        proposedClass: dto.assetClasses?.[ticker] ?? guessAssetClass(ticker),
        tradeCount: trades.filter((t) => t.ticker === ticker).length,
      }));

    const resolveCustodian = (name: string) => {
      const mapped = dto.custodianIds?.[name];
      if (mapped) {
        const custodian = custodianById.get(mapped);
        if (!custodian) {
          throw new NotFoundException(
            `Corretora ${mapped} (mapeada para "${name}") não encontrada`,
          );
        }
        return custodian;
      }
      return custodianByName.get(name.toLowerCase()) ?? null;
    };

    const newCustodians = institutions
      .filter((name) => !resolveCustodian(name))
      .map((name) => ({
        name,
        tradeCount: trades.filter((t) => t.institution === name).length,
      }));

    // Duplicatas: casa por (par, tipo, data, quantidade, preço) CONTANDO
    // MULTIPLICIDADE. Dois negócios idênticos no mesmo dia são comuns e
    // são dois negócios de verdade — colapsá-los perderia um. O que se
    // ignora é o excedente já existente no ledger, que é o caso de dois
    // exports com período sobreposto.
    const knownAssetIds = [...assetByTicker.values()].map((a) => a.id);
    const existingOps = knownAssetIds.length
      ? await this.operations.find({
          where: { userId, assetId: In(knownAssetIds) },
        })
      : [];

    const seen = new Map<string, number>();
    for (const op of existingOps) {
      const asset = existingAssets.find((a) => a.id === op.assetId);
      const custodian = custodianById.get(op.custodianId);
      if (!asset || !custodian) continue;
      const key = this.tradeKey({
        ticker: asset.ticker,
        institution: custodian.name,
        type: op.type,
        date: op.operationDate,
        quantity: op.quantity?.toFixed(8) ?? '0',
        unitPrice: op.unitPrice?.toFixed(8) ?? '0',
      });
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }

    const toCreate: ParsedTrade[] = [];
    let duplicates = 0;
    for (const trade of trades) {
      const key = this.tradeKey(trade);
      const remaining = seen.get(key) ?? 0;
      if (remaining > 0) {
        seen.set(key, remaining - 1);
        duplicates++;
        continue;
      }
      toCreate.push(trade);
    }

    const positions = this.buildPositions(
      userId,
      toCreate,
      existingOps,
      existingAssets,
      custodianById,
      resolveCustodian,
    );

    return { toCreate, duplicates, newAssets, newCustodians, positions };
  }

  private tradeKey(trade: {
    ticker: string;
    institution: string;
    type: OperationType;
    date: string;
    quantity: string;
    unitPrice: string;
  }): string {
    return [
      trade.ticker,
      trade.institution.toLowerCase(),
      trade.type,
      trade.date,
      new Decimal(trade.quantity).toFixed(8),
      new Decimal(trade.unitPrice).toFixed(8),
    ].join('|');
  }

  /**
   * A CONFERÊNCIA: quantidade e preço médio resultantes por par, para
   * comparar com o extrato da corretora ANTES de confirmar. Divergência
   * aqui é o sinal de que falta um evento corporativo.
   *
   * Replay do ledger inteiro do par (o que já existe + o que vai entrar),
   * pelo mesmo `calculatePosition` que o portfólio usa — não uma soma
   * paralela, que poderia divergir da que vale.
   */
  private buildPositions(
    userId: number,
    toCreate: ParsedTrade[],
    existingOps: Operation[],
    existingAssets: Asset[],
    custodianById: Map<number, Custodian>,
    resolveCustodian: (name: string) => Custodian | null,
  ): ImportPositionPreview[] {
    const groups = new Map<
      string,
      {
        ticker: string;
        custodianName: string;
        operations: Operation[];
        had: boolean;
      }
    >();
    const now = Date.now();

    for (const trade of toCreate) {
      const custodian = resolveCustodian(trade.institution);
      const key = `${trade.ticker}|${custodian?.id ?? trade.institution}`;
      if (!groups.has(key)) {
        const asset = existingAssets.find((a) => a.ticker === trade.ticker);
        const previous =
          asset && custodian
            ? existingOps.filter(
                (op) =>
                  op.assetId === asset.id && op.custodianId === custodian.id,
              )
            : [];
        groups.set(key, {
          ticker: trade.ticker,
          custodianName: custodian?.name ?? trade.institution,
          operations: [...previous],
          had: previous.length > 0,
        });
      }

      groups.get(key)!.operations.push({
        userId,
        type: trade.type,
        operationDate: trade.date,
        quantity: new Decimal(trade.quantity),
        unitPrice: new Decimal(trade.unitPrice),
        // A conferência tem que refletir o preço médio COM as taxas: é
        // ele que vai ser comparado com o extrato da corretora.
        fees: trade.fees === null ? null : new Decimal(trade.fees),
        // `calculatePosition` desempata negócios do MESMO dia por
        // `createdAt`, e estas operações ainda não existem no banco. A
        // ordem do arquivo é o desempate certo: é a ordem em que a
        // corretora as executou. `now` põe as importadas depois das que
        // já estão no ledger naquele dia, que é a ordem real dos fatos.
        createdAt: new Date(now + trade.line),
      } as Operation);
    }

    return [...groups.values()].map((group) => {
      const preview = new ImportPositionPreview();
      preview.ticker = group.ticker;
      preview.custodianName = group.custodianName;
      preview.hadPreviousPosition = group.had;
      try {
        const position = calculatePosition(group.operations);
        preview.quantity = position.quantity;
        preview.avgPrice = position.avgPrice;
      } catch (error) {
        if (error instanceof InsufficientCustodyError) {
          // Venda sem custódia que a sustente é quase sempre histórico
          // incompleto (o arquivo começa depois da compra). Vira posição
          // zerada com o aviso, em vez de derrubar o preview inteiro.
          preview.quantity = new Decimal(0);
          preview.avgPrice = new Decimal(0);
          return preview;
        }
        throw error;
      }
      return preview;
    });
  }

  private async ensureAssets(
    manager: EntityManager,
    userId: number,
    plan: {
      newAssets: Array<{ ticker: string; proposedClass: Asset['class'] }>;
    },
    batchId: number,
  ): Promise<Map<string, number>> {
    const repo = manager.getRepository(Asset);
    const all = await repo.find({ where: { userId } });
    const byTicker = new Map(all.map((a) => [a.ticker, a.id]));

    for (const novo of plan.newAssets) {
      if (byTicker.has(novo.ticker)) continue;
      const created = await repo.save(
        repo.create({
          userId,
          ticker: novo.ticker,
          name: novo.ticker,
          class: novo.proposedClass,
          currency: 'BRL',
          importBatchId: batchId,
        }),
      );
      byTicker.set(novo.ticker, created.id);
    }
    return byTicker;
  }

  /**
   * Resolve o nome da instituição do ARQUIVO para o id de uma corretora,
   * criando o que faltar. A chave é sempre minúscula: o mesmo nome vem com
   * caixa diferente entre exports, e tratar "XP" e "Xp" como corretoras
   * distintas partiria a custódia em duas — e custódia é validada POR
   * CORRETORA.
   */
  private async ensureCustodians(
    manager: EntityManager,
    userId: number,
    plan: { newCustodians: Array<{ name: string }> },
    batchId: number,
    explicitMapping?: Record<string, number>,
  ): Promise<Map<string, number>> {
    const repo = manager.getRepository(Custodian);
    const existing = await repo.find({ where: { userId } });

    const resolved = new Map<string, number>(
      existing.map((c) => [c.name.toLowerCase(), c.id]),
    );

    // Mapeamento explícito da tela ("XP INVESTIMENTOS CCTVM S/A" -> a XP
    // que já existe) tem precedência sobre o casamento por nome.
    for (const [fileName, custodianId] of Object.entries(
      explicitMapping ?? {},
    )) {
      const target = existing.find((c) => c.id === custodianId);
      if (!target) {
        throw new NotFoundException(
          `Corretora ${custodianId} (mapeada para "${fileName}") não encontrada`,
        );
      }
      resolved.set(fileName.toLowerCase(), target.id);
    }

    for (const novo of plan.newCustodians) {
      const key = novo.name.toLowerCase();
      if (resolved.has(key)) continue;
      const created = await repo.save(
        repo.create({ userId, name: novo.name, importBatchId: batchId }),
      );
      resolved.set(key, created.id);
    }

    return resolved;
  }
}
