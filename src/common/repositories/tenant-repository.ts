import { FindOptionsWhere, Repository } from 'typeorm';

/**
 * Repositório base que injeta `userId` automaticamente em toda leitura/escrita,
 * para que o filtro multi-tenant nunca dependa de o service lembrar de aplicá-lo.
 */
export class TenantRepository<T extends { userId: string }> {
  constructor(protected readonly repository: Repository<T>) {}

  forUser(userId: string) {
    const where = { userId } as FindOptionsWhere<T>;

    return {
      find: (
        options: Omit<Parameters<Repository<T>['find']>[0], 'where'> & {
          where?: FindOptionsWhere<T> | FindOptionsWhere<T>[];
        } = {},
      ) =>
        this.repository.find({
          ...options,
          where: mergeWhere(where, options.where),
        }),

      findOne: (
        options: Omit<Parameters<Repository<T>['findOne']>[0], 'where'> & {
          where?: FindOptionsWhere<T> | FindOptionsWhere<T>[];
        },
      ) =>
        this.repository.findOne({
          ...options,
          where: mergeWhere(where, options.where),
        }),

      count: (
        options: Omit<Parameters<Repository<T>['count']>[0], 'where'> & {
          where?: FindOptionsWhere<T> | FindOptionsWhere<T>[];
        } = {},
      ) =>
        this.repository.count({
          ...options,
          where: mergeWhere(where, options.where),
        }),
    };
  }
}

function mergeWhere<T>(
  tenantWhere: FindOptionsWhere<T>,
  extra?: FindOptionsWhere<T> | FindOptionsWhere<T>[],
): FindOptionsWhere<T> | FindOptionsWhere<T>[] {
  if (!extra) return tenantWhere;
  if (Array.isArray(extra)) {
    return extra.map((w) => ({ ...tenantWhere, ...w }));
  }
  return { ...tenantWhere, ...extra };
}
