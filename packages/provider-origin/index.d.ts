export type ProviderOrigin = "local" | "institutional" | "external";

export type ProviderOriginInput = {
  providerId: string;
  providerName?: string | null;
  baseUrl?: string | null;
};

export function resolveProviderOrigin(input: ProviderOriginInput): ProviderOrigin;
export function isProviderOrigin(value: unknown): value is ProviderOrigin;
export function classifyProviderHostAddresses(addresses: readonly string[]): ProviderOrigin | null;
export function resolveProviderOriginWithDns(
  input: ProviderOriginInput,
  resolveHostnameOrigin: (hostname: string) => Promise<ProviderOrigin | null>,
): Promise<ProviderOrigin>;
export function resolveProviderBaseUrl(options: Record<string, unknown> | null | undefined): string | null;
export function isCloudHostedLocalModel(modelId: string | null | undefined): boolean;
