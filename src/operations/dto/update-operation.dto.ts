import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
  IsInt,
} from 'class-validator';
import { Type } from 'class-transformer';

const QTY_REGEX = /^\d{1,18}(\.\d{1,8})?$/;
const PRICE_REGEX = /^\d{1,18}(\.\d{1,8})?$/;
const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * Campo que existe no DTO só para ser RECUSADO com a razão escrita.
 *
 * O `forbidNonWhitelisted` global já recusaria `assetId` — mas com
 * "property assetId should not exist", que informa que não passa e não
 * informa o que fazer. É a mesma escolha do `UpdateTransactionDto`, que
 * declara `destinationAccountId` para poder dizer por que ele não cabe
 * ali, em vez de ignorá-lo em silêncio.
 */
@ValidatorConstraint({ name: 'imutavelNaEdicao', async: false })
class ImutavelNaEdicao implements ValidatorConstraintInterface {
  validate(): boolean {
    return false;
  }

  defaultMessage(args: ValidationArguments): string {
    return args.constraints[0] as string;
  }
}

const REASON_IDENTITY =
  'Trocar o ativo ou a corretora de uma operação já registrada não é ' +
  'edição, é outra operação: a custódia e o preço médio são calculados ' +
  'POR PAR (ativo, corretora), então mover a linha reescreveria dois ' +
  'ledgers de uma vez — o par que perdeu e o par que ganhou. Corretora ' +
  'errada se corrige excluindo a operação e registrando de novo.';

const REASON_TYPE =
  'Trocar o tipo da operação não é edição: cada tipo tem campos e efeito ' +
  'próprios sobre a posição (compra soma custo, split multiplica ' +
  'quantidade, dividendo não toca em nenhum dos dois). Exclua e registre ' +
  'de novo.';

const REASON_SHAPE =
  'Este campo pertence a um tipo de operação que a edição não cobre. ' +
  'Só quantidade, preço unitário, taxas, data, observação e conta do ' +
  'dinheiro são editáveis; split, bonificação e provento se corrigem ' +
  'excluindo e registrando de novo.';

/**
 * Edição de operação — ESCOPO ESTREITO de propósito.
 *
 * Editável: o que é erro de digitação sobre um fato que aconteceu uma vez
 * (quantidade, preço, taxas, data, observação) e a conta de caixa
 * envolvida. Todo o resto responde 400 dizendo por quê.
 *
 * `null` é significativo em `fees`, `notes` e `cashAccountId`: é como se
 * LIMPA o campo. Ausente é "não mexe". Sem a distinção, não haveria como
 * desfazer a ponte com o caixa de uma operação que não devia tê-la — o
 * caso 4 do aviso de `writeCashMovement`.
 */
export class UpdateOperationDto {
  @ApiPropertyOptional({
    example: '100',
    description: 'Só em BUY/SELL. Maior que zero.',
  })
  @IsOptional()
  @Matches(QTY_REGEX, {
    message: 'quantity deve ser um número válido, ex: "10.5"',
  })
  quantity?: string;

  @ApiPropertyOptional({ example: '34.90', description: 'Só em BUY/SELL.' })
  @IsOptional()
  @Matches(PRICE_REGEX, {
    message: 'unitPrice deve ser um número válido, ex: "34.90"',
  })
  unitPrice?: string;

  @ApiPropertyOptional({
    example: '9.90',
    nullable: true,
    description:
      'Só em BUY/SELL. `null` zera as taxas. Muda o preço médio E o ' +
      'valor do movimento de caixa, que não são o mesmo número.',
  })
  @IsOptional()
  @Matches(MONEY_REGEX, { message: 'fees deve ser um valor monetário válido' })
  fees?: string | null;

  @ApiPropertyOptional({
    example: '2026-01-05',
    description:
      'Reordena a operação no ledger e, se houver movimento de caixa, ' +
      'move a data em que o dinheiro andou. EXCEÇÃO em dividendo e JCP: ' +
      'ali este campo é a DATA-EX, e corrigi-la NÃO move a data de ' +
      'pagamento — o dinheiro entrou no dia em que entrou. Para mover o ' +
      'crédito, use paymentDate.',
  })
  @IsOptional()
  @IsDateString()
  operationDate?: string;

  @ApiPropertyOptional({
    example: '2026-02-14',
    description:
      'Só em DIVIDEND/JCP, recusado nos outros tipos com 400. Move as ' +
      'três datas da linha de caixa (competência, vencimento e pagamento) ' +
      'e, com elas, o mês em que o crédito entra no saldo. Omitido, a ' +
      'data de pagamento que já estava é preservada.',
  })
  @IsOptional()
  @IsDateString()
  paymentDate?: string;

  @ApiPropertyOptional({ example: 'Corrigido pela nota', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({
    example: 42,
    nullable: true,
    description:
      'Conta de caixa envolvida. Informar uma onde não havia CRIA o ' +
      'movimento; trocar por outra MOVE; `null` REMOVE. Omitir mantém o ' +
      'que existe (e recalcula valor/data se eles mudaram).',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  cashAccountId?: number | null;

  // ---- Recusados com razão, em vez de "should not exist" ----

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_IDENTITY })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_IDENTITY])
  assetId?: number;

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_IDENTITY })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_IDENTITY])
  custodianId?: number;

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_TYPE })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_TYPE])
  type?: string;

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_SHAPE })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_SHAPE])
  splitRatioFrom?: number;

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_SHAPE })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_SHAPE])
  splitRatioTo?: number;

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_SHAPE })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_SHAPE])
  bonusQuantity?: string;

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_SHAPE })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_SHAPE])
  bonusCostValue?: string;

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_SHAPE })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_SHAPE])
  totalAmount?: string;

  @ApiPropertyOptional({ description: 'RECUSADO. ' + REASON_SHAPE })
  @ValidateIf((_o, value) => value !== undefined)
  @Validate(ImutavelNaEdicao, [REASON_SHAPE])
  importBatchId?: number;
}
