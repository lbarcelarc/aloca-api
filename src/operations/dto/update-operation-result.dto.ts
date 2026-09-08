import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Operation } from '../entities/operation.entity';
import { OperationCashMovement } from './operation-cash-movement.dto';

export enum CashMovementChange {
  /** A operação não tinha e continua sem movimento de caixa. */
  NONE = 'NONE',
  /** Ganhou `cashAccountId`: a TRANSFER nasceu agora. */
  CREATED = 'CREATED',
  /** Valor, data ou conta mudaram na linha que já existia. */
  UPDATED = 'UPDATED',
  /** Perdeu `cashAccountId`: a TRANSFER foi removida. */
  REMOVED = 'REMOVED',
  /** Tinha movimento, e nada na edição o afetou. */
  UNCHANGED = 'UNCHANGED',
}

/**
 * A edição responde mais que a operação porque ela tem CONSEQUÊNCIA fora
 * do ledger, e consequência silenciosa é o que este projeto evita: o
 * movimento de caixa mudou (ou não), a série de patrimônio ficou velha, a
 * apuração do ano mudou, e a linha pode ter deixado de pertencer ao lote
 * de importação. Nada disso é inferível do objeto editado.
 */
export class UpdateOperationResult {
  @ApiProperty({ type: Operation })
  operation: Operation & { cashMovement: OperationCashMovement | null };

  @ApiProperty({
    enum: CashMovementChange,
    description:
      'O que aconteceu com a TRANSFER vinculada. Os quatro casos da ' +
      'sincronização são visíveis aqui: CREATED, UPDATED, REMOVED e ' +
      'UNCHANGED/NONE.',
  })
  cashMovementChange: CashMovementChange;

  @ApiProperty({
    example: false,
    description:
      'true quando a operação vinha de uma importação e foi DESVINCULADA ' +
      'do lote por esta edição. A partir daí, DELETE /imports/:id não a ' +
      'remove mais: o valor gravado passou a ser o que o usuário digitou, ' +
      'não o que o arquivo dizia.',
  })
  detachedFromImportBatch: boolean;

  @ApiPropertyOptional({
    example:
      'A série de patrimônio tem 3 mês(es) com snapshot em 2026-03 ou depois...',
    description:
      'Presente quando existem snapshots gravados no mês da operação ou ' +
      'depois. MESMA forma do `staleMonthsWarning` do snapshot: avisa e ' +
      'não regrava — o backfill percorre a série inteira e é decisão de ' +
      'quem chama.',
  })
  snapshotStaleWarning?: string;

  @ApiPropertyOptional({
    example:
      'Na data-ex 05/07/2026 não havia PETR4 em custódia em XP. Isso é ' +
      'compatível com duas coisas, e as duas dão o mesmo número...',
    description:
      'Só em dividendo e JCP, e OMITIDO quando não há o que conferir. ' +
      'PERGUNTA, nunca recusa: a data-ex pode ser a data de pagamento ' +
      'digitada no lugar errado, ou o papel podia estar em outra ' +
      'corretora naquele dia. Data-ex errada FABRICA ganho no mês.',
  })
  custodyHint?: string;

  @ApiPropertyOptional({
    example: 'A apuração de ações/BDR mudou a partir de 2026-03...',
    description:
      'Presente quando a operação editada pode alterar a apuração fiscal. ' +
      'Não é cache a invalidar (a apuração é recalculada do ledger a cada ' +
      'consulta): é aviso de que um DARF já emitido pode ter mudado.',
  })
  taxAssessmentWarning?: string;
}
