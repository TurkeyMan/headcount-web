// Which company a page works in, and how its requests and pages are addressed.
// One company per page: /c/<id>/ binds every request to that company. The plain / page, with no
// registered company, is the single-database app and uses the unprefixed API.

/** The company id in a page path, or null on the plain page. */
export function companyFromPath(pathname) {
  const match = /^\/c\/([^/]+)\//.exec(pathname ?? '');
  return match ? decodeURIComponent(match[1]) : null;
}

export const companyApiBase = company => company ? `/api/company/${encodeURIComponent(company)}/` : '/api/';

/** The address of a company's page, optionally at a route such as "#/tickets/T-1". */
export const companyPageHref = (company, route = '') => (company ? `/c/${encodeURIComponent(company)}/` : '/') + route;

/**
 * The companies this user may open. A failed or refused read gives an empty list, which callers treat as
 * "no registered company"; `unauthorized` reports a missing session separately.
 */
export async function loadCompanyRegistry({ fetch, headers }) {
  try {
    const response = await fetch('/api/company-registry', { headers });
    if (response.status === 401) return { unauthorized: true, companies: [] };
    if (response.ok) return { unauthorized: false, companies: (await response.json()).companies };
  } catch {}
  return { unauthorized: false, companies: [] };
}

/**
 * Where a page without a company goes: the company opened last, else the first one. A deep link written
 * before company paths existed opens in the first listed company, where such links were written.
 */
export const landingCompany = (companies, lastOpened, hasDeepLink) =>
  hasDeepLink ? companies[0] : companies.find(company => company.id === lastOpened) || companies[0];
