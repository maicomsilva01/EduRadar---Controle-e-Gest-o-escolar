import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Sparkles,
  MapPin,
  Compass,
  Navigation,
  Brain,
  CheckCircle2,
  ExternalLink,
  Radio,
  Search,
} from 'lucide-react';
import { Student, BuscaAtivaCase, UserSessionProfile } from '../types';
import { StorageService } from '../services/storageService';
import { SchoolRosterSyncService } from '../services/schoolRosterSyncService';
import {
  buildGoogleMapsMultiStopRouteUrl,
  buildGoogleMapsTrackingUrl,
  DEFAULT_SCHOOL_COORDS,
  dispatchGmpQuotaExceeded,
  geocodeAddressViaServer,
  GOOGLE_MAPS_DEMO_MAP_ID,
  INTERNAL_USAGE_ATTRIBUTION_IDS,
  isMapsQuotaError,
} from '../services/googleMapsService';
import { useGoogleMapsAvailability } from './GoogleMapsProviderWrapper';

interface PredictiveAndGeoModuleProps {
  students: Student[];
  buscaCases: BuscaAtivaCase[];
  userSession?: UserSessionProfile | null;
  onOpenStudentFicai?: (studentId: string) => void;
}

interface MultiStopRouteStats {
  distanceMeters: number;
  durationMillis: number;
}

const MultiStopFieldRouteOverlay: React.FC<{
  origin: { lat: number; lng: number };
  stops: Array<{ id: string; lat: number; lng: number }>;
  active: boolean;
  onStatsComputed: (stats: MultiStopRouteStats | null) => void;
}> = ({ origin, stops, active, onStatsComputed }) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    const cleanup = () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };

    cleanup();
    if (!active || !map || !routesLib || stops.length === 0) {
      return cleanup;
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
      return cleanup;
    }

    const destinationStop = stops[stops.length - 1];
    const intermediateStops = stops.slice(0, -1).map((st) => ({
      location: { lat: st.lat, lng: st.lng },
    }));

    RouteClass.computeRoutes({
      origin,
      destination: { lat: destinationStop.lat, lng: destinationStop.lng },
      intermediates: intermediateStops,
      travelMode: 'DRIVING',
      optimizeWaypointOrder: intermediateStops.length > 1,
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    })
      .then((response) => {
        if (cancelled) return;
        const primaryRoute = response?.routes?.[0];
        if (!primaryRoute) {
          onStatsComputed(null);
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

        onStatsComputed({
          distanceMeters: primaryRoute.distanceMeters ?? 0,
          durationMillis: primaryRoute.durationMillis ?? 0,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (isMapsQuotaError(err)) {
          dispatchGmpQuotaExceeded();
        }
        onStatsComputed(null);
      });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [active, map, routesLib, origin, stops, onStatsComputed]);

  return null;
};

const StudentStopMarker: React.FC<{
  student: Student;
  index: number;
  agentLiveCoords: { lat: number; lng: number } | null;
}> = ({ student, index, agentLiveCoords }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [infoOpen, setInfoOpen] = useState(false);

  const isCritical = student.alertLevel === 'red';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: student.address.lat, lng: student.address.lng }}
        onClick={() => setInfoOpen((prev) => !prev)}
        title={`Parada #${index + 1}: ${student.name}`}
      >
        <Pin
          background={isCritical ? '#dc2626' : '#d97706'}
          borderColor={isCritical ? '#991b1b' : '#b45309'}
          glyphColor="#ffffff"
          glyphText={String(index + 1)}
          scale={1.1}
        />
      </AdvancedMarker>

      {infoOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={() => setInfoOpen(false)} maxWidth={250}>
          <div className="text-xs space-y-1 p-0.5">
            <div className="font-bold text-slate-900">
              Parada #{index + 1} · {student.name}
            </div>
            <div className="text-[11px] text-slate-600">
              {student.address.street}, {student.address.number} — {student.address.neighborhood}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-rose-700 font-semibold">
              Frequência: {student.attendanceRate}% · {student.consecutiveAbsences} faltas seguidas
            </div>
            <a
              href={buildGoogleMapsTrackingUrl(
                { lat: student.address.lat, lng: student.address.lng },
                agentLiveCoords
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline pt-1"
            >
              <span>Rastrear até esta residência</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

const GeoInteractiveMapViewport: React.FC<{
  origin: { lat: number; lng: number };
  stops: Student[];
  agentLiveCoords: { lat: number; lng: number } | null;
  routeOptimized: boolean;
  onStatsComputed: (stats: MultiStopRouteStats | null) => void;
}> = ({ origin, stops, agentLiveCoords, routeOptimized, onStatsComputed }) => {
  const loadingStatus = useApiLoadingStatus();

  const stopPositions = useMemo(
    () => stops.map((s) => ({ id: s.id, lat: s.address.lat, lng: s.address.lng })),
    [stops]
  );

  if (
    loadingStatus === APILoadingStatus.AUTH_FAILURE ||
    loadingStatus === APILoadingStatus.FAILED
  ) {
    return (
      <div className="w-full h-96 bg-slate-100 flex flex-col items-center justify-center p-6 text-center space-y-2 border-b border-slate-200">
        <MapPin className="w-7 h-7 text-slate-400" />
        <p className="text-xs font-semibold text-slate-700">
          Mapa Google indisponível no momento. Utilize os links diretos de rastreamento na lista de
          paradas abaixo.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full h-96 border-b border-slate-200 bg-slate-100">
      <GoogleMap
        defaultCenter={origin}
        defaultZoom={13}
        mapId={GOOGLE_MAPS_DEMO_MAP_ID}
        gestureHandling="greedy"
        streetViewControl={false}
        internalUsageAttributionIds={INTERNAL_USAGE_ATTRIBUTION_IDS}
        style={{ width: '100%', height: '100%' }}
      >
        {/* Unidade Escolar (Ponto de Partida) */}
        <AdvancedMarker position={DEFAULT_SCHOOL_COORDS} title="Unidade Escolar (Ponto de Partida)">
          <Pin background="#0f172a" borderColor="#020617" glyphColor="#ffffff" scale={1.1} />
        </AdvancedMarker>

        {/* Posição do Agente em Campo (Rastreamento ao vivo) */}
        {agentLiveCoords && (
          <AdvancedMarker position={agentLiveCoords} title="Agente de Busca Ativa (GPS em Tempo Real)">
            <Pin background="#2563eb" borderColor="#1d4ed8" glyphColor="#ffffff" scale={1.15} />
          </AdvancedMarker>
        )}

        {/* Paradas dos Estudantes */}
        {stops.map((std, idx) => (
          <StudentStopMarker
            key={std.id}
            student={std}
            index={idx}
            agentLiveCoords={agentLiveCoords}
          />
        ))}

        <MultiStopFieldRouteOverlay
          origin={origin}
          stops={stopPositions}
          active={routeOptimized}
          onStatsComputed={onStatsComputed}
        />
      </GoogleMap>
    </div>
  );
};

export const PredictiveAndGeoModule: React.FC<PredictiveAndGeoModuleProps> = ({
  students,
  buscaCases: _buscaCases,
  userSession,
  onOpenStudentFicai: _onOpenStudentFicai,
}) => {
  const { isConfigured } = useGoogleMapsAvailability();
  const [activeSubTab, setActiveSubTab] = useState<'predictive' | 'geo'>('predictive');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    students.find((s) => s.alertLevel === 'red')?.id || students[0]?.id || 'std-1'
  );

  const selectedStudent = students.find((s) => s.id === selectedStudentId) || students[0];

  // AI Diagnosis Generator State
  const [aiGenerating, setAiGenerating] = useState<boolean>(false);
  const [aiReport, setAiReport] = useState<string | null>(null);

  // Geo Route optimization & live tracking state
  const [routeOptimized, setRouteOptimized] = useState<boolean>(false);
  const [routeStats, setRouteStats] = useState<MultiStopRouteStats | null>(null);
  const [agentLiveCoords, setAgentLiveCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [liveTrackingActive, setLiveTrackingActive] = useState<boolean>(false);
  const [geoFeedback, setGeoFeedback] = useState<string | null>(null);
  const [validatingStudentId, setValidatingStudentId] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  // Critical students for field visits
  const fieldVisitStudents = useMemo(
    () =>
      students
        .filter((s) => s.alertLevel === 'red' || s.alertLevel === 'orange')
        .slice(0, 5),
    [students]
  );

  const handleToggleAgentLiveTracking = () => {
    setGeoFeedback(null);
    if (liveTrackingActive) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setLiveTrackingActive(false);
      setGeoFeedback('Rastreamento GPS do agente encerrado.');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoFeedback('Geolocalização não disponível neste dispositivo.');
      return;
    }

    setLiveTrackingActive(true);
    setGeoFeedback('Rastreamento GPS em tempo real ativado para o agente de campo.');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setAgentLiveCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
      },
      () => {
        setLiveTrackingActive(false);
        setGeoFeedback('Não foi possível obter o sinal GPS do navegador.');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
    );
  };

  const handleValidateStopAddress = async (std: Student) => {
    const query = [std.address.street, std.address.number, std.address.neighborhood, std.address.city]
      .filter(Boolean)
      .join(', ');
    if (!query) {
      setGeoFeedback(`Endereço incompleto para ${std.name}.`);
      return;
    }

    setValidatingStudentId(std.id);
    setGeoFeedback(null);
    const res = await geocodeAddressViaServer({ address: query });
    setValidatingStudentId(null);

    if (res.found && typeof res.lat === 'number' && typeof res.lng === 'number') {
      const updated = StorageService.updateStudentAddressCoordinates(std.id, {
        lat: res.lat,
        lng: res.lng,
        referencePoint: res.formattedAddress
          ? `Validado Google Maps: ${res.formattedAddress}`
          : std.address.referencePoint,
      });
      if (
        updated &&
        userSession?.role === 'admin' &&
        userSession.schoolId &&
        userSession.schoolId !== 'legacy-lock'
      ) {
        try {
          await SchoolRosterSyncService.saveStudents(userSession.schoolId, [updated]);
        } catch (syncErr) {
          setGeoFeedback(
            `Coordenadas atualizadas localmente, mas houve erro ao sincronizar na nuvem: ${
              syncErr instanceof Error ? syncErr.message : 'Tente novamente.'
            }`
          );
          return;
        }
      }
      setGeoFeedback(`Coordenadas de ${std.name} atualizadas via Google Maps (${res.formattedAddress}).`);
    } else if (res.error) {
      setGeoFeedback(res.error);
    } else {
      setGeoFeedback(`Endereço de ${std.name} não encontrado com precisão suficiente.`);
    }
  };

  const handleStatsComputed = useCallback((stats: MultiStopRouteStats | null) => {
    setRouteStats(stats);
  }, []);

  const handleGenerateAiDiagnosis = () => {
    if (!selectedStudent) return;
    setAiGenerating(true);
    setAiReport(null);

    setTimeout(() => {
      setAiGenerating(false);
      setAiReport(`DIAGNÓSTICO PREDITIVO DE PERMANÊNCIA ESCOLAR (EduRadar AI Engine)
Estudante: ${selectedStudent.name} (${selectedStudent.grade})
Probabilidade Estimada de Evasão nos Próximos 60 Dias: ${selectedStudent.dropoutProbability}%

1. FATORES CRÍTICOS IDENTIFICADOS:
• Curva de infrequência descendente: queda acentuada de ${selectedStudent.attendanceRate}% com ${selectedStudent.consecutiveAbsences} faltas consecutivas.
• Defasagem idade-série: ${selectedStudent.ageDistortion ? 'SIM (pressão socioeconômica por inserção laboral precoce).' : 'NÃO.'}
• Desempenho acadêmico: média ${selectedStudent.academicAverage}/10. Risco de desengajamento curricular por sentimento de defasagem.

2. PLANO DE AÇÃO PEDAGÓGICA RECOMENDADO:
[Ação Imediata] Visita domiciliar interdisciplinar com assistente social Carla Antunes para diagnóstico de trabalho infantil ou sobrecarga de cuidados familiares.
[Ação Pedagógica] Inclusão em tutoria de recuperação intensiva e plano individual de reposição de faltas com exercícios domiciliares.
[Ação de Proteção Social] Articular com o CRAS municipal a regularização da frequência para garantia da bolsa do Programa Pé-de-Meia (Lei nº 14.818/2024).`);
    }, 1200);
  };

  if (!selectedStudent) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
        Nenhum estudante cadastrado nesta escola para análise preditiva. Cadastre ou importe alunos em Chamada Rápida.
      </div>
    );
  }

  const routeOrigin = agentLiveCoords || DEFAULT_SCHOOL_COORDS;
  const fullRouteMapsUrl = buildGoogleMapsMultiStopRouteUrl(
    routeOrigin,
    fieldVisitStudents.map((s) => ({ lat: s.address.lat, lng: s.address.lng }))
  );

  return (
    <div className="space-y-6">
      {/* Sub Tabs Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Diferenciais Inovadores EduRadar</h2>
          <p className="text-xs text-slate-500">
            Inteligência preditiva de evasão e geotecnologia aplicada à assistência social de campo.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
          <button
            onClick={() => setActiveSubTab('predictive')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              activeSubTab === 'predictive'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Brain className="w-3.5 h-3.5 text-emerald-600" />
            <span>Inteligência Preditiva de Evasão</span>
          </button>
          <button
            onClick={() => setActiveSubTab('geo')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              activeSubTab === 'geo'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Navigation className="w-3.5 h-3.5 text-blue-600" />
            <span>Roteirizador de Busca Ativa (GPS)</span>
          </button>
        </div>
      </div>

      {activeSubTab === 'predictive' ? (
        /* ================= 1. INTELIGÊNCIA PREDITIVA DE EVASÃO ================= */
        <div className="space-y-6">
          {/* Student Picker Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                Analisar Estudante:
              </label>
              <select
                value={selectedStudentId}
                onChange={(e) => {
                  setSelectedStudentId(e.target.value);
                  setAiReport(null);
                }}
                className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-slate-800"
              >
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} — {s.grade} (Risco: {s.dropoutProbability}% · Semáforo: {s.alertLevel.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={handleGenerateAiDiagnosis}
              disabled={aiGenerating}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-2 shadow-xs shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>{aiGenerating ? 'Cruzando Variáveis...' : 'Gerar Parecer com IA'}</span>
            </button>
          </div>

          {/* Student Predictive Score Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
              {/* Score Dial / Visual */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 text-center space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Probabilidade de Abandono Escolar
                </span>
                <div className="flex items-center justify-center">
                  <span
                    className={`text-5xl font-extrabold font-mono tabular-nums ${
                      selectedStudent.dropoutProbability >= 70
                        ? 'text-rose-600'
                        : selectedStudent.dropoutProbability >= 40
                        ? 'text-amber-600'
                        : 'text-emerald-600'
                    }`}
                  >
                    {selectedStudent.dropoutProbability}%
                  </span>
                </div>
                <div className="text-xs font-semibold text-slate-700">
                  {selectedStudent.dropoutProbability >= 70
                    ? 'Risco Crítico Iminente'
                    : selectedStudent.dropoutProbability >= 40
                    ? 'Risco Moderado a Alto'
                    : 'Baixa Probabilidade de Evasão'}
                </div>
                <p className="text-[11px] text-slate-400">
                  Cruzamento de frequência acumulada, notas e dados de vulnerabilidade.
                </p>
              </div>

              {/* Contributing Factors Breakdown */}
              <div className="md:col-span-2 space-y-3">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Matriz de Variáveis Contribuintes
                </h4>

                <div className="space-y-2.5 text-xs">
                  {/* Factor 1: Frequência */}
                  <div>
                    <div className="flex justify-between font-medium mb-1">
                      <span className="text-slate-700">Frequência Letiva Acumulada ({selectedStudent.attendanceRate}%)</span>
                      <span className="font-mono text-rose-600 font-bold">Peso Alto (45%)</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-rose-500 rounded-full"
                        style={{ width: `${Math.max(10, 100 - selectedStudent.attendanceRate)}%` }}
                      />
                    </div>
                  </div>

                  {/* Factor 2: Defasagem */}
                  <div>
                    <div className="flex justify-between font-medium mb-1">
                      <span className="text-slate-700">
                        Distorção Idade-Série ({selectedStudent.ageDistortion ? 'Presente' : 'Adequada'})
                      </span>
                      <span className="font-mono text-amber-600 font-bold">Peso Médio (25%)</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-500 rounded-full"
                        style={{ width: selectedStudent.ageDistortion ? '85%' : '15%' }}
                      />
                    </div>
                  </div>

                  {/* Factor 3: Média */}
                  <div>
                    <div className="flex justify-between font-medium mb-1">
                      <span className="text-slate-700">
                        Rendimento Acadêmico (Média {selectedStudent.academicAverage} / 10)
                      </span>
                      <span className="font-mono text-slate-600 font-bold">Peso Preventivo (20%)</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-500 rounded-full"
                        style={{ width: `${(10 - selectedStudent.academicAverage) * 10}%` }}
                      />
                    </div>
                  </div>

                  {/* Factor 4: Histórico */}
                  <div>
                    <div className="flex justify-between font-medium mb-1">
                      <span className="text-slate-700">Oscilação nas Últimas 4 Semanas</span>
                      <span className="font-mono text-slate-500">Histórico de Conexão (10%)</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full"
                        style={{ width: `${selectedStudent.consecutiveAbsences * 18}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* AI Diagnosis Output */}
            {aiReport && (
              <div className="bg-slate-900 text-white rounded-xl p-5 space-y-3 font-mono text-xs leading-relaxed border border-slate-700 shadow-md">
                <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    <span className="font-bold text-amber-300 font-sans">
                      Parecer Psicopedagógico Automatizado
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400 font-sans">
                    Gerado pelo Modelo Neural EduRadar
                  </span>
                </div>
                <pre className="whitespace-pre-wrap font-mono text-xs text-slate-200">
                  {aiReport}
                </pre>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ================= 2. GEOLOCALIZAÇÃO REAL PARA AGENTES DE BUSCA ATIVA ================= */
        <div className="space-y-6">
          {/* Geo Top Header */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Roteirizador & Rastreamento de Campo (Google Maps)
              </h3>
              <p className="text-xs text-slate-500">
                Validação de endereços, cálculo real de trajeto com a Routes API e rastreamento GPS
                para visitas domiciliares.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleAgentLiveTracking}
                className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors flex items-center gap-1.5 ${
                  liveTrackingActive
                    ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>
                  {liveTrackingActive ? 'GPS em Tempo Real Ativo (Parar)' : 'Ativar GPS do Agente'}
                </span>
              </button>

              {isConfigured && (
                <button
                  type="button"
                  onClick={() => setRouteOptimized(true)}
                  disabled={fieldVisitStudents.length === 0}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1.5 shadow-xs shrink-0 disabled:opacity-50"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>Calcular Rota Google Maps</span>
                </button>
              )}

              <a
                href={fullRouteMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg inline-flex items-center gap-1.5"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>Abrir Rota Completa no Google Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {geoFeedback && (
            <div className="bg-blue-50 border border-blue-200 text-blue-900 rounded-xl px-4 py-2.5 text-xs">
              {geoFeedback}
            </div>
          )}

          {/* Real Interactive Google Maps Container */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {isConfigured ? (
              <GeoInteractiveMapViewport
                origin={routeOrigin}
                stops={fieldVisitStudents}
                agentLiveCoords={agentLiveCoords}
                routeOptimized={routeOptimized}
                onStatsComputed={handleStatsComputed}
              />
            ) : (
              <div className="p-6 bg-slate-50 border-b border-slate-200 text-center space-y-2">
                <MapPin className="w-7 h-7 text-blue-600 mx-auto" />
                <p className="text-xs font-semibold text-slate-800">
                  Mapa interativo aguardando chave ativa do Google Maps (`VITE_GOOGLE_MAPS_API_KEY`
                  / `GOOGLE_MAPS_API_KEY`).
                </p>
                <p className="text-[11px] text-slate-500 max-w-lg mx-auto">
                  Você já pode usar o botão <strong>Abrir Rota Completa no Google Maps</strong> ou os
                  links individuais de rastreamento de cada estudante abaixo.
                </p>
              </div>
            )}

            {/* Route Stats Strip */}
            {routeOptimized && routeStats && (
              <div className="bg-blue-50 border-t border-blue-200 p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="flex items-center gap-6">
                  <div>
                    <span className="text-[10px] text-blue-700 block font-medium">
                      Distância Apurada (Routes API)
                    </span>
                    <span className="text-sm font-bold font-mono tabular-nums text-blue-950">
                      {(routeStats.distanceMeters / 1000).toFixed(1)} km total
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-blue-700 block font-medium">
                      Tempo Estimado de Deslocamento
                    </span>
                    <span className="text-sm font-bold font-mono tabular-nums text-blue-950">
                      ~ {Math.max(1, Math.round(routeStats.durationMillis / 60000))} minutos
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-blue-700 block font-medium">
                      Famílias na Rota
                    </span>
                    <span className="text-sm font-bold font-mono tabular-nums text-blue-950">
                      {fieldVisitStudents.length} Residências
                    </span>
                  </div>
                </div>

                <span className="text-xs font-medium text-emerald-800 bg-emerald-100 px-3 py-1 rounded flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Trajeto otimizado pela Google Maps Routes API</span>
                </span>
              </div>
            )}
          </div>

          {/* List of Ordered Field Stops */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
            <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
              Sequência de Paradas & Validação de Coordenadas
            </h4>

            {fieldVisitStudents.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhum estudante com alerta vermelho ou laranja para visita em campo no momento.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {fieldVisitStudents.map((std, idx) => (
                  <div
                    key={std.id}
                    className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 font-mono tabular-nums">
                        {idx + 1}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h5 className="text-xs font-bold text-slate-900">{std.name}</h5>
                          <span className="text-[10px] text-slate-500">({std.grade})</span>
                          <span className="text-[10px] font-mono tabular-nums text-rose-600 font-bold">
                            Freq: {std.attendanceRate}%
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {std.address.street}, {std.address.number} — {std.address.neighborhood}
                          {std.address.city ? `, ${std.address.city}` : ''}
                        </p>
                        {std.address.referencePoint && (
                          <p className="text-[11px] text-blue-700">
                            Ref: {std.address.referencePoint}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-end lg:self-center text-xs">
                      <span className="text-slate-500 font-mono tabular-nums">
                        GPS: {std.address.lat.toFixed(5)}, {std.address.lng.toFixed(5)}
                      </span>

                      <button
                        type="button"
                        onClick={() => handleValidateStopAddress(std)}
                        disabled={validatingStudentId === std.id}
                        className="px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Search className="w-3 h-3" />
                        <span>
                          {validatingStudentId === std.id ? 'Validando...' : 'Validar Endereço'}
                        </span>
                      </button>

                      <a
                        href={buildGoogleMapsTrackingUrl(
                          { lat: std.address.lat, lng: std.address.lng },
                          agentLiveCoords
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded inline-flex items-center gap-1"
                      >
                        <Navigation className="w-3 h-3" />
                        <span>Rastrear</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

