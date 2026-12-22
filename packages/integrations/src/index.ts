import { env } from '@pobridge/config';
import type { CustomerOrderAdapter, MarketplaceAdapter, OmsAdapter } from '@pobridge/contracts';
import { AmazonCustomerOrderAdapter, PROCUREMENT_PROVIDERS } from './amazon';
import { BlinkitMarketplaceAdapter } from './blinkit';
import { MockOmsAdapter } from './oms';

export { AmazonCustomerOrderAdapter, BlinkitMarketplaceAdapter, MockOmsAdapter, PROCUREMENT_PROVIDERS };

const DEMO_SIMULATOR_HOSTS = new Set(['localhost', '127.0.0.1', 'simulator']);

/**
 * Host processes and Docker containers reach the same simulator through different host names.
 * Seeding from either side stores its own address, so demo simulator URLs follow the address
 * configured for the process that makes the request.
 */
export function resolveSimulatorBaseUrl(provider: string, stored: string): string {
  const configured = provider === 'BLINKIT' ? env.BLINKIT_BASE_URL : provider === 'MOCK_OMS' ? env.OMS_BASE_URL : null;
  if (!configured) return stored;
  try {
    if (DEMO_SIMULATOR_HOSTS.has(new URL(stored).hostname)) return configured;
  } catch {
    return stored;
  }
  return stored;
}

export function createAdapters() {
  return {
    marketplaceFor(integration: { baseUrl: string; credentialToken: string; provider: string }): MarketplaceAdapter {
      if (integration.provider !== 'BLINKIT') {
        throw new Error(`${integration.provider} is not a procurement marketplace. Amazon customer orders are not purchase orders.`);
      }
      return new BlinkitMarketplaceAdapter(resolveSimulatorBaseUrl(integration.provider, integration.baseUrl), integration.credentialToken);
    },
    omsFor(integration: { baseUrl: string; credentialToken: string; provider: string }): OmsAdapter {
      if (integration.provider !== 'MOCK_OMS') {
        throw new Error(`${integration.provider} is not the mock OMS`);
      }
      return new MockOmsAdapter(resolveSimulatorBaseUrl(integration.provider, integration.baseUrl), integration.credentialToken);
    },
    amazonExample(): CustomerOrderAdapter {
      return new AmazonCustomerOrderAdapter();
    },
  };
}
