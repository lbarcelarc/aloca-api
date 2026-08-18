import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

export enum AuditAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
}

/**
 * Allow-list do que é auditado — fonte única da verdade, lida pelo
 * AuditSubscriber. Auditar uma entity nova é acrescentar uma linha aqui.
 *
 * Estão de fora, de propósito:
 *
 * - Asset, Custodian, Category, Wallet: cadastros de apoio, cuja alteração
 *   não muda número calculado. Sobre Asset especificamente há uma ressalva
 *   registrada em `assets/dto/update-asset.dto.ts` — se `class`/`ticker`
 *   deixarem de ser imutáveis, ou `currency` passar a entrar em cálculo,
 *   ele precisa entrar nesta lista.
 * - TaxMonthlyAssessment: é cache derivado. `TaxService.syncAssessments`
 *   faz upsert das linhas a cada consulta do relatório; auditá-lo geraria
 *   enxurrada de UPDATE sem informação nova, já que a causa de qualquer
 *   mudança está nas operations — essas sim auditadas.
 * - AllocationTarget: muda a recomendação do rebalanceamento, mas a
 *   recomendação é recalculada do alvo atual a cada chamada; não há passado
 *   a reconstruir.
 * - User e RefreshToken: nunca auditados. Além de não estarem aqui, os
 *   campos sensíveis são barrados por nome no diff (ver audit-diff.util).
 */
export enum AuditedEntity {
  Operation = 'Operation',
  FixedIncomeApplication = 'FixedIncomeApplication',
  Transaction = 'Transaction',
  PositionWalletAssignment = 'PositionWalletAssignment',
  Goal = 'Goal',
}

@Entity('audit_logs')
@Index('ix_audit_record', ['userId', 'entityName', 'entityId', 'createdAt'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * Dono do registro auditado. É o "quem" e, ao mesmo tempo, o filtro
   * multi-tenant da consulta. Num app de usuário único, dono e autor da
   * alteração são a mesma pessoa; um `actorUserId` de verdade exigiria
   * contexto de request (AsyncLocalStorage) e só faz sentido se o projeto
   * virar multiusuário.
   */
  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  /** varchar, não enum do Postgres: auditar entity nova não deve exigir ALTER TYPE. */
  @Column({ type: 'varchar', length: 40 })
  entityName: string;

  /**
   * Sem FK para o registro auditado, de propósito: o log precisa sobreviver
   * ao registro — inclusive ao hard delete de Goal.
   */
  @Column({ type: 'uuid' })
  entityId: string;

  @Column({ type: 'enum', enum: AuditAction })
  action: AuditAction;

  /**
   * `{ campo: { before, after } }`, só com os campos que mudaram.
   * CREATE tem `before: null`; DELETE tem `after: null` (e portanto guarda
   * o estado final do registro). Valores monetários entram como string
   * (`Decimal.toString()`), nunca como número — jsonb com float perderia
   * exatidão, que é o oposto do ponto de existir a auditoria.
   */
  @Column({ type: 'jsonb' })
  changes: Record<string, { before: unknown; after: unknown }>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  // Sem updatedAt e sem deletedAt: linha de auditoria é imutável.
}
