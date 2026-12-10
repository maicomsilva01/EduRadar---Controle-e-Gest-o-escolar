export const INTERNAL_USAGE_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];
export const GOOGLE_MAPS_DEMO_MAP_ID = 'DEMO_MAP_ID';

export const DEFAULT_SCHOOL_COORDS: { lat: number; lng: number } = {
  lat: -23.683,
  lng: -46.689,
};

export function dispatchGmpQuotaExceeded(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

export function isMapsQuotaError(errOrStatus: unknown): boolean {
  if (!errOrStatus) return false;
  if (typeof errOrStatus === 'number') {
    return errOrStatus === 429;
  }
  const str =
    errOrStatus instanceof Error
      ? `${errOrStatus.name} ${errOrStatus.message}`
      : typeof errOrStatus === 'string'
      ? errOrStatus
      : JSON.stringify(errOrStatus);

  return (
    str.includes('RESOURCE_EXHAUSTED') ||
    str.includes('OVER_QUERY_LIMIT') ||
    str.includes('OVER_DAILY_LIMIT') ||
    str.includes('OverQuotaMapError') ||
    str.includes('QuotaExceededError') ||
    str.includes('"status":429') ||
    str.includes('429 Too Many Requests')
  );
}

let cachedRuntimeKeyPromise: Promise<string> | null = null;
let resolvedRuntimeKey: string | null = null;

export function getInitialViteMapsKey(): string {
  const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return (viteEnv?.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

export async function fetchRuntimeMapsApiKey(): Promise<string> {
  const viteKey = getInitialViteMapsKey();
  if (viteKey) {
    resolvedRuntimeKey = viteKey;
    return viteKey;
  }
  if (resolvedRuntimeKey !== null) {
    return resolvedRuntimeKey;
  }
  if (!cachedRuntimeKeyPromise) {
    cachedRuntimeKeyPromise = fetch('/api/maps/config')
      .then(async (res) => {
        if (!res.ok) return '';
        const data = (await res.json().catch(() => ({}))) as { apiKey?: string };
        return (data.apiKey || '').trim();
      })
      .catch(() => '')
      .then((key) => {
        resolvedRuntimeKey = key;
        return key;
      });
  }
  return cachedRuntimeKeyPromise;
}

export interface ServerGeocodeResult {
  found: boolean;
  lat?: number;
  lng?: number;
  formattedAddress?: string;
  placeId?: string;
  locationType?: string;
  error?: string;
  errorCode?: string;
}

export async function geocodeAddressViaServer(params: {
  address?: string;
  lat?: number;
  lng?: number;
}): Promise<ServerGeocodeResult> {
  try {
    const res = await fetch('/api/maps/geocode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    const data = (await res.json().catch(() => ({}))) as ServerGeocodeResult;

    if (
      res.status === 429 ||
      data.errorCode === 'OVER_QUERY_LIMIT' ||
      data.errorCode === 'RESOURCE_EXHAUSTED'
    ) {
      dispatchGmpQuotaExceeded();
      return {
        found: false,
        errorCode: data.errorCode || 'OVER_QUERY_LIMIT',
        error: data.error || 'Limite temporário de consultas da Google Maps API atingido.',
      };
    }

    if (!res.ok) {
      return {
        found: false,
        errorCode: data.errorCode || String(res.status),
        error: data.error || 'Não foi possível validar o endereço pelo serviço do Google Maps.',
      };
    }

    return {
      found: Boolean(data.found),
      lat: data.lat,
      lng: data.lng,
      formattedAddress: data.formattedAddress,
      placeId: data.placeId,
      locationType: data.locationType,
    };
  } catch (err) {
    if (isMapsQuotaError(err)) {
      dispatchGmpQuotaExceeded();
    }
    return {
      found: false,
      errorCode: 'NETWORK_ERROR',
      error: 'Falha de comunicação ao consultar o servidor de geocodificação.',
    };
  }
}

export function buildGoogleMapsTrackingUrl(
  destination: { lat: number; lng: number },
  origin?: { lat: number; lng: number } | null
): string {
  const params = new URLSearchParams({
    api: '1',
    destination: `${destination.lat.toFixed(6)},${destination.lng.toFixed(6)}`,
    travelmode: 'driving',
  });
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lng)) {
    params.set('origin', `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function buildGoogleMapsPinUrl(coords: { lat: number; lng: number }): string {
  const params = new URLSearchParams({
    api: '1',
    query: `${coords.lat.toFixed(6)},${coords.lng.toFixed(6)}`,
  });
  return `https://www.google.com/maps/search/?${params.toString()}`;
}

export function buildGoogleMapsMultiStopRouteUrl(
  origin: { lat: number; lng: number },
  stops: Array<{ lat: number; lng: number }>
): string {
  if (stops.length === 0) {
    return buildGoogleMapsPinUrl(origin);
  }
  const destination = stops[stops.length - 1];
  const waypoints = stops.slice(0, -1);
  const params = new URLSearchParams({
    api: '1',
    origin: `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`,
    destination: `${destination.lat.toFixed(6)},${destination.lng.toFixed(6)}`,
    travelmode: 'driving',
  });
  if (waypoints.length > 0) {
    params.set(
      'waypoints',
      waypoints.map((w) => `${w.lat.toFixed(6)},${w.lng.toFixed(6)}`).join('|')
    );
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function translateLocationPrecision(locationType?: string): string {
  switch (locationType) {
    case 'ROOFTOP':
      return 'Precisão Exata (Imóvel / Número)';
    case 'RANGE_INTERPOLATED':
      return 'Precisão de Numeração da Rua';
    case 'GEOMETRIC_CENTER':
      return 'Centro da Via / Logradouro';
    case 'APPROXIMATE':
      return 'Aproximado (Bairro / Região)';
    case 'GPS_DEVICE':
      return 'GPS Direto do Dispositivo';
    case 'PLACES_AUTOCOMPLETE':
      return 'Endereço Validado (Google Places)';
    case 'MANUAL_PIN':
      return 'Ajuste Manual no Mapa';
    default:
      return 'Coordenadas Validadas';
  }
}
