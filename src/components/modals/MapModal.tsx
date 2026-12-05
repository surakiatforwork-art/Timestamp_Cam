import { useBackHandler } from '../../lib/backNavigation';
import { GoogleMap } from '@capacitor/google-maps';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Check, LoaderCircle, LocateFixed, Map, MapPin, Search, X, Crosshair } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../context/AppContext';
import { getCurrentPosition, requestLocationPermission, reverseGeocodeDetails, searchLocationCandidates, type LocationSearchResult } from '../../lib/geocoding';
import 'leaflet/dist/leaflet.css';

let mapInstanceSequence = 0;
const directMapTouch=registerPlugin<{setDirectTouch(options:{id:string;enabled:boolean}):Promise<{active:boolean}>}>('NativeMapInteraction');
type MarkerRequest={lat:number;lng:number;title?:string|null};

const iosPicker=registerPlugin<{pick(options:{lat?:number;lng?:number}):Promise<{lat?:number;lng?:number;cancelled:boolean}>}>('IOSMapPicker');
function IOSMapModal(){
    const {state,dispatch,updatePhoto,showToast}=useApp();
    const photo=state.photos.find(p=>p.id===state.previewPhotoId);
    const started=useRef(false);
    useEffect(()=>{
        if(started.current)return;
        started.current=true;
        void (async()=>{
            try{
                const lat=photo?.locationLatitude??state.settings.latitude;
                const lng=photo?.locationLongitude??state.settings.longitude;
                const result=await iosPicker.pick(lat!=null&&lng!=null?{lat,lng}:{});
                if(!result.cancelled&&result.lat!=null&&result.lng!=null){
                    const resolved=await reverseGeocodeDetails(result.lat,result.lng);
                    if(photo)await updatePhoto(photo.id,{locationLatitude:result.lat,locationLongitude:result.lng,locationAddress:resolved?.displayName??null,locationDetails:resolved?.details??null});
                    else dispatch({type:'SET_SETTINGS',payload:{locationMode:'manual',latitude:result.lat,longitude:result.lng,cachedAddress:resolved?.displayName??null,locationDetails:resolved?.details??null}});
                    showToast('Location saved','success');
                }
            }catch(error){console.warn('iOS map picker failed',error);showToast('Unable to open or save location','error');}
            finally{dispatch({type:'SET_ACTIVE_MODAL',payload:photo?'preview':'settings'});}
        })();
    },[]);
    return <div className="modal-backdrop"><div className="modal-content"><LoaderCircle className="ui-icon spinning"/> Apple Maps</div></div>;
}
export default function MapModal(){
    return Capacitor.getPlatform()==='ios'?<IOSMapModal/>:<SharedMapModal/>;
}
function SharedMapModal() {
    const { state, dispatch, updatePhoto, showToast } = useApp();
    const isNativeAndroid = Capacitor.getPlatform() === 'android';
    useLayoutEffect(() => {
        if (!isNativeAndroid) return;
        document.documentElement.classList.add('timestamp-native-map-open');
        return () => document.documentElement.classList.remove('timestamp-native-map-open');
    }, [isNativeAndroid]);
    const nativeMapElementRef = useRef<HTMLDivElement>(null);
    const leafletContainerRef = useRef<HTMLDivElement>(null);
    const nativeMapRef = useRef<GoogleMap | null>(null);
    const selectedMarkerIdRef = useRef<string | null>(null);
    const leafletMapRef = useRef<L.Map | null>(null);
    const leafletMarkerRef = useRef<L.Marker | null>(null);
    const leafletCurrentRef = useRef<L.CircleMarker | null>(null);
    const markerQueueRef = useRef<Promise<void>|null>(null);
    const markerWantedRef=useRef<MarkerRequest|null>(null);
    const locationRequestRef=useRef<Promise<{lat:number;lng:number}>|null>(null);
    const currentLayerRef=useRef(false);
    const userMovedRef=useRef(false);
    const [locating,setLocating]=useState(false);
    const mapId = 'timestamp-location-' + useId().replace(/:/g, '');
    const previewPhoto = state.photos.find((p) => p.id === state.previewPhotoId);
    const initialLatitude = previewPhoto?.locationLatitude ?? (state.settings.locationMode === 'manual' ? state.settings.latitude : null);
    const initialLongitude = previewPhoto?.locationLongitude ?? (state.settings.locationMode === 'manual' ? state.settings.longitude : null);

    const [selectedLat, setSelectedLat] = useState<number | null>(initialLatitude);
    const [selectedLng, setSelectedLng] = useState<number | null>(initialLongitude);
    const [selectedAddress, setSelectedAddress] = useState<string | null>(previewPhoto ? previewPhoto.locationAddress ?? null : state.settings.cachedAddress ?? null);
    const [isLoading, setIsLoading] = useState(false);
    const [isSearching, setIsSearching] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<LocationSearchResult[]>([]);
    const [mapReady, setMapReady] = useState(false);
    const [mapError, setMapError] = useState<string | null>(null);
    const [locationPermission, setLocationPermission] = useState(false);

    // Latest selection wins; skip intermediate taps while a marker is being
    // published across the bridge. At most one marker mutation is in flight.
    const queueNativeMarker = (lat:number,lng:number,title?:string|null) => {
        markerWantedRef.current={lat,lng,title};
        if(markerQueueRef.current)return markerQueueRef.current;
        const drain=async()=>{
            while(markerWantedRef.current){
                const next=markerWantedRef.current;markerWantedRef.current=null;
                const map=nativeMapRef.current;if(!map)return;
                const previous=selectedMarkerIdRef.current;
                // Add first, then remove old to avoid a visible empty frame.
                const markerId=await map.addMarker({coordinate:{lat:next.lat,lng:next.lng},title:next.title?.trim()||'\u0e15\u0e33\u0e41\u0e2b\u0e19\u0e48\u0e07\u0e17\u0e35\u0e48\u0e40\u0e25\u0e37\u0e2d\u0e01'});
                if(nativeMapRef.current!==map)return;
                selectedMarkerIdRef.current=markerId;
                if(previous)await map.removeMarker(previous).catch(()=>undefined);
            }
        };
        markerQueueRef.current=drain().catch(error=>console.warn('Unable to update selected map marker:',error)).finally(()=>{markerQueueRef.current=null;});
        return markerQueueRef.current;
    };

    const selectLocation = async (lat: number, lng: number, label?: string | null) => {
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
        userMovedRef.current=true;
        setSelectedLat(lat);
        setSelectedLng(lng);
        setSelectedAddress(label ?? null);
        setSearchResults([]);
        if (isNativeAndroid) {
            await queueNativeMarker(lat, lng, label);
        } else if (leafletMapRef.current) {
            const L = await import('leaflet');
            if (leafletMarkerRef.current) leafletMarkerRef.current.setLatLng([lat, lng]);
            else leafletMarkerRef.current = L.marker([lat, lng]).addTo(leafletMapRef.current);
        }
    };

    const moveCamera = async (lat: number, lng: number, zoom = 16) => {
        if (nativeMapRef.current) {
            await nativeMapRef.current.setCamera({ coordinate: { lat, lng }, zoom, animate: true });
        } else if (leafletMapRef.current) {
            leafletMapRef.current.flyTo([lat, lng], zoom, { duration: 0.45 });
        }
    };

    const updateCurrentDot = async (lat: number, lng: number) => {
        if (!leafletMapRef.current) return;
        const L = await import('leaflet');
        if (leafletCurrentRef.current) leafletCurrentRef.current.setLatLng([lat, lng]);
        else {
            leafletCurrentRef.current = L.circleMarker([lat, lng], {
                radius: 8, color: '#ffffff', weight: 3, fillColor: '#2587ff', fillOpacity: 1,
            }).addTo(leafletMapRef.current);
        }
    };

    const acquireCurrentLocation = () => {
        if(locationRequestRef.current)return locationRequestRef.current;
        locationRequestRef.current=(async()=>{
            // getCurrentPosition already checks native location permission.
            const position=await getCurrentPosition();
            setLocationPermission(true);
            if(nativeMapRef.current&&!currentLayerRef.current){
                await nativeMapRef.current.enableCurrentLocation(true);
                currentLayerRef.current=true;
            }
            return position;
        })().finally(()=>{locationRequestRef.current=null;});
        return locationRequestRef.current;
    };

    useEffect(() => {
        let disposed = false;
        let leaflet: L.Map | null = null;
        let nativeMap: GoogleMap | null = null;
        let directId:string|null=null;
        const initMap = async () => {
            const initial = {
                lat: initialLatitude ?? 13.7563,
                lng: initialLongitude ?? 100.5018,
            };
            if (isNativeAndroid) {
                const element=nativeMapElementRef.current;
                if (!element) return;
                const instanceId = mapId + '-' + (++mapInstanceSequence);
                try {
                    // React 18 does not reliably map className to class on custom
                    // elements. Use a normal sized div; the SDK routes touch
                    // through its data-internal-id, not its tag name.
                    let bounds=element.getBoundingClientRect();
                    for(let i=0;i<30&&(bounds.width<1||bounds.height<1);i++){
                        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
                        if(disposed)return;
                        bounds=element.getBoundingClientRect();
                    }
                    if(disposed)return;
                    if(bounds.width<1||bounds.height<1)throw Error('Map viewport has no size');
                    console.info('Timestamp map viewport '+Math.round(bounds.width)+'x'+Math.round(bounds.height));
                    nativeMap = await GoogleMap.create({
                        id: instanceId,
                        element,
                        // Android reads the key from com.google.android.geo.API_KEY in the manifest.
                        apiKey: '',
                        forceCreate: true,
                        language: 'th',
                        region: 'TH',
                        config: { center: initial, zoom: initialLatitude !== null && initialLongitude !== null ? 16 : 12 },
                    });
                    if (disposed) { await nativeMap.destroy(); return; }
                    nativeMapRef.current = nativeMap;
                    // Keep all search/actions outside the map bounds, allowing
                    // native touch routing without WebView hit-test round trips.
                    try{
                        const direct=await directMapTouch.setDirectTouch({id:instanceId,enabled:true});
                        if(direct.active){
                            directId=instanceId;
                            if(disposed){await directMapTouch.setDirectTouch({id:instanceId,enabled:false});return;}
                            await nativeMap.disableTouch();
                        }
                    }catch(error){
                        if(directId)await directMapTouch.setDirectTouch({id:directId,enabled:false}).catch(()=>{});
                        directId=null;
                        await nativeMap.enableTouch().catch(()=>{});
                        console.warn('Using standard map touch transport',error);
                    }
                    if(disposed)return;
                    await nativeMap.setOnCameraMoveStartedListener(({isGesture})=>{if(isGesture)userMovedRef.current=true;});
                    await nativeMap.setOnMapClickListener(({ latitude, longitude }) => {
                        void selectLocation(latitude, longitude);
                    });
                    if (initialLatitude !== null && initialLongitude !== null) {
                        await queueNativeMarker(initialLatitude, initialLongitude, selectedAddress);
                    }
                    setMapReady(true);
                    try {
                        const permitted = await requestLocationPermission();
                        if (disposed) return;
                        setLocationPermission(permitted);
                        if (permitted) {
                            await nativeMap.enableCurrentLocation(true);
                            currentLayerRef.current=true;
                            if (initialLatitude === null || initialLongitude === null) {
                                const position = await acquireCurrentLocation();
                                if (!disposed&&!userMovedRef.current) await nativeMap.setCamera({ coordinate: position, zoom: 16, animate: true });
                            }
                        }
                    } catch (error) {
                        console.warn('Current location layer unavailable:', error);
                    }
                } catch (error) {
                    console.error('Google Maps initialization failed:', error);
                    if (!disposed) setMapError('เปิด Google Maps ไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตและการตั้งค่า API Key');
                }
                return;
            }

            if (!leafletContainerRef.current) return;
            const L = await import('leaflet');
            delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
            L.Icon.Default.mergeOptions({
                iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
                iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
                shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
            });
            if (disposed || !leafletContainerRef.current) return;
            leaflet = L.map(leafletContainerRef.current).setView([initial.lat, initial.lng], 15);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '\u00a9 OpenStreetMap contributors',
            }).addTo(leaflet);
            leafletMapRef.current = leaflet;
            if (initialLatitude !== null && initialLongitude !== null) {
                leafletMarkerRef.current = L.marker([initialLatitude, initialLongitude]).addTo(leaflet);
            }
            leaflet.on('click', (event: L.LeafletMouseEvent) => {
                void selectLocation(event.latlng.lat, event.latlng.lng);
            });
            setMapReady(true);
            window.setTimeout(() => leaflet?.invalidateSize(), 300);
            try {
                // Browser geolocation prompts on getCurrentPosition; Android uses
                // the explicit runtime permission flow before enabling the map layer.
                const position = await getCurrentPosition();
                if (!disposed) {
                    setLocationPermission(true);
                    await updateCurrentDot(position.lat, position.lng);
                }
                if (!disposed && initialLatitude === null && initialLongitude === null) {
                    leaflet?.setView([position.lat, position.lng], 16);
                }
            } catch (error) {
                console.warn('Current location unavailable:', error);
            }
        };
        void initMap();
        return () => {
            disposed = true;
            leaflet?.remove();
            leafletMapRef.current = null;
            leafletMarkerRef.current = null;
            leafletCurrentRef.current = null;
            const activeMap = nativeMapRef.current ?? nativeMap;
            nativeMapRef.current = null;
            selectedMarkerIdRef.current = null;
            markerWantedRef.current=null;
            currentLayerRef.current=false;
            if(directId)void directMapTouch.setDirectTouch({id:directId,enabled:false}).catch(()=>{});
            if (activeMap) void activeMap.destroy().catch(() => undefined);
        };
    }, []);

    const handleSearch = async (event: FormEvent) => {
        event.preventDefault();
        const query = searchQuery.trim();
        if (!query || isSearching || isLoading) return;
        setIsSearching(true);
        setSearchResults([]);
        try {
            const results = await searchLocationCandidates(query, selectedLat !== null && selectedLng !== null ? { lat: selectedLat, lng: selectedLng } : null);
            setSearchResults(results);
            if (!results.length) showToast('ไม่พบสถานที่ที่ค้นหา', 'info');
        } catch (error) {
            console.error('Location search failed:', error);
            showToast('ค้นหาสถานที่ไม่สำเร็จ', 'error');
        } finally {
            setIsSearching(false);
        }
    };

    const handleRecenter = async () => {
        if (isLoading || isSearching || locating) return;
        userMovedRef.current=true;
        setLocating(true);
        try {
            const position = await acquireCurrentLocation();
            await moveCamera(position.lat, position.lng, 17);
            await updateCurrentDot(position.lat, position.lng);
        } catch (error) {
            showToast('หาตำแหน่งปัจจุบันไม่ได้: ' + (error as Error).message, 'error');
        } finally { setLocating(false); }
    };

    const handleUseCurrent = async () => {
        if (isLoading || isSearching) return;
        setIsLoading(true);
        try {
            const position = await acquireCurrentLocation();
            await selectLocation(position.lat, position.lng);
            await moveCamera(position.lat, position.lng, 17);
            await updateCurrentDot(position.lat, position.lng);
        } catch (error) {
            showToast('ใช้ตำแหน่งปัจจุบันไม่ได้: ' + (error as Error).message, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const handleConfirm = async () => {
        if (selectedLat === null || selectedLng === null) {
            showToast('กรุณาเลือกตำแหน่งบนแผนที่', 'error');
            return;
        }
        setIsLoading(true);
        try {
            const resolved = await reverseGeocodeDetails(selectedLat, selectedLng);
            const address = resolved?.displayName ?? selectedAddress;
            const details = resolved?.details ?? null;
            if (previewPhoto) {
                await updatePhoto(previewPhoto.id, {
                    locationLatitude: selectedLat,
                    locationLongitude: selectedLng,
                    locationAddress: address ?? null,
                    locationDetails: details,
                });
            } else {
                dispatch({
                    type: 'SET_SETTINGS',
                    payload: {
                        locationMode: 'manual',
                        latitude: selectedLat,
                        longitude: selectedLng,
                        cachedAddress: address ?? null,
                        locationDetails: details,
                    },
                });
            }
            setIsLoading(false);
            showToast('บันทึกตำแหน่งแล้ว', 'success');
            dispatch({ type: 'SET_ACTIVE_MODAL', payload: previewPhoto ? 'preview' : 'settings' });
        } catch (error) {
            console.error('Unable to save selected location:', error);
            setIsLoading(false);
            showToast('บันทึกตำแหน่งไม่สำเร็จ', 'error');
        }
    };

    const handleCancel = () => {
        if (isLoading || isSearching) return;
        dispatch({ type: 'SET_ACTIVE_MODAL', payload: previewPhoto ? 'preview' : 'settings' });
    };

    useBackHandler(60, () => { handleCancel(); return true; });
    const busy = isLoading || isSearching;

    return (
        <div className={"modal-backdrop map-modal " + (isNativeAndroid ? "native-map-mode" : "")} onClick={handleCancel}>
            <div className="modal-content" role="dialog" aria-modal="true" aria-label="เลือกตำแหน่งบนแผนที่" onClick={(event) => event.stopPropagation()}>
                <div className="modal-header">
                    <h2><Map className="ui-icon" aria-hidden="true" /> เลือกตำแหน่งบนแผนที่</h2>
                    <button className="icon-btn" aria-label="ปิดแผนที่" disabled={busy} onClick={handleCancel}><X className="ui-icon" aria-hidden="true" /></button>
                </div>

                <div className="map-toolbar">
                    <form className="map-search-overlay" onSubmit={handleSearch}>
                        <div className="map-search-field">
                            <Search className="ui-icon" aria-hidden="true" />
                            <input
                                aria-label="ค้นหาสถานที่"
                                value={searchQuery}
                                onChange={(event) => setSearchQuery(event.target.value)}
                                placeholder="ค้นหาสถานที่หรือที่อยู่"
                                disabled={busy}
                            />
                            <button type="submit" aria-label="ค้นหา" disabled={busy || !searchQuery.trim()}>
                                {isSearching ? <LoaderCircle className="ui-icon spinning" /> : <Search className="ui-icon" />}
                            </button>
                        </div>
                        {searchResults.length > 0 && (
                            <div className="map-search-results">
                                {searchResults.map((result, index) => (
                                    <button
                                        type="button"
                                        className="map-search-result"
                                        key={result.lat.toFixed(6) + '-' + result.lng.toFixed(6) + '-' + index}
                                        onClick={async () => {
                                            await Promise.all([selectLocation(result.lat,result.lng,result.displayName??result.title),moveCamera(result.lat,result.lng,17)]);
                                        }}
                                    >
                                        <MapPin className="ui-icon" aria-hidden="true" />
                                        <span><strong>{result.title || result.displayName || 'ตำแหน่งที่ค้นพบ'}</strong>{result.displayName && result.title && result.displayName !== result.title && <small>{result.displayName}</small>}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </form>

                    <button className="map-current-control" type="button" onClick={handleRecenter} disabled={busy || locating || !mapReady} aria-label="กลับไปยังตำแหน่งปัจจุบัน" title="ตำแหน่งของฉัน">
                        {locating ? <LoaderCircle className="ui-icon spinning" aria-hidden="true"/> : <LocateFixed className="ui-icon" aria-hidden="true" />}
                    </button>
                </div>

                <div className="map-container">
                    {isNativeAndroid ? (
                        <div ref={nativeMapElementRef} className="google-map-native" aria-label="Google Maps" style={{display:'block',position:'absolute',inset:0,width:'100%',height:'100%',background:'transparent'}} />
                    ) : (
                        <div className="web-map-fallback" ref={leafletContainerRef} />
                    )}

                    {mapError && <div className="map-error-state"><MapPin className="ui-icon" />{mapError}</div>}
                    {!mapReady && !mapError && <div className="map-loading-state"><LoaderCircle className="ui-icon spinning" />กำลังเปิดแผนที่...</div>}
                </div>

                <div className="map-location-legend"><span className="map-legend-current" /> {locationPermission ? "GPS ปัจจุบัน" : "GPS ยังไม่อนุญาต"} <span className="map-legend-selected" /> ตำแหน่งที่เลือก</div>
                <div className="modal-footer map-modal-footer">
                    <div className="map-selection-summary">
                        {selectedLat !== null && selectedLng !== null ? (
                            <>
                                <strong><MapPin className="ui-icon" aria-hidden="true" /> {selectedAddress || 'ตำแหน่งที่เลือก'}</strong>
                                <small>{selectedLat.toFixed(6)}, {selectedLng.toFixed(6)}</small>
                            </>
                        ) : <span>แตะแผนที่หรือค้นหาสถานที่เพื่อเลือกตำแหน่ง</span>}
                    </div>
                    <button className="btn btn-secondary map-use-current" onClick={handleUseCurrent} disabled={busy}>
                        <Crosshair className="ui-icon" aria-hidden="true" /> ใช้ตำแหน่งปัจจุบัน
                    </button>
                    <button className="btn btn-secondary" onClick={handleCancel} disabled={busy}>ยกเลิก</button>
                    <button className="btn btn-primary" onClick={handleConfirm} disabled={selectedLat === null || busy || !mapReady}>
                        {isLoading ? <LoaderCircle className="ui-icon spinning" aria-hidden="true" /> : <Check className="ui-icon" aria-hidden="true" />} ยืนยัน
                    </button>
                </div>
            </div>
        </div>
    );
}
