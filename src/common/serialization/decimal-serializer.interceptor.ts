import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Observable, map } from 'rxjs';
import Decimal from 'decimal.js';
import { DataSource } from 'typeorm';
import { DecimalScaleResolver } from './decimal-scale.resolver';
import { MONEY_SCALE } from './response-scale.decorator';

const MAX_DEPTH = 8;

/**
 * Serializa todo `Decimal` da resposta como string com escala fixa: dinheiro
 * sempre com 2 casas ("500.00", nunca "500"), quantidade e preço com 8,
 * taxa com 4. O front-end apresenta, não adivinha formato.
 *
 * É formatação de SAÍDA: roda depois do controller, sobre o objeto de
 * resposta, e nada daqui volta para o banco. Precisão de cálculo interno e
 * valor persistido seguem intactos.
 *
 * ---
 * POR QUE ISSO TAMBÉM RESOLVE "responder o que foi persistido"
 *
 * `DecimalTransformer.to()` grava `value.toFixed(scale)`, mas a entity em
 * memória continua com o Decimal original — por isso um resgate respondia
 * `6711.228402754947482` enquanto a coluna guardava `6711.23`. Aqui a
 * resposta passa pelo MESMO `toFixed(scale)`, com a MESMA escala lida do
 * metadata da coluna, e o arredondamento do decimal.js (ROUND_HALF_UP, que
 * no empate afasta do zero) é o mesmo do `numeric` do Postgres. Resultado:
 * a resposta é igual à linha gravada.
 *
 * ATENÇÃO — a igualdade é POR CONSTRUÇÃO, não por releitura. Nada aqui vai
 * ao banco conferir. Isso vale enquanto o valor gravado for exatamente o
 * valor que a aplicação enviou, arredondado pela escala da coluna. Se algum
 * dia existir DEFAULT, trigger, coluna gerada ou constraint que ALTERE o
 * valor no momento da escrita (hoje não existe nenhum: os únicos defaults
 * são `uuid_generate_v4()` e `now()`), a resposta volta a divergir do banco
 * e este mecanismo não vai perceber. Nesse dia, a correção é recarregar a
 * entity após o save — e não mexer aqui.
 */
@Injectable()
export class DecimalSerializerInterceptor implements NestInterceptor {
  private readonly scales: DecimalScaleResolver;

  constructor(dataSource?: DataSource) {
    this.scales = new DecimalScaleResolver(dataSource);
  }

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next
      .handle()
      .pipe(map((body) => this.serialize(body, 0, new WeakSet())));
  }

  private serialize(
    value: unknown,
    depth: number,
    seen: WeakSet<object>,
  ): unknown {
    if (value === null || value === undefined) return value;

    // Decimal solto no topo, sem propriedade de onde tirar escala: dinheiro.
    if (Decimal.isDecimal(value)) return value.toFixed(MONEY_SCALE);

    if (!isTraversable(value)) return value;
    if (depth >= MAX_DEPTH) return value;

    const source = value;
    // Ciclo (entity com relação de volta): devolve como está em vez de
    // recursar para sempre — JSON.stringify já falharia nesse caso.
    if (seen.has(source)) return value;
    seen.add(source);

    if (Array.isArray(source)) {
      return source.map((item) => this.serialize(item, depth + 1, seen));
    }

    const constructor = source.constructor;
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      result[key] = Decimal.isDecimal(item)
        ? item.toFixed(this.scales.resolve(constructor, key))
        : this.serialize(item, depth + 1, seen);
    }
    return result;
  }
}

/**
 * String fica intacta — é o que preserva o CSV do relatório fiscal, que sai
 * do controller já pronto. Date, Buffer e StreamableFile também não são
 * percorridos: não carregam Decimal e seriam destruídos pela cópia.
 */
function isTraversable(value: unknown): value is object | unknown[] {
  if (typeof value !== 'object') return false;
  if (value instanceof Date) return false;
  if (value instanceof StreamableFile) return false;
  if (Buffer.isBuffer(value)) return false;
  return true;
}
