import { Injectable } from '@nestjs/common';

export interface HealthStatus {
  status: 'ok';
  /** Segundos desde o boot do processo — mostra hibernação/reinício no free tier. */
  uptimeSeconds: number;
  timestamp: string;
}

@Injectable()
export class AppService {
  getRoot(): { service: string; docs: string } {
    return { service: 'aloca-api', docs: '/api/docs' };
  }

  getHealth(): HealthStatus {
    return {
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
