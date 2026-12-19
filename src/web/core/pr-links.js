// Pull requests a worker has declared for its ticket, reduced to the fields that are safe to show.

export const prStateNames = { unknown:'Status unavailable', draft:'Draft', open:'Open', failed:'CI failed', merged:'Merged', closed:'Closed without merge' };

/** Only safe display fields survive this boundary; a pointer never supplies observation authority. */
export function prLinks(values) {
  const unique = new Map();
  for (const input of Array.isArray(values) ? values : []) {
    if (!input || typeof input.url !== 'string') continue;
    const match = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,99})\/pull\/([1-9][0-9]*)\/?$/.exec(input.url);
    if (!match || !Number.isSafeInteger(Number(match[3]))) continue;
    const url = `https://github.com/${match[1]}/${match[2]}/pull/${Number(match[3])}`;
    const state = input.stale === false && Object.hasOwn(prStateNames,input.state) ? input.state : 'unknown';
    const age = Number.isSafeInteger(input.age_seconds) && input.age_seconds >= 0 ? input.age_seconds : null;
    const shorthand = typeof input.label === 'string' && /^(?:[A-Za-z0-9][\w.-]*\/)?(?:[A-Za-z0-9][\w.-]*)?#[1-9][0-9]*$/.test(input.label) ? input.label : null;
    unique.set(url.toLowerCase(), { url, number:Number(match[3]), repository:match[1]+'/'+match[2], state, age, shorthand });
  }
  return [...unique.values()];
}

/** One sentence describing a link and how recently its state was observed. */
export function prLinkLabel(link) {
  const age = link.age === null ? 'not observed' : `observed ${link.age} seconds ago`;
  return `${link.repository} pull request #${link.number}: ${prStateNames[link.state]}; ${age}`;
}
