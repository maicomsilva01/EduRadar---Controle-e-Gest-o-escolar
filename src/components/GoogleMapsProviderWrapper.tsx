import React, { createContext, useContext, useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  dispatchGmpQuotaExceeded,
  fetchRuntimeMapsApiKey,
  getInitialViteMapsKey,
  isMapsQuotaError,
} from '../services/googleMapsService';

interface GoogleMapsContextValue {
  apiKey: string;
  isConfigured: boolean;
  isLoadingKey: boolean;
}

const GoogleMapsContext = createContext<GoogleMapsContextValue>({
  apiKey: '',
  isConfigured: false,
  isLoadingKey: true,
});

export function useGoogleMapsAvailability(): GoogleMapsContextValue {
  return useContext(GoogleMapsContext);
}

const MAPS_LIBRARIES: ('places' | 'routes' | 'marker')[] = ['places', 'routes', 'marker'];

export const GoogleMapsProviderWrapper: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const initialKey = getInitialViteMapsKey();
  const [apiKey, setApiKey] = useState<string>(initialKey);
  const [isLoadingKey, setIsLoadingKey] = useState<boolean>(!initialKey);

  useEffect(() => {
    let active = true;
    if (initialKey) {
      setIsLoadingKey(false);
      return;
    }

    fetchRuntimeMapsApiKey()
      .then((key) => {
        if (!active) return;
        setApiKey(key);
        setIsLoadingKey(false);
      })
      .catch(() => {
        if (!active) return;
        setIsLoadingKey(false);
      });

    return () => {
      active = false;
    };
  }, [initialKey]);

  const contextValue: GoogleMapsContextValue = {
    apiKey,
    isConfigured: Boolean(apiKey),
    isLoadingKey,
  };

  return (
    <GoogleMapsContext.Provider value={contextValue}>
      {apiKey ? (
        <APIProvider
          apiKey={apiKey}
          language="pt-BR"
          region="BR"
          libraries={MAPS_LIBRARIES}
          onError={(err) => {
            if (isMapsQuotaError(err)) {
              dispatchGmpQuotaExceeded();
            }
          }}
        >
          {children}
        </APIProvider>
      ) : (
        children
      )}
    </GoogleMapsContext.Provider>
  );
};
