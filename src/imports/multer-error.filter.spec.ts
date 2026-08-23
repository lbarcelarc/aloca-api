import { PayloadTooLargeException } from '@nestjs/common';
import { MulterErrorFilter } from './multer-error.filter';

describe('MulterErrorFilter', () => {
  const filter = new MulterErrorFilter();
  const host = {} as never;

  it('troca o "File too large" do Nest por uma mensagem acionável', () => {
    // A mensagem original está certa e não ajuda: não diz o limite, o
    // tamanho enviado, nem a saída.
    try {
      filter.catch(new PayloadTooLargeException('File too large'), host);
      fail('deveria ter relançado');
    } catch (error) {
      expect(error).toBeInstanceOf(PayloadTooLargeException);
      expect((error as Error).message).toContain('2 MB');
      expect((error as Error).message).toContain('arquivos menores');
    }
  });

  it('traduz o erro cru do multer também', () => {
    const multerError = Object.assign(new Error('File too large'), {
      code: 'LIMIT_FILE_SIZE',
    });

    expect(() => filter.catch(multerError, host)).toThrow(
      PayloadTooLargeException,
    );
  });

  it('deixa passar o que não é limite de upload', () => {
    // Esconder defeito atrás de 4xx é o mesmo problema na direção
    // contrária — mesma escolha do UniqueViolationFilter.
    const outro = new Error('qualquer outra coisa');
    expect(() => filter.catch(outro, host)).toThrow(outro);
  });
});
