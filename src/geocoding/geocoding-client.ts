import {
  GEOCODING_API_URL,
  GEOCODING_COORDINATE_DECIMALS,
  GEOCODING_TIMEOUT_MS,
} from '../constants';
import { IGeocodingClient, IHttpClient } from '../types';

// Shape of the GeoJSON response returned by api-adresse.data.gouv.fr.
interface BanFeatureGeometry {
  coordinates?: [number, number];
}

interface BanFeature {
  geometry?: BanFeatureGeometry;
}

interface BanSearchResponse {
  features?: BanFeature[];
}

const MAX_RESULTS = 1;

// Calls the French Base Adresse Nationale (BAN) API to geocode a postal address.
// Returns `"lat,lon"` formatted with GEOCODING_COORDINATE_DECIMALS decimals,
// or an empty string on failure / no match. Never throws.
export class GeocodingClient implements IGeocodingClient {
  private readonly httpClient: IHttpClient;

  constructor(httpClient: IHttpClient) {
    this.httpClient = httpClient;
  }

  public async geocode(address: string): Promise<string> {
    const trimmedAddress = address.trim();
    if (trimmedAddress === '') return '';
    try {
      const response = await this.httpClient.get<BanSearchResponse>(
        GEOCODING_API_URL,
        { q: trimmedAddress, limit: MAX_RESULTS },
        GEOCODING_TIMEOUT_MS,
      );
      return this.extractCoordinatesFromResponse(response);
    } catch (error) {
      this.logGeocodingError(trimmedAddress, error);
      return '';
    }
  }

  private extractCoordinatesFromResponse(response: BanSearchResponse): string {
    const firstFeature = response.features?.[0];
    const coordinates = firstFeature?.geometry?.coordinates;
    if (!coordinates || coordinates.length < 2) return '';
    const [longitude, latitude] = coordinates;
    return this.formatCoordinates(latitude, longitude);
  }

  private formatCoordinates(latitude: number, longitude: number): string {
    const roundedLatitude = latitude.toFixed(GEOCODING_COORDINATE_DECIMALS);
    const roundedLongitude = longitude.toFixed(GEOCODING_COORDINATE_DECIMALS);
    return `${roundedLatitude},${roundedLongitude}`;
  }

  private logGeocodingError(address: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`  [geocoding] échec pour "${address}" : ${message}`);
  }
}
