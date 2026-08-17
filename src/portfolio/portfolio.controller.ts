import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { PortfolioService } from './portfolio.service';
import { FindPositionsQueryDto } from './dto/find-positions-query.dto';

@UseGuards(JwtAuthGuard)
@Controller('portfolio')
export class PortfolioController {
  constructor(private readonly portfolioService: PortfolioService) {}

  @Get('positions')
  listPositions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindPositionsQueryDto,
  ) {
    return this.portfolioService.listPositions(
      user.userId,
      query.includeZero === 'true',
    );
  }

  @Get('positions/:assetId/:custodianId')
  getPosition(
    @CurrentUser() user: AuthenticatedUser,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Param('custodianId', ParseUUIDPipe) custodianId: string,
  ) {
    return this.portfolioService.getPosition(user.userId, assetId, custodianId);
  }
}
