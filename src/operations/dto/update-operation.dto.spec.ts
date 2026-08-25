import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateOperationDto } from './update-operation.dto';

/**
 * O DTO da edição RECUSA campo em vez de ignorar em silêncio, e recusa
 * COM A RAZÃO. O `forbidNonWhitelisted` global já barraria `assetId`, mas
 * com "property assetId should not exist" — que informa que não passa e
 * não informa o que fazer no lugar.
 */
describe('UpdateOperationDto', () => {
  const errorsFor = (payload: Record<string, unknown>) =>
    validateSync(plainToInstance(UpdateOperationDto, payload));

  const messagesFor = (payload: Record<string, unknown>) =>
    errorsFor(payload).flatMap((e) => Object.values(e.constraints ?? {}));

  it('aceita os seis campos editáveis', () => {
    expect(
      errorsFor({
        quantity: '100',
        unitPrice: '34.90',
        fees: '9.90',
        operationDate: '2026-01-05',
        notes: 'conferido',
        cashAccountId: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b',
      }),
    ).toHaveLength(0);
  });

  it('aceita null em fees, notes e cashAccountId — null é LIMPAR', () => {
    expect(
      errorsFor({ fees: null, notes: null, cashAccountId: null }),
    ).toHaveLength(0);
  });

  it.each(['assetId', 'custodianId'])(
    'recusa %s explicando que o par (ativo, corretora) não se edita',
    (field) => {
      const messages = messagesFor({ [field]: 'qualquer-coisa' });
      expect(messages.join(' ')).toMatch(/POR PAR \(ativo, corretora\)/);
      expect(messages.join(' ')).toMatch(/excluindo/);
    },
  );

  it('recusa null nos campos imutáveis também — null não é omitir', () => {
    expect(errorsFor({ assetId: null })).toHaveLength(1);
  });

  it('recusa type com a razão do efeito sobre a posição', () => {
    expect(messagesFor({ type: 'SELL' }).join(' ')).toMatch(
      /cada tipo tem campos e efeito/,
    );
  });

  it.each([
    'splitRatioFrom',
    'splitRatioTo',
    'bonusQuantity',
    'bonusCostValue',
    'totalAmount',
    'importBatchId',
  ])('recusa %s, que pertence a tipo fora do escopo da edição', (field) => {
    expect(messagesFor({ [field]: '1' }).join(' ')).toMatch(
      /Só quantity, unitPrice, fees, operationDate, notes e cashAccountId/,
    );
  });

  it('recusa número mal formado nos campos editáveis', () => {
    expect(messagesFor({ quantity: '10,5' })).toHaveLength(1);
    expect(messagesFor({ fees: '9.999' })).toHaveLength(1);
    expect(messagesFor({ operationDate: '05/01/2026' })).toHaveLength(1);
  });

  it('objeto vazio é válido — a edição parcial é a regra', () => {
    expect(errorsFor({})).toHaveLength(0);
  });
});
