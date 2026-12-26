export interface GpsPoint { lat: number; lng: number }
export interface GeoAddress { full: string; road: string; parts: string[] }
export interface ExifData { gps?: GpsPoint; dto?: string; dtd?: string; dateTime?: string; tzOff?: number }
