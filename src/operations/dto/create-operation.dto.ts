import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { OperationType } from '../entities/operation.entity';

const QTY_REGEX = /^\d{1,18}(\.\d{1,8})?$/;
const PRICE_REGEX = /^\d{1,18}(\.\d{1,8})?$/;
const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

const isTradeType = (o: CreateOperationDto) =>
  o.type === OperationType.BUY || o.type === OperationType.SELL;
const isSplitType = (o: CreateOperationDto) =>
  o.type === OperationType.SPLIT || o.type === OperationType.REVERSE_SPLIT;
const isBonusType = (o: CreateOperationDto) => o.type === OperationType.BONUS;
const isCashType = (o: CreateOperationDto) =>
  o.type === OperationType.DIVIDEND || o.type === OperationType.JCP;

export class CreateOperationDto {
  @ApiProperty({
    enum: OperationType,
    example: OperationType.BUY,
    description:
      'Define quais dos campos abaixo são obrigatórios (ver descrição de cada um).',
  })
  @IsEnum(OperationType)
  type: OperationType;

  @ApiProperty({ example: 42 })
  @IsInt()
  @Type(() => Number)
  assetId: number;

  @ApiProperty({ example: 42 })
  @IsInt()
  @Type(() => Number)
  custodianId: number;

  /**
   * ⚠️ MUDANÇA DE SIGNIFICADO SEM MUDANÇA DE FORMA (Bloco 4b).
   *
   * Em DIVIDEND e JCP este campo é a **DATA-EX**, não a data em que o
   * dinheiro caiu na conta. A forma do campo não mudou — é a mesma string
   * de data, no mesmo lugar, aceita pelo mesmo validador —, então nada
   * quebra e nada avisa. O rótulo da TELA é a única coisa que separa quem
   * informa a data certa de quem informa a errada.
   *
   * Por que a data-ex e não a de pagamento: é nela que o preço cai, e é a
   * queda de preço que `V_fim` e `V_início` da série de patrimônio já
   * enxergam pelo fechamento. `getNetFlowsByMonth` atribui o provento a
   * este mês. Informar a data de pagamento aqui MOVE o vazamento em vez de
   * fechá-lo — e o DOBRA quando as duas datas cruzam a virada do mês.
   *
   * A data em que o dinheiro entrou é `paymentDate`, logo abaixo.
   */
  @ApiProperty({
    example: '2026-01-05',
    description:
      'Data do evento. Em compra e venda, a data do negócio. Em dividendo ' +
      'e JCP é a DATA-EX (o dia em que o direito nasceu e o preço caiu), ' +
      'NÃO a data em que o dinheiro entrou na conta — essa é paymentDate.',
  })
  @IsDateString()
  operationDate: string;

  @ApiPropertyOptional({
    example: '2026-02-14',
    description:
      'Só em DIVIDEND/JCP, e recusado nos outros tipos com 400. Data em ' +
      'que o dinheiro entrou na conta. Omitido, vale operationDate (a ' +
      'data-ex). É esta data que vai na linha de Lançamentos e no saldo ' +
      'da conta; a data-ex é a que conta no ganho do mês. As duas podem ' +
      'cair em meses diferentes, e isso está certo.',
  })
  @IsOptional()
  @IsDateString()
  paymentDate?: string;

  /**
   * OPCIONAL, e é isso que permite quem usa só um dos módulos seguir
   * usando. Informado, faz nascer a ponte com o caixa.
   *
   * Chama-se `cashAccountId`, e não `sourceAccountId`, porque numa VENDA a
   * conta é o DESTINO do dinheiro — "source" seria mentira em metade dos
   * casos. É a conta de caixa envolvida, em qualquer direção.
   */
  @ApiPropertyOptional({
    example: 42,
    description:
      'Conta de caixa envolvida. Em BUY/SELL gera uma TRANSFER vinculada: ' +
      'a compra DEBITA a conta pelo valor financeiro efetivo ' +
      '(quantidade × preço + taxas) e a venda CREDITA (− taxas). Em ' +
      'DIVIDEND/JCP gera uma INCOME vinculada, creditando a conta pelo ' +
      'valor recebido na data de pagamento — é receita e não ' +
      'transferência porque o caixa está fora do patrimônio, então o ' +
      'provento atravessa a fronteira da carteira para dentro dele. ' +
      'Split, grupamento e bonificação respondem 400: eles mudam a ' +
      'quantidade de cotas e não movem dinheiro. Omitido, a operação não ' +
      'toca no caixa — é opcional para não obrigar quem usa só a carteira.',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  cashAccountId?: number;

  @ApiPropertyOptional({
    example: '100',
    description: 'Obrigatório para BUY/SELL — quantidade negociada.',
  })
  @ValidateIf(isTradeType)
  @Matches(QTY_REGEX, {
    message: 'quantity deve ser um número válido, ex: "10.5"',
  })
  quantity?: string;

  @ApiPropertyOptional({
    example: '34.90',
    description: 'Obrigatório para BUY/SELL — preço por unidade.',
  })
  @ValidateIf(isTradeType)
  @Matches(PRICE_REGEX, {
    message: 'unitPrice deve ser um número válido, ex: "34.90"',
  })
  unitPrice?: string;

  @ApiPropertyOptional({
    example: '9.90',
    description: 'Opcional em BUY/SELL — corretagem/taxas.',
  })
  @ValidateIf(isTradeType)
  @IsOptional()
  @Matches(MONEY_REGEX, { message: 'fees deve ser um valor monetário válido' })
  fees?: string;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Obrigatório para SPLIT/REVERSE_SPLIT — ex: desdobramento 1:2 tem splitRatioFrom=1.',
  })
  @ValidateIf(isSplitType)
  @IsInt()
  @Min(1)
  splitRatioFrom?: number;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Obrigatório para SPLIT/REVERSE_SPLIT — ex: desdobramento 1:2 tem splitRatioTo=2.',
  })
  @ValidateIf(isSplitType)
  @IsInt()
  @Min(1)
  splitRatioTo?: number;

  @ApiPropertyOptional({
    example: '10',
    description: 'Obrigatório para BONUS — quantidade de cotas recebidas.',
  })
  @ValidateIf(isBonusType)
  @Matches(QTY_REGEX, {
    message: 'bonusQuantity deve ser um número válido, ex: "10"',
  })
  bonusQuantity?: string;

  @ApiPropertyOptional({
    example: '0.00',
    description:
      'Opcional em BONUS — custo total agregado pela bonificação; default 0 (caso mais comum no Brasil).',
  })
  @ValidateIf(isBonusType)
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'bonusCostValue deve ser um valor monetário válido',
  })
  bonusCostValue?: string;

  @ApiPropertyOptional({
    example: '120.00',
    description:
      'Obrigatório para DIVIDEND/JCP — valor LÍQUIDO recebido, o que ' +
      'aparece no extrato. No JCP isso deixa de fora os 15% retidos na ' +
      'fonte, e o vazamento é declarado no doesNotAnswer da série de ' +
      'patrimônio, junto com o IR e o IOF de resgate de renda fixa. ' +
      'Registrar o valor bruto e o retido separadamente é decisão de ' +
      'bloco próprio.',
  })
  @ValidateIf(isCashType)
  @Matches(MONEY_REGEX, {
    message: 'totalAmount deve ser um valor monetário válido',
  })
  totalAmount?: string;

  @ApiPropertyOptional({
    example: 'Compra via ordem programada',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
