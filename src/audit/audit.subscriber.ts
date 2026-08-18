import { Injectable, Logger } from '@nestjs/common';
import {
  DataSource,
  EntitySubscriberInterface,
  InsertEvent,
  ObjectLiteral,
  QueryDeepPartialEntity,
  QueryRunner,
  RemoveEvent,
  SoftRemoveEvent,
  TransactionCommitEvent,
  TransactionRollbackEvent,
  UpdateEvent,
} from 'typeorm';
import {
  AuditAction,
  AuditedEntity,
  AuditLog,
} from './entities/audit-log.entity';
import { AuditChanges, buildAuditChanges } from './utils/audit-diff.util';

/** Chave do buffer pendurado no queryRunner da transação de negócio. */
const BUFFER_KEY = 'auditBuffer';

type PendingAuditLog = Pick<
  AuditLog,
  'userId' | 'entityName' | 'entityId' | 'action' | 'changes'
>;

/**
 * Captura CREATE/UPDATE/DELETE das entities da allow-list (ver AuditedEntity).
 *
 * Duas decisões que sustentam o desenho:
 *
 * 1. Subscriber, e não chamada explícita em cada service: auditoria que
 *    depende de alguém lembrar de chamá-la é auditoria que um dia falta.
 *    Endpoint novo que salve uma entity auditada já nasce auditado.
 *
 * 2. A gravação do log NÃO acontece na transação do negócio. Se acontecesse,
 *    o requisito "auditoria nunca derruba a operação principal" seria
 *    impossível de cumprir: no Postgres, um comando que falha aborta a
 *    transação inteira, então engolir o erro com try/catch não salvaria o
 *    commit do negócio — ele já teria morrido junto. Por isso o subscriber
 *    apenas ENFILEIRA no queryRunner e faz o flush em afterTransactionCommit,
 *    numa conexão separada (dataSource.manager). Efeito colateral desejável:
 *    transação revertida não deixa log de algo que não aconteceu.
 *
 * Consequência a conhecer: `softDelete()`/`delete()` por critério não emitem
 * evento de entity nenhum — quem exclui registro auditado precisa usar
 * `softRemove(entity)`/`remove(entity)`. Os call sites já foram convertidos.
 */
@Injectable()
export class AuditSubscriber implements EntitySubscriberInterface {
  private readonly logger = new Logger(AuditSubscriber.name);

  constructor(private readonly dataSource: DataSource) {
    dataSource.subscribers.push(this);
  }

  afterInsert(event: InsertEvent<ObjectLiteral>): Promise<void> | void {
    return this.capture(event, AuditAction.CREATE, null, event.entity);
  }

  afterUpdate(event: UpdateEvent<ObjectLiteral>): Promise<void> | void {
    return this.capture(
      event,
      AuditAction.UPDATE,
      event.databaseEntity ?? null,
      event.entity ?? null,
    );
  }

  afterSoftRemove(event: SoftRemoveEvent<ObjectLiteral>): Promise<void> | void {
    return this.captureRemoval(event);
  }

  afterRemove(event: RemoveEvent<ObjectLiteral>): Promise<void> | void {
    return this.captureRemoval(event);
  }

  async afterTransactionCommit(event: TransactionCommitEvent): Promise<void> {
    const pending = this.takeBuffer(event.queryRunner);
    if (pending.length > 0) await this.write(pending);
  }

  afterTransactionRollback(event: TransactionRollbackEvent): void {
    this.takeBuffer(event.queryRunner);
  }

  private captureRemoval(
    event: RemoveEvent<ObjectLiteral>,
  ): Promise<void> | void {
    // No DELETE o que interessa é o estado final do registro, então ele vai
    // inteiro no `before` — `databaseEntity` é o estado carregado do banco.
    return this.capture(
      event,
      AuditAction.DELETE,
      event.databaseEntity ?? event.entity ?? null,
      null,
    );
  }

  private capture(
    event: {
      metadata: {
        targetName: string;
        columns: { propertyName: string; scale?: number }[];
      };
      queryRunner: QueryRunner;
    },
    action: AuditAction,
    before: ObjectLiteral | null,
    after: ObjectLiteral | null,
  ): Promise<void> | void {
    try {
      const entityName = event.metadata.targetName;
      if (!isAudited(entityName)) return;

      const source = after ?? before;
      const userId = source?.userId as string | undefined;
      const entityId = source?.id as string | undefined;
      if (!userId || !entityId) return;

      // A escala vai junto com o nome: o diff quantiza o Decimal pela escala
      // da coluna antes de comparar, para o log guardar o valor que a coluna
      // guarda (e não o valor em memória, que pode ter mais casas).
      const fields = event.metadata.columns.map((c) => ({
        name: c.propertyName,
        scale: c.scale,
      }));
      const changes: AuditChanges = buildAuditChanges(fields, before, after);

      // Nada mudou de fato (ex.: renomear carteira para o mesmo nome, ou
      // re-salvar meta já promovida) — não vira linha de auditoria.
      if (Object.keys(changes).length === 0) return;

      const row: PendingAuditLog = {
        userId,
        entityName,
        entityId,
        action,
        changes,
      };

      if (event.queryRunner.isTransactionActive) {
        this.buffer(event.queryRunner).push(row);
        return;
      }

      return this.write([row]);
    } catch (error) {
      // Capturar auditoria jamais pode derrubar a operação principal.
      this.logger.error(
        `Falha ao montar log de auditoria (${action}): ${describe(error)}`,
      );
    }
  }

  private buffer(queryRunner: QueryRunner): PendingAuditLog[] {
    const data = queryRunner.data as Record<string, unknown>;
    if (!Array.isArray(data[BUFFER_KEY])) data[BUFFER_KEY] = [];
    return data[BUFFER_KEY] as PendingAuditLog[];
  }

  private takeBuffer(queryRunner: QueryRunner): PendingAuditLog[] {
    const data = queryRunner.data as Record<string, unknown>;
    const pending = data[BUFFER_KEY];
    delete data[BUFFER_KEY];
    return Array.isArray(pending) ? (pending as PendingAuditLog[]) : [];
  }

  /**
   * Grava em conexão própria (dataSource.manager), fora da transação de
   * negócio — que a esta altura já commitou. Falha aqui é registrada em log
   * de erro e morre aqui: perder a auditoria é ruim, derrubar o lançamento
   * do usuário é pior.
   */
  private async write(rows: PendingAuditLog[]): Promise<void> {
    try {
      // O cast é por causa do `changes`: QueryDeepPartialEntity recursa
      // dentro do Record do jsonb e não reconhece o objeto pronto. O valor
      // gravado é exatamente o tipo da coluna.
      await this.dataSource
        .getRepository(AuditLog)
        .insert(rows as QueryDeepPartialEntity<AuditLog>[]);
    } catch (error) {
      this.logger.error(
        `Falha ao gravar ${rows.length} log(s) de auditoria — a operação de ` +
          `negócio não foi afetada: ${describe(error)}`,
      );
    }
  }
}

function isAudited(entityName: string): boolean {
  return (Object.values(AuditedEntity) as string[]).includes(entityName);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
