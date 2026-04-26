import axios, { AxiosError } from 'axios';
import { IHttpClient, ApiResponse, ApiSearchParams } from '../types';
import {
  API_BASE_URL,
  API_TIMEOUT_MS,
  API_SHORT_TIMEOUT_MS,
  PER_PAGE,
} from '../constants';

// Generic HTTP client backed by axios; satisfies IHttpClient.
export class HttpClient implements IHttpClient {
  public async get<T>(url: string, params: Record<string, unknown>, timeoutMs: number = API_TIMEOUT_MS): Promise<T> {
    const response = await axios.get<T>(url, { params, timeout: timeoutMs });
    return response.data;
  }

  public async postForm(url: string, body: string, timeoutMs: number = API_TIMEOUT_MS): Promise<string> {
    const response = await axios.post(url, body, {
      timeout: timeoutMs,
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept-Language': 'fr-FR,fr;q=0.9',
      },
    });
    return Buffer.from(response.data).toString('utf8');
  }

  public async getHtml(url: string, timeoutMs: number = API_TIMEOUT_MS, encoding: 'utf8' | 'latin1' = 'utf8'): Promise<string> {
    const response = await axios.get(url, {
      timeout: timeoutMs,
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Accept-Language': 'fr-FR,fr;q=0.9',
      },
    });
    return Buffer.from(response.data).toString(encoding);
  }

  public async checkUrl(url: string, timeoutMs: number): Promise<{ status: number; location: string | null }> {
    const response = await axios.get(url, {
      timeout: timeoutMs,
      maxRedirects: 0,
      validateStatus: () => true,
    });
    const location = (response.headers['location'] as string | undefined) ?? null;
    return { status: response.status, location };
  }
}

// High-level client targeting recherche-entreprises.api.gouv.fr.
export class ApiClient {
  private readonly httpClient: IHttpClient;

  constructor(httpClient: IHttpClient) {
    this.httpClient = httpClient;
  }

  public async fetchPage(
    nafCode: string,
    postalCode: string,
    keyword: string,
    legalForms: string[],
    employeeCounts: string[],
    status: string,
    page: number,
  ): Promise<ApiResponse> {
    const params = this.buildSearchParams(nafCode, postalCode, keyword, legalForms, employeeCounts, status, page);
    try {
      return await this.httpClient.get<ApiResponse>(API_BASE_URL, params as unknown as Record<string, unknown>, API_TIMEOUT_MS);
    } catch (error) {
      this.logHttpError(error);
      throw error;
    }
  }

  // Validates the legalForms list against the API by issuing a probe request.
  // Returns the original list if valid, or a filtered list when the API rejects unknown codes.
  public async validateAndFilterLegalForms(legalForms: string[]): Promise<string[]> {
    if (legalForms.length === 0) return legalForms;
    try {
      await this.httpClient.get<ApiResponse>(
        API_BASE_URL,
        { nature_juridique: legalForms.join(','), per_page: 1, page: 1 },
        API_SHORT_TIMEOUT_MS,
      );
      return legalForms;
    } catch (error) {
      const axiosError = error as AxiosError;
      if (axiosError.response?.status === 400) {
        const validForms = this.extractValidLegalForms(legalForms, axiosError.response.data);
        if (validForms !== null) {
          const removed = legalForms.filter(f => !validForms.includes(f));
          console.error(`  Avertissement : codes nature_juridique non reconnus dans le config, ignorés : ${removed.join(', ')}.`);
          return validForms;
        }
      }
      return legalForms;
    }
  }

  private buildSearchParams(
    nafCode: string,
    postalCode: string,
    keyword: string,
    legalForms: string[],
    employeeCounts: string[],
    status: string,
    page: number,
  ): ApiSearchParams {
    const params: ApiSearchParams = {
      activite_principale: nafCode,
      code_postal: postalCode,
      per_page: PER_PAGE,
      page,
    };
    if (keyword) params.q = keyword;
    if (status) params.etat_administratif = status;
    if (legalForms.length > 0) params.nature_juridique = legalForms.join(',');
    if (employeeCounts.length > 0) params.tranche_effectif_salarie = employeeCounts.join(',');
    return params;
  }

  private extractValidLegalForms(submittedForms: string[], errorResponseData: unknown): string[] | null {
    const errorMessage = this.extractErrorMessage(errorResponseData);
    if (!errorMessage.includes('nature_juridique')) return null;
    const match = errorMessage.match(/\[([^\]]+)\]/);
    if (!match) return null;
    const validCodes = match[1].split(',').map(s => s.trim().replace(/'/g, ''));
    return submittedForms.filter(f => validCodes.includes(f));
  }

  private extractErrorMessage(errorResponseData: unknown): string {
    if (errorResponseData && typeof errorResponseData === 'object') {
      const erreur = (errorResponseData as { erreur?: string }).erreur;
      return erreur ?? '';
    }
    return String(errorResponseData);
  }

  private logHttpError(error: unknown): void {
    const axiosError = error as AxiosError;
    if (axiosError.response) {
      const httpStatus = axiosError.response.status;
      if (httpStatus === 429) {
        console.error('Erreur 429 : trop de requêtes. Augmentez --delay.');
        return;
      }
      const responseBody = typeof axiosError.response.data === 'object'
        ? JSON.stringify(axiosError.response.data)
        : String(axiosError.response.data).slice(0, 300);
      console.error(`Erreur HTTP ${httpStatus} lors de la requête : ${API_BASE_URL}`);
      console.error(`  Réponse serveur : ${responseBody}`);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Erreur réseau : ${message}`);
  }
}
