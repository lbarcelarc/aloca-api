import {
  Catch,
  ExceptionFilter,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { MAX_FILE_BYTES } from './imports.service';

/** O erro do multer, sem depender dos tipos dele. */
interface MulterLikeError extends Error {
  code?: string;
}

/**
 * Estouro de limite de upload vira 413 COM A MENSAGEM QUE DIZ O QUE FAZER.
 *
 * O `@nestjs/platform-express` já traduz o `LIMIT_FILE_SIZE` do multer num
 * `PayloadTooLargeException`, mas com a mensagem "File too large" — que
 * está certa e não ajuda ninguém: não diz qual é o limite, quanto foi
 * enviado, nem qual é a saída. Aqui ela é trocada por uma que diz.
 *
 * Traduzir SÓ o que é de limite, e deixar o resto seguir: erro de upload
 * que a gente não entende continua sendo 500, porque esconder defeito
 * atrás de 4xx é o mesmo problema na direção contrária — a mesma escolha
 * do `UniqueViolationFilter`, que só intercepta 23505.
 */
@Catch()
export class MulterErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(MulterErrorFilter.name);

  // Sem `host`: este filtro não escreve resposta, ele RELANÇA a exceção
  // traduzida para o tratamento padrão do Nest — assim a forma do corpo
  // de erro continua sendo a mesma do resto da API.
  catch(exception: unknown): void {
    const error = exception as MulterLikeError;
    const limitExceeded =
      exception instanceof PayloadTooLargeException ||
      error?.code === 'LIMIT_FILE_SIZE';

    if (limitExceeded) {
      const limit = MAX_FILE_BYTES / 1024 / 1024;
      this.logger.warn(`Upload recusado por exceder ${limit} MB`);
      throw new PayloadTooLargeException(
        `O arquivo passa do limite de ${limit} MB. Divida o período em ` +
          'arquivos menores e importe um por vez — cada um vira um lote ' +
          'próprio, que pode ser desfeito separadamente.',
      );
    }
    if (error?.code === 'LIMIT_FILE_COUNT') {
      throw new PayloadTooLargeException('Envie um arquivo por vez.');
    }

    throw exception;
  }
}
