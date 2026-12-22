export const LEGAL_DOCUMENTS_VERSION = 'draft-v1';

export const hasCurrentLegalConsent = (consent: unknown): boolean => {
  if (!consent || typeof consent !== 'object' || Array.isArray(consent)) return false;
  const values = consent as Record<string, unknown>;
  return values.version_legal === LEGAL_DOCUMENTS_VERSION
    && values.acepta_terminos === true
    && values.acepta_privacidad === true;
};
