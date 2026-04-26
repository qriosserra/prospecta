import {
  ApiDirigeant,
  ApiMatchingEtablissement,
  ApiResponse,
  ApiResult,
  Company,
} from '../types';
import {
  ANNUAIRE_BASE_URL,
  EMPLOYEE_COUNT_LABELS,
  ESTABLISHMENT_ACTIVE_CODE,
  NAF_LABELS,
  PAPPERS_BASE_URL,
  SOCIETE_COM_BASE_URL,
} from '../constants';

// Parses raw API responses into the application-level Company structure.
export class ResponseParser {
  public parseCompanies(
    responseData: ApiResponse,
    employeeCountsEtab: string[] = [],
    allowedNafCodes: string[] = [],
  ): Company[] {
    const results = responseData.results ?? [];
    const companies: Company[] = [];
    for (const result of results) {
      const company = this.parseSingleResult(result, employeeCountsEtab, allowedNafCodes);
      if (company !== null) companies.push(company);
    }
    return companies;
  }

  private parseSingleResult(
    result: ApiResult,
    employeeCountsEtab: string[],
    allowedNafCodes: string[],
  ): Company | null {
    const matchingEtabs = result.matching_etablissements ?? [];
    const activeMatchingEtabs = matchingEtabs.filter(e => e.etat_administratif === ESTABLISHMENT_ACTIVE_CODE);

    if (matchingEtabs.length > 0 && activeMatchingEtabs.length === 0) {
      return null;
    }

    const nafFilteredEtabs = this.filterEtabsByAllowedNaf(activeMatchingEtabs, allowedNafCodes);
    if (matchingEtabs.length > 0 && nafFilteredEtabs.length === 0) {
      this.logEtabNafMismatch(result, activeMatchingEtabs, allowedNafCodes);
      return null;
    }

    const displayEtab: ApiMatchingEtablissement | undefined = nafFilteredEtabs[0] ?? result.siege;
    const estSiege = displayEtab?.est_siege ?? true;
    const entrepriseNafCode = result.activite_principale ?? '';
    const etabNafCode = displayEtab?.activite_principale ?? '';
    const trancheCode = result.tranche_effectif_salarie ?? '';
    const etabTrancheCode = displayEtab?.tranche_effectif_salarie ?? '';
    const trancheYear = result.annee_tranche_effectif_salarie ?? '';
    const etabTrancheYear = displayEtab?.annee_tranche_effectif_salarie ?? '';

    if (employeeCountsEtab.length > 0 && !employeeCountsEtab.includes(etabTrancheCode)) {
      return null;
    }

    const siren = result.siren ?? '';
    const nomComplet = result.nom_complet ?? '';
    const nomRaisonSociale = result.nom_raison_sociale ?? '';
    const displayNom = nomComplet || nomRaisonSociale;
    const slugSource = nomRaisonSociale || nomComplet;
    const slug = this.buildCompanySlug(slugSource);

    return {
      siren,
      nom: displayNom,
      nom_raison_sociale: nomRaisonSociale || nomComplet,
      code_naf_entreprise: entrepriseNafCode,
      description_naf_entreprise: NAF_LABELS[entrepriseNafCode] ?? '',
      code_naf_etablissement: etabNafCode,
      description_naf_etablissement: NAF_LABELS[etabNafCode] ?? '',
      activite_declaree: '',
      adresse_etablissement: displayEtab?.adresse ?? '',
      commune_entreprise: result.siege?.libelle_commune ?? '',
      coordonnees_gps: this.formatCoordinatesFromEtab(displayEtab),
      est_siege_social: estSiege ? 'Oui' : 'Non',
      nombre_etablissement: nafFilteredEtabs.length,
      tranche_effectif_entreprise: EMPLOYEE_COUNT_LABELS[trancheCode] ?? trancheCode,
      tranche_effectif_etablissement: EMPLOYEE_COUNT_LABELS[etabTrancheCode] ?? etabTrancheCode,
      annee_tranche_effectif_entreprise: trancheYear ?? '',
      annee_tranche_effectif_etablissement: etabTrancheYear ?? '',
      dirigeants: this.formatDirigeants(result.dirigeants ?? []),
      annuaire_entreprises_url: siren ? `${ANNUAIRE_BASE_URL}/${siren}` : '',
      societe_url: siren ? `${SOCIETE_COM_BASE_URL}/${slug}-${siren}.html` : '',
      pappers_url: siren ? `${PAPPERS_BASE_URL}/${slug}-${siren}` : '',
      sites_web: '',
      telephone: '',
      email: '',
      linkedin_url: '',
      facebook_url: '',
      x_url: '',
      glassdoor_url: '',
      glassdoor_rating: '',
      glassdoor_reviews_count: '',
      markdown_url: '',
      note: '',
      domaine: '',
      commentaire: '',
    };
  }

  // Builds a `"Prenom Nom • Prenom2 Nom2"` string from the API dirigeants list,
  // keeping only `personne physique` entries (those carrying both `nom` and
  // `prenoms`) and applying title-case so the rendered Markdown looks polished.
  private formatDirigeants(dirigeants: ApiDirigeant[]): string {
    const labels: string[] = [];
    for (const dirigeant of dirigeants) {
      const label = this.formatDirigeantLabel(dirigeant);
      if (label !== '') labels.push(label);
    }
    return labels.join(' • ');
  }

  private formatDirigeantLabel(dirigeant: ApiDirigeant): string {
    const nom = (dirigeant.nom ?? '').trim();
    const prenoms = (dirigeant.prenoms ?? '').trim();
    if (nom === '' || prenoms === '') return '';
    const firstPrenom = prenoms.split(/\s+/)[0];
    return `${this.toTitleCase(firstPrenom)} ${this.toTitleCase(nom)}`;
  }

  // Title-cases each whitespace- or hyphen-separated word independently so
  // compound names like "JEAN-MARC" become "Jean-Marc" rather than "Jean-marc".
  private toTitleCase(value: string): string {
    return value.toLowerCase().replace(/(^|[\s\-'])(\p{L})/gu, (_match, sep, letter) => sep + letter.toUpperCase());
  }

  // Keeps only establishments whose NAF is one of the configured codes.
  // When the allowed list is empty (defensive fallback), no filtering is applied.
  private filterEtabsByAllowedNaf(
    activeMatchingEtabs: ApiMatchingEtablissement[],
    allowedNafCodes: string[],
  ): ApiMatchingEtablissement[] {
    if (allowedNafCodes.length === 0) return activeMatchingEtabs;
    return activeMatchingEtabs.filter(e =>
      e.activite_principale !== undefined && allowedNafCodes.includes(e.activite_principale),
    );
  }

  private logEtabNafMismatch(
    result: ApiResult,
    activeMatchingEtabs: ApiMatchingEtablissement[],
    allowedNafCodes: string[],
  ): void {
    const siren = result.siren ?? '';
    const nom = result.nom_complet ?? result.nom_raison_sociale ?? '';
    const etabNafs = Array.from(new Set(
      activeMatchingEtabs.map(e => e.activite_principale ?? '').filter(naf => naf !== ''),
    ));
    const etabNafLabel = etabNafs.length > 0 ? etabNafs.join(', ') : 'inconnu';
    const allowedLabel = allowedNafCodes.length > 0 ? `[${allowedNafCodes.join(', ')}]` : '[]';
    console.error(
      `  [filtré] SIREN=${siren} NOM="${nom}" — NAF établissement(s) ${etabNafLabel} ∉ ${allowedLabel}`,
    );
  }

  // Returns "lat,lon" from the API-provided GPS coords on the establishment,
  // or '' when one of the components is missing. No rounding: the API string
  // values are passed through as-is to avoid silent precision loss.
  private formatCoordinatesFromEtab(etab: ApiMatchingEtablissement | undefined): string {
    const latitude = etab?.latitude ?? '';
    const longitude = etab?.longitude ?? '';
    if (latitude === '' || longitude === '') return '';
    return `${latitude},${longitude}`;
  }

  // Same slug shape works for both societe.com and pappers.fr URL paths
  // (lowercase, ASCII, words joined by single hyphens).
  private buildCompanySlug(nom: string): string {
    return nom
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');
  }
}

// Normalizes a NAF code (e.g. "6201Z" → "62.01Z") for the API.
export function formatNafCodeForApi(code: string): string {
  const normalized = code.replace('.', '').toUpperCase();
  if (normalized.length >= 3) {
    return normalized.slice(0, 2) + '.' + normalized.slice(2);
  }
  return normalized;
}
