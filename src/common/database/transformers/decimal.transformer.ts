import { ValueTransformer } from 'typeorm';
import Decimal from 'decimal.js';

export class DecimalTransformer implements ValueTransformer {
  constructor(private readonly scale = 2) {}

  to(value?: Decimal | null): string | null {
    if (value === null || value === undefined) return null;
    return value.toFixed(this.scale);
  }

  from(value?: string | null): Decimal | null {
    if (value === null || value === undefined) return null;
    return new Decimal(value);
  }
}
