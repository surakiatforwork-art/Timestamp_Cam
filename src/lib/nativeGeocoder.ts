import { registerPlugin } from '@capacitor/core';
import type { LocationDetails } from '../types';

export interface NativeGeocodeResult {
    lat: number;
    lng: number;
    displayName: string | null;
    title?: string | null;
    details: LocationDetails | null;
}

interface NativeGeocoderPlugin {
    reverseGeocode(options: { latitude: number; longitude: number; language?: string }): Promise<{ found?: boolean } & Partial<NativeGeocodeResult>>;
    forwardGeocode(options: { query: string; limit?: number; language?: string }): Promise<{ results: NativeGeocodeResult[] }>;
}

export const NativeGeocoder = registerPlugin<NativeGeocoderPlugin>('NativeGeocoder');
