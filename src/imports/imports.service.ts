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
import { ConfirmImportDto, PreviewImportDto } from './dto/import-b3.dto';
import { ImportPositionPreview } from './dto/import-b3.dto';
import {
  ImportPreview,
  ImportResult,
  ParsedTrade,
  RejectedRow,
} from './imports.types';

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
export const IMPORT_WARNINGS = [
  'EVENTOS CORPORATIVOS NÃO SÃO IMPORTADOS. O relatório de negociação da B3 ' +
    'lista apenas compras e vendas. Desdobramento, grupamento e bonificação ' +
    'alteram o preço médio e precisam ser lançados à mão em /operations. Se a ' +
    'posição conferida abaixo divergir do extrato da corretora, é ' +
    'provavelmente isso que está faltando.',
  'CORRETAGEM E TAXAS NÃO VÊM NO ARQUIVO. Elas estão na nota de corretagem, ' +
    'que não é importada. As operações nascem sem taxa, então o preço médio ' +
    'fica levemente ABAIXO do real. Corrija na operação quando o valor exato ' +
    'importar (apuração de IR).',
];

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
    userId: string,
    file: UploadedCsv,
    dto: PreviewImportDto,
  ): Promise<ImportPreview> {
    const { hash, table, mapping, trades, rejected, fractionalSeen } =
      this.parseFile(file, dto);

    const existingBatch = await this.batches.findOne({
      where: { userId, fileHash: hash, undoneAt: IsNull() },
    });
    if (existingBatch) {
      throw new ConflictException(
        `Este arquivo já foi importado em ${existingBatch.createdAt.toISOString().slice(0, 10)} ` +
          `(lote ${existingBatch.id}). Desfaça aquele lote para importá-lo de novo.`,
      );
    }

    const plan = await this.buildPlan(userId, trades, dto);

    return {
      fileName: file.originalname,
      fileHash: hash,
      headers: table.headers,
      columnMapping: mapping,
      rowCount: table.rows.length,
      importable: plan.toCreate.length,
      duplicates: plan.duplicates,
      rejected,
      newAssets: plan.newAssets,
      newCustodians: plan.newCustodians,
      positions: plan.positions,
      warnings: this.warningsFor(mapping, fractionalSeen),
      trades,
    };
  }

  async confirm(
    userId: string,
    file: UploadedCsv,
    dto: ConfirmImportDto,
  ): Promise<ImportResult> {
    if (dto.cashAccountId) {
      throw new BadRequestException(
        'Importação não movimenta caixa, de propósito. O saldo inicial da ' +
          'conta já embute o efeito das compras e vendas passadas: gerar as ' +
          'transferências aqui tiraria o mesmo dinheiro duas vezes. Ligue ao ' +
          'caixa apenas as operações novas, por /operations.',
      );
    }
    if (!dto.acknowledgedWarnings) {
      throw new BadRequestException(
        'Confirme a leitura dos avisos (acknowledgedWarnings) — em especial ' +
          'o de que eventos corporativos NÃO são importados e precisam ser ' +
          'lançados à mão, sem o que o preço médio fica errado.',
      );
    }

    const { hash, mapping, trades, fractionalSeen } = this.parseFile(file, dto);
    if (hash !== dto.fileHash) {
      throw new ConflictException(
        'O arquivo enviado não é o mesmo que foi conferido no preview ' +
          '(hash diferente). Refaça o preview antes de confirmar.',
      );
    }

    const existingBatch = await this.batches.findOne({
      where: { userId, fileHash: hash, undoneAt: IsNull() },
    });
    if (existingBatch) {
      throw new ConflictException(
        `Este arquivo já foi importado (lote ${existingBatch.id}). Desfaça ` +
          'aquele lote para importá-lo de novo.',
      );
    }

    const plan = await this.buildPlan(userId, trades, dto);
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
          // Sem taxa: o arquivo não traz corretagem. Ver IMPORT_WARNINGS.
          fees: null,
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
        warnings: this.warningsFor(mapping, fractionalSeen),
      };
    });
  }

  findAll(userId: string): Promise<ImportBatch[]> {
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
  async undo(id: string, userId: string): Promise<void> {
    const batch = await this.batches.findOne({ where: { id, userId } });
    if (!batch)
      throw new NotFoundException('Lote de importação não encontrado');
    if (batch.undoneAt) {
      throw new ConflictException('Este lote já foi desfeito');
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
    userId: string,
    imported: Operation[],
  ): Promise<void> {
    const pairs = new Map<string, { assetId: string; custodianId: string }>();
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
          throw new ConflictException(
            'Desfazer este lote deixaria uma venda sem custódia que a ' +
              'sustente (provavelmente lançada à mão depois da importação), ' +
              'e o cálculo de posição passaria a falhar. Remova primeiro as ' +
              'operações que dependem do histórico importado.',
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
          'Não consegui identificar todas as colunas necessárias. Informe ' +
          'columnMapping para as que faltam.',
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

      trades.push({
        line,
        date: date!,
        type: type!,
        ticker: normalizeTicker(rawTicker, fractional),
        quantity: quantity!.toFixed(8),
        unitPrice: unitPrice!.toFixed(8),
        institution: cell('institution').trim() || 'Não informada',
        fractional,
      });
    });

    return { hash, table, mapping, trades, rejected, fractionalSeen };
  }

  private warningsFor(
    mapping: ColumnMapping,
    fractionalSeen: boolean,
  ): string[] {
    const warnings = [...IMPORT_WARNINGS];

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
    userId: string,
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
    userId: string,
    toCreate: ParsedTrade[],
    existingOps: Operation[],
    existingAssets: Asset[],
    custodianById: Map<string, Custodian>,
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
        fees: null,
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
    userId: string,
    plan: {
      newAssets: Array<{ ticker: string; proposedClass: Asset['class'] }>;
    },
    batchId: string,
  ): Promise<Map<string, string>> {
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
    userId: string,
    plan: { newCustodians: Array<{ name: string }> },
    batchId: string,
    explicitMapping?: Record<string, string>,
  ): Promise<Map<string, string>> {
    const repo = manager.getRepository(Custodian);
    const existing = await repo.find({ where: { userId } });

    const resolved = new Map<string, string>(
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
