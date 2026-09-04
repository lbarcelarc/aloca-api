import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Repository } from 'typeorm';
import { RefreshToken } from './entities/refresh-token.entity';
import { contar, dataBr } from '../common/text/pt-br';

export const DEFAULT_TOKEN_RETENTION_DAYS = 7;

@Injectable()
export class RefreshTokenCleanupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RefreshTokenCleanupService.name);

  constructor(
    @InjectRepository(RefreshToken)
    private readonly refreshTokensRepository: Repository<RefreshToken>,
  ) {}

  /**
   * Executa a limpeza quando a aplicação termina de subir.
   *
   * Crucial para instâncias que hibernam (como no plano gratuito do Render):
   * se o serviço estiver hibernado às 03:00 da manhã, ele perderia o cron diário;
   * rodar no boot garante que acordar já acione a purga se houver tokens mortos acumulados.
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.cleanupExpiredTokens();
    } catch (error) {
      this.logger.error(
        `Falha na limpeza inicial de refresh tokens: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /**
   * Cron diário rodando às 07:00 da manhã (horário com menor volume de tráfego).
   */
  @Cron(CronExpression.EVERY_DAY_AT_7AM)
  async handleScheduledCleanup(): Promise<void> {
    try {
      await this.cleanupExpiredTokens();
    } catch (error) {
      this.logger.error(
        `Falha no cron agendado de limpeza de refresh tokens: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /**
   * Exclui fisicamente refresh tokens que foram revogados ou expiraram
   * antes do limiar de retenção (por padrão 7 dias atrás).
   *
   * @param retentionDays Quantidade de dias de carência para manter após expirar/revogar.
   * @returns Quantidade de linhas excluídas.
   */
  async cleanupExpiredTokens(
    retentionDays: number = DEFAULT_TOKEN_RETENTION_DAYS,
  ): Promise<number> {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    const deleteResult = await this.refreshTokensRepository
      .createQueryBuilder()
      .delete()
      .from(RefreshToken)
      .where('"expiresAt" < :cutoff', { cutoff })
      .orWhere('"revokedAt" IS NOT NULL AND "revokedAt" < :cutoff', { cutoff })
      .execute();

    const affected = deleteResult.affected ?? 0;
    if (affected > 0) {
      this.logger.log(
        `Limpeza de refresh tokens: ${contar(affected, 'token morto excluído', 'tokens mortos excluídos')} (corte anterior a ${dataBr(cutoff)}).`,
      );
    }

    return affected;
  }
}
