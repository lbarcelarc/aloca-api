import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service';
import type { HealthStatus } from './app.service';

@ApiTags('health')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @ApiOperation({
    summary: 'Identificação do serviço e caminho da documentação',
  })
  getRoot(): { service: string; docs: string } {
    return this.appService.getRoot();
  }

  /**
   * Sem autenticação, de propósito: é o health check do Render (que decide se
   * o deploy subiu) e o alvo do wake-up externo que vai tirar o serviço da
   * hibernação do free tier quando o CRON de cotação existir.
   *
   * NÃO consulta o banco. Health check que depende do Postgres transforma uma
   * indisponibilidade momentânea do Neon em reinício em loop do serviço, que
   * é pior do que uma API de pé respondendo erro nos endpoints que precisam
   * de banco. Para diagnosticar conexão existe `npm run typeorm -- query`.
   */
  @Get('health')
  @ApiOperation({
    summary: 'Health check do serviço',
    description:
      'Responde 200 enquanto o processo está de pé. Não toca no banco — ver o comentário no controller. Usado pelo Render e pelo wake-up externo.',
  })
  @ApiResponse({ status: 200, description: 'Serviço no ar.' })
  getHealth(): HealthStatus {
    return this.appService.getHealth();
  }
}
