import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

const PERCENT_REGEX = /^\d{1,3}(\.\d{1,2})?$/;

/** Só o percentual pode ser alterado — trocar assetId/assetClass é, na prática, uma meta diferente. */
export class UpdateAllocationTargetDto {
  @ApiProperty({ example: '25.00' })
  @Matches(PERCENT_REGEX, {
    message: 'targetPercentage deve ser um percentual válido, ex: "20.00"',
  })
  targetPercentage: string;
}
