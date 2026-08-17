import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { TaxService } from './tax.service';
import { FindAssessmentsQueryDto } from './dto/find-assessments-query.dto';

@UseGuards(JwtAuthGuard)
@Controller('tax')
export class TaxController {
  constructor(private readonly taxService: TaxService) {}

  @Get('assessments/:year/:month')
  getMonth(
    @CurrentUser() user: AuthenticatedUser,
    @Param('year', ParseIntPipe) year: number,
    @Param('month', ParseIntPipe) month: number,
    @Query() query: FindAssessmentsQueryDto,
  ) {
    return this.taxService.getMonth(user.userId, year, month, query.assetClass);
  }

  @Get('assessments/:year')
  getYear(
    @CurrentUser() user: AuthenticatedUser,
    @Param('year', ParseIntPipe) year: number,
    @Query() query: FindAssessmentsQueryDto,
  ) {
    return this.taxService.getYear(user.userId, year, query.assetClass);
  }
}
