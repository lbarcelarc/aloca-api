import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { FixedIncomeService } from './fixed-income.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { RedeemApplicationDto } from './dto/redeem-application.dto';

@UseGuards(JwtAuthGuard)
@Controller('fixed-income/applications')
export class FixedIncomeController {
  constructor(private readonly fixedIncomeService: FixedIncomeService) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateApplicationDto,
  ) {
    return this.fixedIncomeService.create(user.userId, dto);
  }

  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.fixedIncomeService.findAll(user.userId);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.fixedIncomeService.findOne(id, user.userId);
  }

  @Post(':id/simulate-redemption')
  simulateRedemption(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RedeemApplicationDto,
  ) {
    return this.fixedIncomeService.simulateRedemption(id, user.userId, dto);
  }

  @Post(':id/redeem')
  redeem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RedeemApplicationDto,
  ) {
    return this.fixedIncomeService.redeem(id, user.userId, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.fixedIncomeService.remove(id, user.userId);
  }
}
