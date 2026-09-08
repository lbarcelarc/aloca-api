import Decimal from 'decimal.js';
import { dinheiroBr } from './pt-br';

/**
 * `dinheiroBr` existe porque `toFixed(2)` é o formato do CONTRATO e vazava
 * para dentro de frase — a mesma doença da data ISO que este módulo já
 * documenta. Estes testes fixam o formato de TELA.
 */
describe('dinheiroBr', () => {
  it('usa vírgula decimal, não ponto', () => {
    // O caso medido em 08/09/2026: "somando R$ 300.00" num app em
    // português, ao lado de "R$ 300,00" escrito pelo front.
    expect(dinheiroBr(new Decimal('300'))).toBe('300,00');
  });

  it('separa milhar com ponto', () => {
    expect(dinheiroBr(new Decimal('1234.5'))).toBe('1.234,50');
    expect(dinheiroBr(new Decimal('1234567.89'))).toBe('1.234.567,89');
  });

  it('não põe separador onde não cabe', () => {
    expect(dinheiroBr(new Decimal('999.99'))).toBe('999,99');
    expect(dinheiroBr(new Decimal('0'))).toBe('0,00');
    expect(dinheiroBr(new Decimal('0.5'))).toBe('0,50');
  });

  it('preserva o sinal negativo antes do primeiro dígito', () => {
    // Saldo negativo é fato (cheque especial, fatura estourada), e o sinal
    // não pode cair dentro do agrupamento de milhar.
    expect(dinheiroBr(new Decimal('-1234.5'))).toBe('-1.234,50');
    expect(dinheiroBr(new Decimal('-0.01'))).toBe('-0,01');
  });

  it('NÃO devolve o "R$": o símbolo é da frase, não do número', () => {
    // Embutir impediria "de R$ 300,00 a R$ 500,00" sem repetição.
    expect(dinheiroBr(new Decimal('300'))).not.toContain('R$');
  });

  it('arredonda em 2 casas, como todo dinheiro do projeto', () => {
    expect(dinheiroBr(new Decimal('10.005'))).toBe('10,01');
    expect(dinheiroBr(new Decimal('34.999'))).toBe('35,00');
  });
});
