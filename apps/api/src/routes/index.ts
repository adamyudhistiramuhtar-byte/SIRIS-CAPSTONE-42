import { Router } from 'express';
import { createV1Router } from './v1.routes.js';
import { getHealth, getReadiness } from '../controllers/health.controller.js';

export function createRootRouter() {
  const router = Router();
  router.get('/health', getHealth);
  router.get('/ready', getReadiness);
  router.use('/api/v1', createV1Router());
  return router;
}
