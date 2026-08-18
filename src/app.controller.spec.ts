import { Test } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let controller: AppController;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    controller = moduleRef.get(AppController);
  });

  it('responde o health check sem depender do banco', () => {
    const health = controller.getHealth();

    expect(health.status).toBe('ok');
    expect(health.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(() => new Date(health.timestamp).toISOString()).not.toThrow();
  });

  it('identifica o serviço e aponta a documentação na raiz', () => {
    expect(controller.getRoot()).toEqual({
      service: 'aloca-api',
      docs: '/api/docs',
    });
  });
});
