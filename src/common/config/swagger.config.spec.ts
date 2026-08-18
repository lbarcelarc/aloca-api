import { isSwaggerEnabled } from './swagger.config';

describe('isSwaggerEnabled', () => {
  it('fica FECHADO em produção quando a variável não está definida', () => {
    expect(isSwaggerEnabled(undefined, 'production')).toBe(false);
    expect(isSwaggerEnabled('', 'production')).toBe(false);
  });

  it('abre em produção só com o ato deliberado SWAGGER_ENABLED=true', () => {
    expect(isSwaggerEnabled('true', 'production')).toBe(true);
  });

  it('não abre por variação de digitação', () => {
    for (const valor of ['TRUE', 'True', '1', 'yes', 'sim', 'on']) {
      expect(isSwaggerEnabled(valor, 'production')).toBe(false);
    }
  });

  it('fecha em qualquer ambiente com SWAGGER_ENABLED=false', () => {
    expect(isSwaggerEnabled('false', 'development')).toBe(false);
    expect(isSwaggerEnabled('false', undefined)).toBe(false);
  });

  it('fica aberto por padrão fora de produção', () => {
    expect(isSwaggerEnabled(undefined, 'development')).toBe(true);
    expect(isSwaggerEnabled(undefined, undefined)).toBe(true);
  });
});
