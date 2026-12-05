import { Geolocation } from '@capacitor/geolocation';
import { Capacitor } from '@capacitor/core';
import { NativeGeocoder, type NativeGeocodeResult } from './nativeGeocoder';
import { OpenLocationCode } from 'open-location-code';
import type { LocationDetails } from '../types';

const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const openLocationCode = new OpenLocationCode();

export interface LocationSearchResult {
    lat: number;
    lng: number;
    displayName: string | null;
    details: LocationDetails | null;
    title?: string | null;
}

export interface ReverseGeocodeResult {
    displayName: string | null;
    details: LocationDetails | null;
}

interface Coordinate {
    lat: number;
    lng: number;
}

// Request location permission using Capacitor
export async function requestLocationPermission(): Promise<boolean> {
    try {
        const status = await Geolocation.checkPermissions();

        if (status.location === 'granted' || status.coarseLocation === 'granted') {
            return true;
        }

        if (status.location === 'prompt' || status.location === 'prompt-with-rationale') {
            const result = await Geolocation.requestPermissions({ permissions: ['location'] });
            return result.location === 'granted' || result.coarseLocation === 'granted';
        }

        return false;
    } catch (e) {
        console.error('Location permission check failed:', e);
        return false;
    }
}

// Reverse geocode: lat/lng -> address
export async function reverseGeocode(
    lat: number,
    lng: number
): Promise<string | null> {
    const result = await reverseGeocodeDetails(lat, lng);
    return result?.displayName ?? null;
}

export async function reverseGeocodeDetails(
    lat: number,
    lng: number
): Promise<ReverseGeocodeResult | null> {
    if (Capacitor.getPlatform() === 'android') {
        try {
            const native = await NativeGeocoder.reverseGeocode({ latitude: lat, longitude: lng, language: 'th-TH' });
            if (native.found && native.displayName) {
                return { displayName: native.displayName, details: native.details ?? null };
            }
        } catch (error) {
            console.warn('Android Geocoder unavailable; using web fallback:', error);
        }
    }
    try {
        const url = `${NOMINATIM_BASE}/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=th`;
        const res = await fetch(url, {
            headers: {
                'User-Agent': 'TimestampApp/1.0',
            },
            signal: AbortSignal.timeout(10000),
        });

        if (!res.ok) return null;

        const data = await res.json();
        return {
            displayName: data.display_name || null,
            details: extractLocationDetails(data.address),
        };
    } catch (e) {
        console.error('Reverse geocode failed:', e);
        return null;
    }
}

// Forward geocode: search query -> lat/lng
export async function forwardGeocode(
    query: string
): Promise<{ lat: number; lng: number; displayName: string; details: LocationDetails | null } | null> {
    if (Capacitor.getPlatform() === 'android') {
        try {
            const native = await NativeGeocoder.forwardGeocode({ query: query.trim(), limit: 1, language: 'th-TH' });
            const first = native.results?.[0];
            if (first && Number.isFinite(first.lat) && Number.isFinite(first.lng)) {
                return { lat: first.lat, lng: first.lng, displayName: first.displayName ?? first.title ?? query, details: first.details ?? null };
            }
        } catch (error) {
            console.warn('Android Geocoder search unavailable; using web fallback:', error);
        }
    }
    try {
        const url = `${NOMINATIM_BASE}/search?format=jsonv2&addressdetails=1&q=${encodeURIComponent(query)}&limit=1&accept-language=th`;
        const res = await fetch(url, {
            headers: {
                'User-Agent': 'TimestampApp/1.0',
            },
        });

        if (!res.ok) return null;

        const data = await res.json();
        if (data.length === 0) return null;

        return {
            lat: parseFloat(data[0].lat),
            lng: parseFloat(data[0].lon),
            displayName: data[0].display_name,
            details: extractLocationDetails(data[0].address),
        };
    } catch (e) {
        console.error('Forward geocode failed:', e);
        return null;
    }
}


export async function searchLocationCandidates(
    query: string,
    reference?: Coordinate | null
): Promise<LocationSearchResult[]> {
    const normalized = query.trim();
    if (!normalized) return [];
    const coordinates = parseDecimalCoordinates(normalized) ?? parseDMSCoordinates(normalized);
    if (coordinates) return [await withAddress(coordinates)];
    const plusCode = await resolvePlusCode(normalized, reference);
    if (plusCode) return [plusCode];

    if (Capacitor.getPlatform() === 'android') {
        try {
            const response = await NativeGeocoder.forwardGeocode({ query: normalized, limit: 6, language: 'th-TH' });
            const seen = new Set<string>();
            const results = (response.results ?? []).filter((item: NativeGeocodeResult) => {
                if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return false;
                const key = `${item.lat.toFixed(5)},${item.lng.toFixed(5)}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            }).map(item => ({
                lat: item.lat, lng: item.lng, displayName: item.displayName ?? null,
                details: item.details ?? null, title: item.title ?? null,
            }));
            if (results.length) return results;
        } catch (error) {
            console.warn('Android Geocoder suggestions unavailable; using web fallback:', error);
        }
    }
    const result = await forwardGeocode(normalized);
    return result ? [result] : [];
}

export async function resolveLocationQuery(
    query: string,
    reference?: Coordinate | null
): Promise<LocationSearchResult | null> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return null;

    const decimalCoordinates = parseDecimalCoordinates(normalizedQuery);
    if (decimalCoordinates) {
        return withAddress(decimalCoordinates);
    }

    const dmsCoordinates = parseDMSCoordinates(normalizedQuery);
    if (dmsCoordinates) {
        return withAddress(dmsCoordinates);
    }

    const plusCodeResult = await resolvePlusCode(normalizedQuery, reference);
    if (plusCodeResult) {
        return plusCodeResult;
    }

    const geocoded = await forwardGeocode(normalizedQuery);
    return geocoded
        ? { lat: geocoded.lat, lng: geocoded.lng, displayName: geocoded.displayName, details: geocoded.details }
        : null;
}

async function withAddress(coordinate: Coordinate): Promise<LocationSearchResult> {
    const result = await reverseGeocodeDetails(coordinate.lat, coordinate.lng);
    return { ...coordinate, displayName: result?.displayName ?? null, details: result?.details ?? null };
}

function extractLocationDetails(address: Record<string, string> | undefined): LocationDetails | null {
    if (!address) return null;
    const details: LocationDetails = {
        subdistrict: address.suburb ?? address.neighbourhood ?? address.quarter ?? address.village ?? null,
        district: address.city_district ?? address.district ?? address.county ?? address.municipality ?? address.city ?? address.town ?? null,
        province: address.state ?? address.province ?? address.region ?? null,
    };
    return details.subdistrict || details.district || details.province ? details : null;
}

function parseDecimalCoordinates(query: string): Coordinate | null {
    const match = query.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*[, ]\s*([+-]?\d+(?:\.\d+)?)\s*$/);
    if (!match) return null;

    const lat = Number(match[1]);
    const lng = Number(match[2]);
    return isValidCoordinate(lat, lng) ? { lat, lng } : null;
}

function parseDMSCoordinates(query: string): Coordinate | null {
    const pattern = /([+-]?\d+(?:\.\d+)?)\s*(?:°|d|deg)?\s*(?:(\d+(?:\.\d+)?)\s*(?:'|′|m|min)?)?\s*(?:(\d+(?:\.\d+)?)\s*(?:"|″|s|sec)?)?\s*([NSEW])/gi;
    const matches = [...query.matchAll(pattern)];
    if (matches.length < 2) return null;

    let lat: number | null = null;
    let lng: number | null = null;

    for (const match of matches) {
        const value = dmsToDecimal(
            Number(match[1]),
            match[2] ? Number(match[2]) : 0,
            match[3] ? Number(match[3]) : 0,
            match[4].toUpperCase()
        );

        if (/[NS]/i.test(match[4])) {
            lat = value;
        } else {
            lng = value;
        }
    }

    return lat !== null && lng !== null && isValidCoordinate(lat, lng) ? { lat, lng } : null;
}

function dmsToDecimal(degrees: number, minutes: number, seconds: number, direction: string): number {
    const absolute = Math.abs(degrees) + minutes / 60 + seconds / 3600;
    const sign = direction === 'S' || direction === 'W' || degrees < 0 ? -1 : 1;
    return absolute * sign;
}

async function resolvePlusCode(
    query: string,
    reference?: Coordinate | null
): Promise<LocationSearchResult | null> {
    const plusCode = extractPlusCode(query);
    if (!plusCode || !openLocationCode.isValid(plusCode)) return null;

    try {
        if (openLocationCode.isFull(plusCode)) {
            return withAddress(decodePlusCode(plusCode));
        }

        if (!openLocationCode.isShort(plusCode)) return null;

        const placeText = query.replace(plusCode, '').trim();
        let referencePoint = reference ?? null;

        if (!referencePoint && placeText) {
            const geocodedReference = await forwardGeocode(placeText);
            if (geocodedReference) {
                referencePoint = {
                    lat: geocodedReference.lat,
                    lng: geocodedReference.lng,
                };
            }
        }

        if (!referencePoint) {
            const fallback = await forwardGeocode(query);
            return fallback
                ? { lat: fallback.lat, lng: fallback.lng, displayName: fallback.displayName, details: fallback.details }
                : null;
        }

        const fullCode = openLocationCode.recoverNearest(
            plusCode,
            referencePoint.lat,
            referencePoint.lng
        );
        return withAddress(decodePlusCode(fullCode));
    } catch (e) {
        console.error('Plus code resolve failed:', e);
        return null;
    }
}

function decodePlusCode(code: string): Coordinate {
    const area = openLocationCode.decode(code);
    return {
        lat: area.latitudeCenter,
        lng: area.longitudeCenter,
    };
}

function extractPlusCode(query: string): string | null {
    const match = query.toUpperCase().match(/\b[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,8}\b/);
    return match?.[0] ?? null;
}

function isValidCoordinate(lat: number, lng: number): boolean {
    return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

// Get current GPS position using Capacitor Geolocation
export async function getCurrentPosition(): Promise<{ lat: number; lng: number }> {
    // Native platforms need an explicit permission request. Browsers prompt
    // from getCurrentPosition itself and may not support Capacitor requestPermissions.
    if (Capacitor.getPlatform() !== 'web') {
        const hasPermission = await requestLocationPermission();
        if (!hasPermission) throw new Error('Location permission denied');
    }

    try {
        const position = await Geolocation.getCurrentPosition({
            enableHighAccuracy: true,
            timeout: 15000,
        });

        return {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
        };
    } catch (e) {
        console.error('Get position failed:', e);
        throw e;
    }
}
