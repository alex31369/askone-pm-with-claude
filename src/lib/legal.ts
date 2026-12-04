/* The controller behind AskOne, as filed.
 *
 *  Verified `2026-09-03` against the Polish register (KRS) rather than typed
 *  from memory: a privacy policy that names the wrong entity names nobody.
 *  These are public register facts and belong in the repository — nothing here
 *  is a secret, and a legal page that read its own company details out of an
 *  environment variable would be a legal page nobody could review. */

export const COMPANY = {
  name: "HURYN Sp. z o.o.",
  street: "ul. Hoża 29",
  postcode: "00-521",
  city: "Warszawa",
  country: "Poland",
  krs: "0000893173",
  nip: "7011027727",
  regon: "388627882",
} as const;

export const ADDRESS_LINE = `${COMPANY.street}, ${COMPANY.postcode} ${COMPANY.city}, ${COMPANY.country}`;

/** The supervisory authority a Polish controller's data subjects complain to. */
export const DPA = {
  name: "President of the Personal Data Protection Office (Prezes Urzędu Ochrony Danych Osobowych)",
  address: "ul. Stawki 2, 00-193 Warszawa, Poland",
  url: "https://uodo.gov.pl",
} as const;

/** Last substantive change to the terms and the policy. Bump it when the text
 *  changes, not when the file does. */
export const LEGAL_UPDATED = "21 November 2026";
