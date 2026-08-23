import {
  BadRequestException,
  Body,
  Controller,
  PayloadTooLargeException,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MulterErrorFilter } from './multer-error.filter';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { ImportsService, MAX_FILE_BYTES, UploadedCsv } from './imports.service';
import { ConfirmImportDto, PreviewImportDto } from './dto/import-b3.dto';

/** Só o que a importação usa do multer — evita depender de @types/multer. */
interface UploadedFileLike {
  originalname: string;
  buffer: Buffer;
  size?: number;
}

/**
 * O multer bufferiza o arquivo INTEIRO em memória antes de qualquer
 * validação nossa. O limite tem que estar aqui, na borda: checar o
 * tamanho depois seria checar quando o dano já aconteceu.
 *
 * Passar do limite faz o multer lançar `LIMIT_FILE_SIZE`, que sem
 * tratamento vira 500 — erro nosso, não do cliente. Vira 413 com o
 * tamanho enviado e o limite, para a mensagem dizer o que fazer.
 */
const UPLOAD_OPTIONS = {
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
};

@UseFilters(MulterErrorFilter)
@ApiTags('imports')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('imports')
export class ImportsController {
  constructor(private readonly importsService: ImportsService) {}

  @Post('b3/preview')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  @ApiConsumes('multipart/form-data')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confere um CSV de negociação da B3 SEM gravar nada',
    description:
      'Devolve o mapeamento de coluna detectado (sobrescrevível por columnMapping), as linhas rejeitadas com o motivo, os ativos e corretoras que seriam criados, as duplicatas que seriam ignoradas e — o ponto do preview — a CONFERÊNCIA DE POSIÇÃO: quantidade e preço médio resultantes por par, para comparar com o extrato da corretora antes de confirmar. Divergência ali é o sinal de que falta um evento corporativo. ' +
      'TAXAS: informe o total de cada nota de corretagem em noteCosts (dia + corretora); elas são rateadas proporcionalmente ao valor financeiro e a parte de cada negócio vem em trades[].fees, já refletida no preço médio conferido. Sem isso o preço médio nasce ABAIXO do real, e a apuração de IR sai errada. ' +
      'LIMITES: 2 MB por arquivo e 10.000 linhas; a resposta ecoa no máximo 500 negócios e 100 rejeições, sempre com a contagem total. Nada é persistido.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        columnMapping: { type: 'string', description: 'JSON opcional' },
        assetClasses: { type: 'string', description: 'JSON opcional' },
        custodianIds: { type: 'string', description: 'JSON opcional' },
        noteCosts: {
          type: 'string',
          description:
            'JSON opcional: [{"date":"2026-01-05","institution":"XP","total":"9.90"}]',
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Prévia da importação.' })
  @ApiResponse({
    status: 400,
    description:
      'Arquivo vazio, ou colunas obrigatórias não identificadas — neste caso a resposta traz `headers` (os cabeçalhos do arquivo) e `missingFields`, para montar o columnMapping.',
  })
  @ApiResponse({
    status: 409,
    description: 'Este arquivo já foi importado num lote ativo.',
  })
  @ApiResponse({
    status: 413,
    description: 'Arquivo acima de 2 MB.',
  })
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedFileLike,
    @Body() dto: PreviewImportDto,
  ) {
    return this.importsService.preview(user.userId, this.asCsv(file), dto);
  }

  @Post('b3/confirm')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Grava o lote conferido no preview',
    description:
      'Reenvie o MESMO arquivo (a API é stateless) com o fileHash do preview e acknowledgedWarnings=true. Cria operações, e os ativos/corretoras que faltarem, tudo numa transação e tudo marcado com o importBatchId do lote. NÃO movimenta caixa: o saldo inicial da conta já embute o efeito das compras passadas, e debitá-las de novo tiraria o mesmo dinheiro duas vezes — cashAccountId é recusado com 400.',
  })
  @ApiResponse({ status: 201, description: 'Lote importado.' })
  @ApiResponse({
    status: 400,
    description:
      'Avisos não confirmados, cashAccountId informado, ou nada novo a importar.',
  })
  @ApiResponse({
    status: 409,
    description: 'Arquivo diferente do previewado, ou já importado.',
  })
  confirm(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedFileLike,
    @Body() dto: ConfirmImportDto,
  ) {
    return this.importsService.confirm(user.userId, this.asCsv(file), dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista os lotes de importação, do mais novo' })
  @ApiResponse({ status: 200, description: 'Lotes, incluindo os desfeitos.' })
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.importsService.findAll(user.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Desfaz um lote inteiro',
    description:
      'Remove as operações do lote e também os ativos e corretoras que ele criou (se ninguém mais os usa) — mapeamento errado inventa cadastro, e desfazer precisa limpar isso. Recusa com 409 se a remoção deixar uma venda sem custódia que a sustente, o que quebraria o cálculo de posição. Desfazer LIBERA o arquivo para ser importado de novo.',
  })
  @ApiResponse({ status: 204, description: 'Lote desfeito.' })
  @ApiResponse({ status: 404, description: 'Lote não encontrado.' })
  @ApiResponse({
    status: 409,
    description: 'Lote já desfeito, ou remoção deixaria custódia negativa.',
  })
  undo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.importsService.undo(id, user.userId);
  }

  private asCsv(file: UploadedFileLike | undefined): UploadedCsv {
    if (!file?.buffer) {
      throw new BadRequestException('Envie o arquivo CSV no campo `file`');
    }
    // Rede: o limite do multer já teria cortado antes, mas um upload que
    // chegue por outro caminho não pode passar sem checagem.
    if (file.buffer.byteLength > MAX_FILE_BYTES) {
      throw new PayloadTooLargeException(
        `O arquivo tem ${(file.buffer.byteLength / 1024 / 1024).toFixed(1)} MB ` +
          `e o limite é ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
      );
    }
    return { originalname: file.originalname, buffer: file.buffer };
  }
}
