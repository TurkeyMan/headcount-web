// Which company a page works in, and how its requests and pages are addressed.
// One company per page: /c/<id>/ binds every request to that company. The plain / page, with no
// registered company, is the single-database app and uses the unprefixed API.

export const companyApiBase = company => company ? `/api/company/${encodeURIComponent(company)}/` : '/api/';

/** The address of a company's page, optionally at a route such as "#/tickets/T-1". */
export const companyPageHref = (company, route = '') => (company ? `/c/${encodeURIComponent(company)}/` : '/') + route;

/**
 * The companies this user may open. A failed or refused read gives an empty list and `failed`; `unauthorized`
 * reports a missing session separately.
 */
export async function loadCompanyRegistry({ fetch, headers }) {
  try {
    const response = await fetch('/api/company-registry', { headers });
    if (response.status === 401) return { unauthorized: true, companies: [] };
    if (response.ok) return { unauthorized: false, companies: (await response.json()).companies };
  } catch {}
  return { unauthorized: false, failed: true, companies: [] };
}
