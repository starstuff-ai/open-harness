import type { ProviderAdapter, ProviderId } from '../types';
import { huggingFaceAdapter } from './huggingface';
import { openRouterAdapter } from './openrouter';

export const providers: Record<ProviderId, ProviderAdapter> = {
  openrouter: openRouterAdapter,
  huggingface: huggingFaceAdapter,
};

export function getProvider(id: ProviderId): ProviderAdapter {
  return providers[id];
}
