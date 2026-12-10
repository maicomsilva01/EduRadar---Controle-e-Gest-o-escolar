import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APILoadingStatus,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  CheckCircle2,
  Compass,
  ExternalLink,
  LocateFixed,
  MapPin,
  Navigation,
  Radio,
  Route,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import {
  buildGoogleMapsPinUrl,
  buildGoogleMapsTrackingUrl,
  DEFAULT_SCHOOL_COORDS,
  dispatchGmpQuotaExceeded,
  geocodeAddressViaServer,
  GOOGLE_MAPS_DEMO_MAP_ID,
  INTERNAL_USAGE_ATTRIBUTION_IDS,
  isMapsQuotaError,
  translateLocationPrecision,
} from '../services/googleMapsService';
import { useGoogleMapsAvailability } from './GoogleMapsProviderWrapper';

export type ValidationMethod = 'device_gps' | 'address_autocomplete' | 'manual_coords';

export interface ValidatedLocationPayload {
  coords: { lat: number; lng: number };
  formattedAddress: string;
  placeId?: string;
  method: ValidationMethod;
  precisionLabel: string;
  agentLiveCoords?: { lat: number; lng: number } | null;
}

interface GoogleMapsAddressValidatorProps {
  studentName: string;
  initialAddress: string;
  initialCoords?: { lat: number; lng: number } | null;
  schoolOriginCoords?: { lat: number; lng: number };
  onLocationChange: (payload: ValidatedLocationPayload) => void;
}

interface RouteSummary {
  distanceMeters: number;
  durationMillis: number;
}

// Subcomponent using @vis.gl/react-google-maps Routes SDK wrapper (must mount inside <GoogleMap>)
const VisitRoutePolylineOverlay: React.FC<{
  origin: { lat: number; lng: number };
  destination: { lat: number; lng: number };
  onRouteComputed: (summary: RouteSummary | null) => void;
}> = ({ origin, destination, onRouteComputed }) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    if (!map || !routesLib) return;

    const cleanupPolylines = () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };

    cleanupPolylines();

    // Avoid calling computeRoutes when origin and destination are practically identical
    const latDiff = Math.abs(origin.lat - destination.lat);
    const lngDiff = Math.abs(origin.lng - destination.lng);
    if (latDiff < 0.0002 && lngDiff < 0.0002) {
      onRouteComputed({ distanceMeters: 0, durationMillis: 0 });
      return cleanupPolylines;
    }

    let cancelled = false;
    const RouteClass = (routesLib as unknown as {
      Route?: {
        computeRoutes: (req: Record<string, unknown>) => Promise<{
          routes?: Array<{
            distanceMeters?: number;
            durationMillis?: number;
            viewport?: google.maps.LatLngBounds | google.maps.LatLngBoundsLiteral;
            createPolylines?: () => google.maps.Polyline[];
          }>;
        }>;
      };
    }).Route;

    if (!RouteClass || typeof RouteClass.computeRoutes !== 'function') {
      return cleanupPolylines;
    }

    RouteClass.computeRoutes({
      origin,
      destination,
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    })
      .then((response) => {
        if (cancelled) return;
        const primaryRoute = response?.routes?.[0];
        if (!primaryRoute) {
          onRouteComputed(null);
          return;
        }

        if (typeof primaryRoute.createPolylines === 'function') {
          const lines = primaryRoute.createPolylines();
          lines.forEach((line) => {
            line.setOptions({
              strokeColor: '#2563eb',
              strokeOpacity: 0.9,
              strokeWeight: 5,
            });
            line.setMap(map);
          });
          polylinesRef.current = lines;
        }

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport);
        }

        onRouteComputed({
          distanceMeters: primaryRoute.distanceMeters ?? 0,
          durationMillis: primaryRoute.durationMillis ?? 0,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (isMapsQuotaError(err)) {
          dispatchGmpQuotaExceeded();
        }
        onRouteComputed(null);
      });

    return () => {
      cancelled = true;
      cleanupPolylines();
    };
  }, [map, routesLib, origin.lat, origin.lng, destination.lat, destination.lng, onRouteComputed]);

  return null;
};

// Subcomponent rendered inside <APIProvider> to access Places API (New) AutocompleteSuggestion
const PlacesAutocompleteSearchInput: React.FC<{
  value: string;
  onChange: (next: string) => void;
  onSelectPlace: (result: {
    lat: number;
    lng: number;
    formattedAddress: string;
    placeId?: string;
  }) => void;
  onTriggerGeocode: () => void;
  isGeocoding: boolean;
}> = ({ value, onChange, onSelectPlace, onTriggerGeocode, isGeocoding }) => {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const skipNextFetchRef = useRef(false);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    setSuggestions([]);
    setDropdownOpen(false);
  }, []);

  useEffect(() => {
    if (!placesLib) return;
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }

    const trimmed = value.trim();
    if (trimmed.length < 4) {
      setSuggestions([]);
      setDropdownOpen(false);
      return;
    }

    const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
    if (!sessionTokenRef.current) {
      sessionTokenRef.current = new AutocompleteSessionToken();
    }

    const timer = window.setTimeout(() => {
      setLoadingSuggestions(true);
      AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current || undefined,
        includedRegionCodes: ['br'],
        language: 'pt-BR',
      })
        .then((res) => {
          setSuggestions(res.suggestions || []);
          setDropdownOpen((res.suggestions || []).length > 0);
          setLoadingSuggestions(false);
        })
        .catch((err) => {
          setLoadingSuggestions(false);
          setSuggestions([]);
          if (isMapsQuotaError(err)) {
            dispatchGmpQuotaExceeded();
          }
        });
    }, 280);

    return () => window.clearTimeout(timer);
  }, [placesLib, value]);

  const handleSelectSuggestion = async (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => {
    if (!suggestion.placePrediction) return;
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['location', 'formattedAddress', 'displayName', 'viewport'],
      });
      const loc = place.location;
      if (loc) {
        const formatted = place.formattedAddress || suggestion.placePrediction.text.text || value;
        skipNextFetchRef.current = true;
        onChange(formatted);
        onSelectPlace({
          lat: loc.lat(),
          lng: loc.lng(),
          formattedAddress: formatted,
          placeId: place.id,
        });
      }
      resetSession();
    } catch (err) {
      if (isMapsQuotaError(err)) {
        dispatchGmpQuotaExceeded();
      }
      resetSession();
    }
  };

  return (
    <div className="relative">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                setDropdownOpen(false);
                onTriggerGeocode();
              }
            }}
            placeholder="Digite rua, número, bairro, cidade ou CEP..."
            className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
          />
          {loadingSuggestions && (
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
              Buscando...
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setDropdownOpen(false);
            onTriggerGeocode();
          }}
          disabled={isGeocoding || !value.trim()}
          className="px-3 py-2 text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 rounded-lg disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0"
        >
          <MapPin className="w-3.5 h-3.5" />
          <span>{isGeocoding ? 'Validando...' : 'Validar Endereço'}</span>
        </button>
      </div>

      {dropdownOpen && suggestions.length > 0 && (
        <ul className="absolute z-40 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-48 overflow-y-auto divide-y divide-slate-100">
          {suggestions.map((sug, idx) => (
            <li key={sug.placePrediction?.placeId || idx}>
              <button
                type="button"
                onClick={() => handleSelectSuggestion(sug)}
                className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 flex items-start gap-2 transition-colors"
              >
                <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                <span className="text-slate-800">
                  {sug.placePrediction?.text.text || 'Endereço sugerido'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// Interactive Google Map Canvas wrapped cleanly only when APIProvider is mounted
const InteractiveGoogleMapCanvas: React.FC<{
  targetCoords: { lat: number; lng: number };
  agentCoords: { lat: number; lng: number } | null;
  schoolOriginCoords: { lat: number; lng: number };
  studentName: string;
  validatedAddress: string;
  showRoutePreview: boolean;
  onPinPositionChange: (coords: { lat: number; lng: number }) => void;
  onRouteComputed: (summary: RouteSummary | null) => void;
}> = ({
  targetCoords,
  agentCoords,
  schoolOriginCoords,
  studentName,
  validatedAddress,
  showRoutePreview,
  onPinPositionChange,
  onRouteComputed,
}) => {
  const loadingStatus = useApiLoadingStatus();
  const [studentMarkerRef, studentMarker] = useAdvancedMarkerRef();
  const [infoOpen, setInfoOpen] = useState(false);

  const routeOrigin = agentCoords || schoolOriginCoords;

  if (
    loadingStatus === APILoadingStatus.AUTH_FAILURE ||
    loadingStatus === APILoadingStatus.FAILED
  ) {
    return (
      <div className="w-full h-64 bg-slate-100 border border-slate-200 rounded-xl flex flex-col items-center justify-center p-4 text-center space-y-2">
        <MapPin className="w-6 h-6 text-slate-400" />
        <p className="text-xs font-semibold text-slate-700">
          Não foi possível carregar o mapa interativo neste momento.
        </p>
        <p className="text-[11px] text-slate-500 max-w-sm">
          Você ainda pode digitar o endereço, capturar o GPS do dispositivo e abrir o rastreamento
          diretamente no Google Maps.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full h-64 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
      <GoogleMap
        center={targetCoords}
        defaultZoom={15}
        mapId={GOOGLE_MAPS_DEMO_MAP_ID}
        gestureHandling="greedy"
        streetViewControl={false}
        mapTypeControl={false}
        internalUsageAttributionIds={INTERNAL_USAGE_ATTRIBUTION_IDS}
        style={{ width: '100%', height: '100%' }}
        onClick={(ev) => {
          const latLng = ev.detail?.latLng;
          if (latLng) {
            onPinPositionChange({ lat: latLng.lat, lng: latLng.lng });
          }
        }}
      >
        {/* Residência do Aluno (Pin Arrastável) */}
        <AdvancedMarker
          ref={studentMarkerRef}
          position={targetCoords}
          draggable
          onClick={() => setInfoOpen(true)}
          onDragEnd={(ev) => {
            const latLng = ev.latLng;
            if (latLng) {
              onPinPositionChange({ lat: latLng.lat(), lng: latLng.lng() });
            }
          }}
          title={`Residência: ${studentName}`}
        >
          <Pin background="#dc2626" borderColor="#991b1b" glyphColor="#ffffff" scale={1.15} />
        </AdvancedMarker>

        {infoOpen && studentMarker && (
          <InfoWindow anchor={studentMarker} onCloseClick={() => setInfoOpen(false)} maxWidth={240}>
            <div className="text-xs space-y-1 p-0.5">
              <div className="font-bold text-slate-900">{studentName}</div>
              <div className="text-[11px] text-slate-600">{validatedAddress}</div>
              <div className="text-[10px] font-mono tabular-nums text-slate-500">
                {targetCoords.lat.toFixed(5)}, {targetCoords.lng.toFixed(5)}
              </div>
            </div>
          </InfoWindow>
        )}

        {/* Posição Atual / Rastreamento do Agente */}
        {agentCoords && (
          <AdvancedMarker position={agentCoords} title="Agente de Busca Ativa (GPS)">
            <Pin background="#2563eb" borderColor="#1d4ed8" glyphColor="#ffffff" scale={1.0} />
          </AdvancedMarker>
        )}

        {/* Escola (Origem padrão caso agente não tenha GPS ativo) */}
        {!agentCoords && (
          <AdvancedMarker position={schoolOriginCoords} title="Unidade Escolar">
            <Pin background="#0f172a" borderColor="#020617" glyphColor="#ffffff" scale={0.9} />
          </AdvancedMarker>
        )}

        {showRoutePreview && (
          <VisitRoutePolylineOverlay
            origin={routeOrigin}
            destination={targetCoords}
            onRouteComputed={onRouteComputed}
          />
        )}
      </GoogleMap>
    </div>
  );
};

export const GoogleMapsAddressValidator: React.FC<GoogleMapsAddressValidatorProps> = ({
  studentName,
  initialAddress,
  initialCoords,
  schoolOriginCoords = DEFAULT_SCHOOL_COORDS,
  onLocationChange,
}) => {
  const { isConfigured, isLoadingKey } = useGoogleMapsAvailability();

  const resolvedInitialCoords =
    initialCoords && Number.isFinite(initialCoords.lat) && Number.isFinite(initialCoords.lng)
      ? initialCoords
      : schoolOriginCoords;

  const [addressQuery, setAddressQuery] = useState<string>(initialAddress);
  const [coords, setCoords] = useState<{ lat: number; lng: number }>(resolvedInitialCoords);
  const [latInput, setLatInput] = useState<string>(resolvedInitialCoords.lat.toFixed(5));
  const [lngInput, setLngInput] = useState<string>(resolvedInitialCoords.lng.toFixed(5));
  const [placeId, setPlaceId] = useState<string | undefined>(undefined);
  const [validationMethod, setValidationMethod] = useState<ValidationMethod>('address_autocomplete');
  const [precisionLabel, setPrecisionLabel] = useState<string>(
    'Coordenadas cadastrais iniciais (valide o endereço ou GPS abaixo)'
  );
  const [isValidated, setIsValidated] = useState<boolean>(false);

  const [isGeocoding, setIsGeocoding] = useState<boolean>(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [errorFeedback, setErrorFeedback] = useState<string | null>(null);
  const [showManualInputs, setShowManualInputs] = useState<boolean>(false);

  // Live Google Maps / Device GPS Tracking state (explicit revocable consent)
  const [agentLiveCoords, setAgentLiveCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [liveTrackingActive, setLiveTrackingActive] = useState<boolean>(false);
  const [showRoutePreview, setShowRoutePreview] = useState<boolean>(false);
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const watchIdRef = useRef<number | null>(null);

  // Stop geolocation watch on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const emitLocation = useCallback(
    (
      nextCoords: { lat: number; lng: number },
      nextAddress: string,
      method: ValidationMethod,
      nextPrecision: string,
      nextPlaceId?: string,
      nextAgentCoords?: { lat: number; lng: number } | null
    ) => {
      setCoords(nextCoords);
      setLatInput(nextCoords.lat.toFixed(5));
      setLngInput(nextCoords.lng.toFixed(5));
      setValidationMethod(method);
      setPrecisionLabel(nextPrecision);
      setPlaceId(nextPlaceId);
      setIsValidated(true);

      onLocationChange({
        coords: nextCoords,
        formattedAddress: nextAddress,
        placeId: nextPlaceId,
        method,
        precisionLabel: nextPrecision,
        agentLiveCoords: nextAgentCoords !== undefined ? nextAgentCoords : agentLiveCoords,
      });
    },
    [agentLiveCoords, onLocationChange]
  );

  // Geocode typed address via server proxy (/api/maps/geocode)
  const handleGeocodeTypedAddress = async () => {
    const trimmed = addressQuery.trim();
    if (!trimmed) {
      setErrorFeedback('Digite o endereço completo antes de validar.');
      return;
    }

    setIsGeocoding(true);
    setErrorFeedback(null);
    setStatusFeedback(null);

    const res = await geocodeAddressViaServer({ address: trimmed });
    setIsGeocoding(false);

    if (res.found && typeof res.lat === 'number' && typeof res.lng === 'number') {
      const formatted = res.formattedAddress || trimmed;
      const precision = translateLocationPrecision(res.locationType);
      setAddressQuery(formatted);
      setShowRoutePreview(true);
      emitLocation(
        { lat: res.lat, lng: res.lng },
        formatted,
        'address_autocomplete',
        precision,
        res.placeId
      );
      setStatusFeedback('Endereço localizado e coordenadas fixadas no Google Maps.');
    } else if (res.error) {
      setErrorFeedback(res.error);
    } else {
      setErrorFeedback(
        'Endereço não localizado com exatidão. Inclua número, bairro e cidade ou ajuste o pino no mapa.'
      );
    }
  };

  // Capture device GPS once for field validation
  const handleCaptureDeviceGps = () => {
    setErrorFeedback(null);
    setStatusFeedback(null);

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorFeedback('Este navegador não oferece suporte à captura de GPS do dispositivo.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const nextCoords = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        setAgentLiveCoords(nextCoords);

        // Reverse geocode via backend proxy to display confirmed street name
        const rev = await geocodeAddressViaServer({ lat: nextCoords.lat, lng: nextCoords.lng });
        const resolvedAddress =
          rev.found && rev.formattedAddress ? rev.formattedAddress : addressQuery;
        if (rev.found && rev.formattedAddress) {
          setAddressQuery(rev.formattedAddress);
        }

        emitLocation(
          nextCoords,
          resolvedAddress,
          'device_gps',
          translateLocationPrecision('GPS_DEVICE'),
          rev.placeId,
          nextCoords
        );
        setStatusFeedback(
          `GPS capturado com precisão aproximada de ${Math.round(pos.coords.accuracy || 15)}m.`
        );
      },
      () => {
        setErrorFeedback(
          'Permissão de GPS indisponível ou negada. Use a digitação de endereço pelo Google Maps acima.'
        );
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // Explicit, revocable real-time agent tracking toggle
  const handleToggleLiveTracking = () => {
    setErrorFeedback(null);
    if (liveTrackingActive) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setLiveTrackingActive(false);
      setStatusFeedback('Rastreamento GPS em tempo real encerrado pelo operador.');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorFeedback('Geolocalização não disponível neste dispositivo.');
      return;
    }

    setLiveTrackingActive(true);
    setShowRoutePreview(true);
    setStatusFeedback('Rastreamento em tempo real ativado: acompanhando trajeto até a residência.');

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const nextAgent = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        setAgentLiveCoords(nextAgent);
      },
      () => {
        setErrorFeedback('Sinal de GPS interrompido durante o rastreamento.');
        setLiveTrackingActive(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
    );
  };

  // Apply manually typed coordinates
  const handleApplyManualCoords = async () => {
    const parsedLat = Number(latInput.replace(',', '.'));
    const parsedLng = Number(lngInput.replace(',', '.'));
    if (
      !Number.isFinite(parsedLat) ||
      !Number.isFinite(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      setErrorFeedback('Informe latitude (-90 a 90) e longitude (-180 a 180) válidas.');
      return;
    }

    setErrorFeedback(null);
    const rev = await geocodeAddressViaServer({ lat: parsedLat, lng: parsedLng });
    const nextAddr = rev.found && rev.formattedAddress ? rev.formattedAddress : addressQuery;
    if (rev.found && rev.formattedAddress) {
      setAddressQuery(rev.formattedAddress);
    }

    emitLocation(
      { lat: parsedLat, lng: parsedLng },
      nextAddr,
      'manual_coords',
      translateLocationPrecision('MANUAL_PIN'),
      rev.placeId
    );
    setStatusFeedback('Coordenadas manuais aplicadas e verificadas.');
  };

  const handlePinDragOrClick = async (nextCoords: { lat: number; lng: number }) => {
    const rounded = {
      lat: Number(nextCoords.lat.toFixed(6)),
      lng: Number(nextCoords.lng.toFixed(6)),
    };
    emitLocation(
      rounded,
      addressQuery,
      'manual_coords',
      translateLocationPrecision('MANUAL_PIN'),
      placeId
    );
    const rev = await geocodeAddressViaServer({ lat: rounded.lat, lng: rounded.lng });
    if (rev.found && rev.formattedAddress) {
      setAddressQuery(rev.formattedAddress);
      emitLocation(
        rounded,
        rev.formattedAddress,
        'manual_coords',
        translateLocationPrecision(rev.locationType || 'MANUAL_PIN'),
        rev.placeId
      );
    }
  };

  const trackingUrl = buildGoogleMapsTrackingUrl(coords, agentLiveCoords);
  const pinUrl = buildGoogleMapsPinUrl(coords);

  return (
    <div className="bg-blue-50/50 border border-blue-200 rounded-xl p-3.5 space-y-3">
      {/* Header & Status */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Navigation className="w-4 h-4 text-blue-600 shrink-0" />
          <div>
            <span className="text-xs font-bold text-blue-950 block">
              Validação de Endereço, GPS & Rastreamento (Google Maps)
            </span>
            <span className="text-[11px] text-blue-800">{precisionLabel}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {isValidated && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
              <CheckCircle2 className="w-3 h-3" />
              <span>
                {validationMethod === 'device_gps'
                  ? 'GPS Verificado'
                  : validationMethod === 'address_autocomplete'
                  ? 'Google Maps Validado'
                  : 'Ajustado no Mapa'}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* 1. Address Input + Places Autocomplete / Geocoding Validation */}
      <div className="space-y-1.5">
        <label className="block text-[11px] font-semibold text-slate-700">
          Digitação do Endereço da Residência (Busca & Validação Automática)
        </label>

        {isConfigured ? (
          <PlacesAutocompleteSearchInput
            value={addressQuery}
            onChange={setAddressQuery}
            onSelectPlace={(res) => {
              setErrorFeedback(null);
              setShowRoutePreview(true);
              emitLocation(
                { lat: res.lat, lng: res.lng },
                res.formattedAddress,
                'address_autocomplete',
                translateLocationPrecision('PLACES_AUTOCOMPLETE'),
                res.placeId
              );
              setStatusFeedback('Endereço selecionado via Google Places e posicionado no mapa.');
            }}
            onTriggerGeocode={handleGeocodeTypedAddress}
            isGeocoding={isGeocoding}
          />
        ) : (
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={addressQuery}
                onChange={(e) => setAddressQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleGeocodeTypedAddress();
                  }
                }}
                placeholder="Digite rua, número, bairro, cidade ou CEP..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
              />
            </div>
            <button
              type="button"
              onClick={handleGeocodeTypedAddress}
              disabled={isGeocoding || !addressQuery.trim()}
              className="px-3 py-2 text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 rounded-lg disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{isGeocoding ? 'Validando...' : 'Validar Endereço'}</span>
            </button>
          </div>
        )}
      </div>

      {/* 2. Interactive Controls Toolbar: Device GPS + Live Tracking + Manual Coordinates */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleCaptureDeviceGps}
          className="px-2.5 py-1.5 text-[11px] font-semibold bg-blue-600 text-white hover:bg-blue-700 rounded-lg inline-flex items-center gap-1.5"
        >
          <LocateFixed className="w-3.5 h-3.5" />
          <span>Capturar GPS Atual</span>
        </button>

        <button
          type="button"
          onClick={handleToggleLiveTracking}
          className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border inline-flex items-center gap-1.5 transition-colors ${
            liveTrackingActive
              ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Radio className="w-3.5 h-3.5" />
          <span>
            {liveTrackingActive
              ? 'Rastreamento Ativo (Parar)'
              : 'Ativar Rastreamento em Tempo Real'}
          </span>
        </button>

        {isConfigured && (
          <button
            type="button"
            onClick={() => setShowRoutePreview((prev) => !prev)}
            className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border inline-flex items-center gap-1.5 ${
              showRoutePreview
                ? 'bg-blue-100 text-blue-900 border-blue-300'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Route className="w-3.5 h-3.5" />
            <span>{showRoutePreview ? 'Ocultar Trajeto' : 'Traçar Rota no Mapa'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowManualInputs((prev) => !prev)}
          className="px-2.5 py-1.5 text-[11px] font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Coordenadas Manuais</span>
        </button>

        <a
          href={trackingUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg inline-flex items-center gap-1.5"
        >
          <Compass className="w-3.5 h-3.5" />
          <span>Rastrear no Google Maps</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>

      {/* Optional Manual Coordinates Panel */}
      {showManualInputs && (
        <div className="bg-white border border-slate-200 rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-end gap-2">
          <div className="flex-1">
            <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
              Latitude
            </label>
            <input
              type="text"
              value={latInput}
              onChange={(e) => setLatInput(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
            />
          </div>
          <div className="flex-1">
            <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
              Longitude
            </label>
            <input
              type="text"
              value={lngInput}
              onChange={(e) => setLngInput(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
            />
          </div>
          <button
            type="button"
            onClick={handleApplyManualCoords}
            className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 rounded shrink-0"
          >
            Aplicar Lat/Lng
          </button>
        </div>
      )}

      {/* Feedback Strips */}
      {statusFeedback && (
        <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
          {statusFeedback}
        </div>
      )}
      {errorFeedback && (
        <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
          {errorFeedback}
        </div>
      )}

      {/* 3. Embedded Interactive Google Map (with explicit height h-64) */}
      {isConfigured ? (
        <div className="space-y-1.5">
          <InteractiveGoogleMapCanvas
            targetCoords={coords}
            agentCoords={agentLiveCoords}
            schoolOriginCoords={schoolOriginCoords}
            studentName={studentName}
            validatedAddress={addressQuery}
            showRoutePreview={showRoutePreview}
            onPinPositionChange={handlePinDragOrClick}
            onRouteComputed={setRouteSummary}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="font-mono tabular-nums">
              Pin fixado: Lat {coords.lat.toFixed(5)}, Lng {coords.lng.toFixed(5)} · Arraste o pino
              vermelho ou clique no mapa para ajuste fino
            </span>
            {routeSummary && routeSummary.distanceMeters > 0 && (
              <span className="font-semibold text-blue-800 font-mono tabular-nums">
                Rota Google Maps: {(routeSummary.distanceMeters / 1000).toFixed(1)} km · ~
                {Math.max(1, Math.round(routeSummary.durationMillis / 60000))} min
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono tabular-nums text-slate-700">
              Coordenadas atuais: Lat {coords.lat.toFixed(5)}, Lng {coords.lng.toFixed(5)}
            </span>
            <a
              href={pinUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-700 hover:underline font-medium inline-flex items-center gap-1"
            >
              <span>Visualizar ponto no Google Maps</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          {!isLoadingKey && (
            <p className="text-[11px] text-slate-500">
              O mapa incorporado e o preenchimento automático aparecem automaticamente quando a
              chave do Google Maps (`VITE_GOOGLE_MAPS_API_KEY` / `GOOGLE_MAPS_API_KEY`) estiver
              ativa no ambiente.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
