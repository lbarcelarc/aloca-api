import { IsDateString, IsEnum, IsUUID, Matches } from 'class-validator';
import {
  FixedIncomeIndexType,
  FixedIncomePaperType,
} from '../entities/fixed-income-application.entity';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;
const RATE_REGEX = /^\d{1,3}(\.\d{1,4})?$/;

export class CreateApplicationDto {
  @IsUUID()
  custodianId: string;

  @IsEnum(FixedIncomePaperType)
  paperType: FixedIncomePaperType;

  @IsEnum(FixedIncomeIndexType)
  indexType: FixedIncomeIndexType;

  /** Taxa efetiva anualizada já resolvida, ex: "13.65" = 13.65% a.a. */
  @Matches(RATE_REGEX, {
    message: 'contractedRate deve ser um percentual válido, ex: "13.65"',
  })
  contractedRate: string;

  @Matches(MONEY_REGEX, {
    message: 'principal deve ser um valor monetário válido, ex: "10000.00"',
  })
  principal: string;

  @IsDateString()
  applicationDate: string;
}
