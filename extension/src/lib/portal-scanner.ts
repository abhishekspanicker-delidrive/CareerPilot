import type { DiscoveredJobLink, PortalKind } from '../types/autopilot';
import type { ExtractedJD } from '../types/evaluation';
import { detectLikelyClosed, detectPlatform, stripHtmlToText } from './jd-dom-extractor';

const TRACKING_QUERY_PARAMS = new Set([
  'refid',
  'trackingid',
  'trk',
  'eBP',
  'ebp',
  'recommendedflavor',
  'currentjobid',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'src',
  'xp',
]);

export function buildLinkedInSearchUrl(
  keywords: string,
  location: string,
  options?: { remoteOnly?: boolean; easyApplyOnly?: boolean; past24h?: boolean },
): string {
  const params = new URLSearchParams();
  if (keywords.trim()) params.set('keywords', keywords.trim());
  if (location.trim()) params.set('location', location.trim());
  params.set('sortBy', 'DD');
  if (options?.past24h) params.set('f_TPR', 'r86400');
  if (options?.remoteOnly) params.set('f_WT', '2');
  if (options?.easyApplyOnly) params.set('f_AL', 'true');
  return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
}

export function buildNaukriSearchUrl(keywords: string, location: string): string {
  const slugify = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const roleSlug = slugify(keywords) || 'software-developer';
  const locSlug = slugify(location);
  return locSlug
    ? `https://www.naukri.com/${roleSlug}-jobs-in-${locSlug}`
    : `https://www.naukri.com/${roleSlug}-jobs`;
}

export function normalizeJobUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const linkedInMatch = parsed.pathname.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d+)/i);
    if (parsed.hostname.includes('linkedin.com') && linkedInMatch?.[1]) {
      return `https://www.linkedin.com/jobs/view/${linkedInMatch[1]}/`;
    }
    const currentJobId = parsed.searchParams.get('currentJobId')?.trim() || '';
    if (parsed.hostname.includes('linkedin.com') && /^\d{5,}$/.test(currentJobId)) {
      return `https://www.linkedin.com/jobs/view/${currentJobId}/`;
    }
    const cleanParams = new URLSearchParams();
    for (const [key, val] of parsed.searchParams.entries()) {
      if (!TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        cleanParams.set(key, val);
      }
    }
    parsed.search = cleanParams.toString();
    parsed.hash = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export function detectAuthOrCaptchaWall(doc: Document, pageUrl: string): string | null {
  const lowerUrl = pageUrl.toLowerCase();
  if (
    /\/(?:uas\/login|login|signin|authwall|checkpoint\/challenge|challenge)/i.test(lowerUrl)
  ) {
    return 'Portal redirected to a login or security challenge page. Sign in / complete the check and resume.';
  }

  const links = extractSearchLinksFromDocument(doc, pageUrl);
  if (links.length > 0) {
    return null;
  }

  const bodyText = (doc.body?.innerText || doc.body?.textContent || '').toLowerCase();
  if (
    /verify you are human|complete the security check|unusual activity|please solve the captcha|are you a robot/.test(
      bodyText,
    )
  ) {
    return 'Portal displayed a human verification / CAPTCHA check. Complete it manually in Chrome and resume.';
  }

  const hasPasswordInput = Boolean(doc.querySelector('input[type="password"]'));
  if (hasPasswordInput && /sign in|log in|join linkedin/.test(bodyText)) {
    return 'Portal requires you to sign in first. Sign in to that Chrome tab and resume.';
  }

  return null;
}

function collectRoots(doc: Document): Array<Document | ShadowRoot> {
  const roots: Array<Document | ShadowRoot> = [doc];
  const queue: Element[] = doc.documentElement ? [doc.documentElement] : [];
  while (queue.length > 0 && roots.length < 150) {
    const el = queue.shift()!;
    const sr = (el as HTMLElement).shadowRoot;
    if (sr) {
      roots.push(sr);
      queue.push(...Array.from(sr.children));
    }
    if (el.children?.length) {
      queue.push(...Array.from(el.children));
    }
  }
  return roots;
}

function querySelectorAllDeep(doc: Document, selector: string): Element[] {
  const out: Element[] = [];
  for (const root of collectRoots(doc)) {
    try {
      out.push(...Array.from(root.querySelectorAll(selector)));
    } catch {
      // Ignore partial mock roots in tests
    }
  }
  return out;
}

export function extractSearchLinksFromDocument(
  doc: Document,
  pageUrl: string,
): DiscoveredJobLink[] {
  const platform = detectPlatform(pageUrl);
  const seen = new Set<string>();
  const results: DiscoveredJobLink[] = [];

  const anchors = querySelectorAllDeep(doc, 'a[href]') as HTMLAnchorElement[];
  for (const a of anchors) {
    const rawHref = a.getAttribute('href') || a.href;
    if (!rawHref) continue;

    let absUrl: string;
    try {
      absUrl = new URL(rawHref, pageUrl).toString();
    } catch {
      continue;
    }

    const lower = absUrl.toLowerCase();
    let matched = false;
    let normalizedOverride = '';
    if (platform === 'linkedin') {
      matched = /linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?\d+/i.test(lower);
      if (!matched && /linkedin\.com\/jobs\//i.test(lower)) {
        try {
          const parsedLink = new URL(absUrl);
          const curId = parsedLink.searchParams.get('currentJobId')?.trim() || '';
          if (/^\d{5,}$/.test(curId)) {
            matched = true;
            normalizedOverride = `https://www.linkedin.com/jobs/view/${curId}/`;
          }
        } catch {
          // Ignore malformed URL
        }
      }
    } else if (platform === 'naukri') {
      matched = /naukri\.com\/job-listings/i.test(lower);
    } else {
      matched =
        /boards\.greenhouse\.io\/[^/]+\/jobs\/\d+/i.test(lower) ||
        /jobs\.lever\.co\/[^/]+\/[0-9a-f-]+/i.test(lower) ||
        /jobs\.ashbyhq\.com\/[^/]+\/[0-9a-f-]+/i.test(lower) ||
        /\/jobs\/(?:view\/)?\d+/i.test(lower);
    }

    if (!matched) continue;

    const canonical = normalizedOverride || normalizeJobUrl(absUrl);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);

    const card = a.closest('li, .job-card-container, .srp-jobtuple-wrapper, article, .opening');
    const titleText =
      (a.textContent || '').replace(/\s+/g, ' ').trim() ||
      (card?.querySelector('h3, h4, .title')?.textContent || '').replace(/\s+/g, ' ').trim();
    const companyText = (
      card?.querySelector(
        '.job-card-container__primary-description, .artdeco-entity-lockup__subtitle, .comp-name, .company',
      )?.textContent || ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    results.push({
      url: canonical,
      title: titleText || undefined,
      company: companyText || undefined,
      platform: detectPlatform(canonical),
    });
  }

  // LinkedIn often renders job cards with data-job-id / data-occludable-job-id / componentkey / data-view-name
  if (platform === 'linkedin') {
    const idNodes = querySelectorAllDeep(
      doc,
      '[data-job-id], [data-occludable-job-id], [data-entity-urn*="jobPosting"], [data-urn*="jobPosting"], [data-chameleon-result-urn*="jobPosting"], [componentkey*="job" i], [data-view-name*="job" i], [data-testid*="job" i]',
    ) as HTMLElement[];
    for (const node of idNodes) {
      let jobId =
        node.getAttribute('data-job-id') ||
        node.getAttribute('data-occludable-job-id') ||
        '';
      if (!jobId) {
        const attrNames = node.getAttributeNames
          ? node.getAttributeNames()
          : [
              'data-entity-urn',
              'data-urn',
              'data-chameleon-result-urn',
              'componentkey',
              'data-view-name',
              'data-testid',
            ];
        for (const attrName of attrNames) {
          const attrVal = node.getAttribute(attrName) || '';
          const urnMatch = attrVal.match(/jobPosting:(\d{6,})/i);
          if (urnMatch?.[1]) {
            jobId = urnMatch[1];
            break;
          }
          const digitMatch = attrVal.match(/(?:^|[-_:/])(\d{9,12})(?:$|[-_:/])/);
          if (digitMatch?.[1]) {
            jobId = digitMatch[1];
            break;
          }
        }
      }
      jobId = jobId.trim();
      if (!/^\d{5,}$/.test(jobId)) continue;
      const canonical = `https://www.linkedin.com/jobs/view/${jobId}/`;
      if (seen.has(canonical)) continue;
      seen.add(canonical);

      const titleText = (
        node.querySelector?.('a, strong, h3, h4, .job-card-list__title, .artdeco-entity-lockup__title')
          ?.textContent || ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      const companyText = (
        node.querySelector?.(
          '.job-card-container__primary-description, .artdeco-entity-lockup__subtitle',
        )?.textContent || ''
      )
        .replace(/\s+/g, ' ')
        .trim();

      results.push({
        url: canonical,
        title: titleText || undefined,
        company: companyText || undefined,
        platform: 'linkedin',
      });
    }

    // Fallback: if SSR/SPA hid card links inside unhydrated Voyager <code> payloads on a /jobs/search page
    if (results.length <= 1 && /\/jobs\/search/i.test(pageUrl)) {
      const codeNodes = querySelectorAllDeep(doc, 'code');
      const urnRegex = /urn:li:(?:fsd_)?jobPosting:(\d{6,})/g;
      for (const codeEl of codeNodes) {
        const text = codeEl.textContent || '';
        if (!text.includes('jobPosting')) continue;
        let match: RegExpExecArray | null;
        while ((match = urnRegex.exec(text)) !== null) {
          const jobId = match[1];
          if (!jobId) continue;
          const canonical = `https://www.linkedin.com/jobs/view/${jobId}/`;
          if (seen.has(canonical)) continue;
          seen.add(canonical);
          results.push({
            url: canonical,
            platform: 'linkedin',
          });
          if (results.length >= 25) break;
        }
        if (results.length >= 25) break;
      }
    }
  }

  return results;
}

export function findLinkedInClickableCards(doc: Document): HTMLElement[] {
  const explicit = querySelectorAllDeep(
    doc,
    '[data-view-name="job-card"], [data-view-name="job-search-card"], [data-job-id], [data-occludable-job-id], .job-card-container, .jobs-search-results__list-item, [data-testid*="job-card" i]',
  ) as HTMLElement[];

  const uniqueExplicit: HTMLElement[] = [];
  for (const el of explicit) {
    if (!uniqueExplicit.some((other) => other.contains(el) || el.contains(other))) {
      uniqueExplicit.push(el);
    }
  }
  if (uniqueExplicit.length >= 2) {
    return uniqueExplicit;
  }

  // Fallback for SDUI /jobs/search-results: locate the scrollable left-pane list and its repeating card blocks
  const view = doc.defaultView;
  const innerWidth = view?.innerWidth || 1280;
  const allElements = querySelectorAllDeep(doc, 'div, ul, section') as HTMLElement[];
  const leftContainers = allElements.filter((el) => {
    if (!el.getBoundingClientRect) return false;
    if (el.scrollHeight <= el.clientHeight + 80) return false;
    const rect = el.getBoundingClientRect();
    return (
      rect.width >= 220 &&
      rect.width <= innerWidth * 0.6 &&
      rect.height >= 240 &&
      rect.left < innerWidth * 0.5
    );
  });

  for (const container of leftContainers) {
    const candidates = Array.from(
      container.querySelectorAll('li, [role="button"], [tabindex="0"], a'),
    ) as HTMLElement[];
    const cards = candidates.filter((el) => {
      if (!el.getBoundingClientRect) return false;
      const rect = el.getBoundingClientRect();
      const textLen = (el.textContent || '').replace(/\s+/g, ' ').trim().length;
      return rect.height >= 55 && rect.width >= 200 && textLen >= 25;
    });

    const deduped: HTMLElement[] = [];
    for (const c of cards) {
      if (!deduped.some((other) => other.contains(c) || c.contains(other))) {
        deduped.push(c);
      }
    }
    if (deduped.length >= 2) {
      return deduped;
    }
  }

  return uniqueExplicit;
}

export function prioritizeJdsByTargetRoles(
  jds: ExtractedJD[],
  targetRoles: string[],
): ExtractedJD[] {
  const cleanRoles = targetRoles
    .map((r) => r.trim().toLowerCase())
    .filter((r) => r.length >= 2);
  if (cleanRoles.length === 0) return jds;

  const scoreTitle = (jd: ExtractedJD) => {
    const title = (jd.title || '').toLowerCase();
    let hits = 0;
    for (const role of cleanRoles) {
      if (title.includes(role)) hits += 3;
      else {
        const tokens = role.split(/\s+/).filter((t) => t.length >= 3);
        hits += tokens.filter((t) => title.includes(t)).length;
      }
    }
    return hits;
  };

  return [...jds].sort((a, b) => scoreTitle(b) - scoreTitle(a));
}

export async function fetchAtsBoardJds(
  kind: Extract<PortalKind, 'greenhouse_api' | 'lever_api' | 'ashby_api'>,
  boardSlug: string,
  companyLabel?: string,
): Promise<ExtractedJD[]> {
  const slug = boardSlug.trim().replace(/^\/+|\/+$/g, '');
  if (!slug) return [];
  const now = new Date().toISOString();
  const displayCompany = (companyLabel || slug).trim();

  if (kind === 'greenhouse_api') {
    const res = await fetch(
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`,
    );
    if (!res.ok) {
      throw new Error(`Greenhouse board "${slug}" returned ${res.status}.`);
    }
    const data = (await res.json()) as {
      jobs?: Array<{
        title?: string;
        absolute_url?: string;
        location?: { name?: string };
        content?: string;
      }>;
    };
    return (data.jobs ?? [])
      .filter((j) => j.absolute_url && j.title)
      .map((j) => {
        const rawText = stripHtmlToText(j.content || '');
        return {
          url: j.absolute_url!,
          platform: 'greenhouse',
          title: j.title!.trim(),
          company: displayCompany,
          location: j.location?.name?.trim() || undefined,
          rawText,
          sanitizedText: '',
          isLikelyClosed: detectLikelyClosed(rawText),
          injectionWarnings: [],
          extractedAt: now,
        };
      });
  }

  if (kind === 'lever_api') {
    const res = await fetch(
      `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,
    );
    if (!res.ok) {
      throw new Error(`Lever board "${slug}" returned ${res.status}.`);
    }
    const items = (await res.json()) as Array<{
      text?: string;
      hostedUrl?: string;
      categories?: { location?: string };
      descriptionPlain?: string;
      description?: string;
      lists?: Array<{ text?: string; content?: string }>;
      additionalPlain?: string;
    }>;
    return items
      .filter((j) => j.hostedUrl && j.text)
      .map((j) => {
        const listText = (j.lists ?? [])
          .map((l) => `${l.text ?? ''}\n${stripHtmlToText(l.content ?? '')}`)
          .join('\n\n');
        const rawText = [
          j.descriptionPlain || stripHtmlToText(j.description || ''),
          listText,
          j.additionalPlain || '',
        ]
          .filter(Boolean)
          .join('\n\n');
        return {
          url: j.hostedUrl!,
          platform: 'lever',
          title: j.text!.trim(),
          company: displayCompany,
          location: j.categories?.location?.trim() || undefined,
          rawText,
          sanitizedText: '',
          isLikelyClosed: detectLikelyClosed(rawText),
          injectionWarnings: [],
          extractedAt: now,
        };
      });
  }

  const res = await fetch(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`,
  );
  if (!res.ok) {
    throw new Error(`Ashby board "${slug}" returned ${res.status}.`);
  }
  const data = (await res.json()) as {
    jobs?: Array<{
      title?: string;
      location?: string;
      jobUrl?: string;
      descriptionPlain?: string;
      descriptionHtml?: string;
    }>;
  };
  return (data.jobs ?? [])
    .filter((j) => j.jobUrl && j.title)
    .map((j) => {
      const rawText = j.descriptionPlain || stripHtmlToText(j.descriptionHtml || '');
      return {
        url: j.jobUrl!,
        platform: 'ashby',
        title: j.title!.trim(),
        company: displayCompany,
        location: j.location?.trim() || undefined,
        rawText,
        sanitizedText: '',
        isLikelyClosed: detectLikelyClosed(rawText),
        injectionWarnings: [],
        extractedAt: now,
      };
    });
}

function matchesKeywordTokens(haystack: string, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const lower = haystack.toLowerCase();
  return tokens.some((tok) => lower.includes(tok));
}

export async function fetchPublicGlobalFeedJds(keywords: string): Promise<ExtractedJD[]> {
  const cleanKeywords = keywords.trim();
  const tokens = cleanKeywords
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const now = new Date().toISOString();

  const remotiveUrl = cleanKeywords
    ? `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(cleanKeywords)}&limit=30`
    : 'https://remotive.com/api/remote-jobs?limit=30';
  const arbeitnowUrl = 'https://www.arbeitnow.com/api/job-board-api';

  const [remotiveRes, arbeitnowRes] = await Promise.allSettled([
    fetch(remotiveUrl).then(async (r) => {
      if (!r.ok) throw new Error(`Remotive returned ${r.status}`);
      return (await r.json()) as {
        jobs?: Array<{
          url?: string;
          title?: string;
          company_name?: string;
          candidate_required_location?: string;
          description?: string;
        }>;
      };
    }),
    fetch(arbeitnowUrl).then(async (r) => {
      if (!r.ok) throw new Error(`Arbeitnow returned ${r.status}`);
      return (await r.json()) as {
        data?: Array<{
          url?: string;
          title?: string;
          company_name?: string;
          location?: string;
          tags?: string[];
          description?: string;
        }>;
      };
    }),
  ]);

  const combined: ExtractedJD[] = [];
  const seen = new Set<string>();

  if (remotiveRes.status === 'fulfilled') {
    for (const j of remotiveRes.value.jobs ?? []) {
      if (!j.url || !j.title) continue;
      const norm = normalizeJobUrl(j.url);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      const rawText = stripHtmlToText(j.description || '');
      combined.push({
        url: j.url,
        platform: 'generic',
        title: j.title.trim(),
        company: j.company_name?.trim() || 'Unknown Company',
        location: j.candidate_required_location?.trim() || 'Remote',
        rawText,
        sanitizedText: '',
        isLikelyClosed: detectLikelyClosed(rawText),
        injectionWarnings: [],
        extractedAt: now,
      });
    }
  }

  if (arbeitnowRes.status === 'fulfilled') {
    for (const j of arbeitnowRes.value.data ?? []) {
      if (!j.url || !j.title) continue;
      const norm = normalizeJobUrl(j.url);
      if (!norm || seen.has(norm)) continue;
      const rawText = stripHtmlToText(j.description || '');
      const searchable = `${j.title} ${(j.tags ?? []).join(' ')} ${rawText.slice(0, 600)}`;
      if (!matchesKeywordTokens(searchable, tokens)) continue;
      seen.add(norm);
      combined.push({
        url: j.url,
        platform: 'generic',
        title: j.title.trim(),
        company: j.company_name?.trim() || 'Unknown Company',
        location: j.location?.trim() || undefined,
        rawText,
        sanitizedText: '',
        isLikelyClosed: detectLikelyClosed(rawText),
        injectionWarnings: [],
        extractedAt: now,
      });
    }
  }

  if (remotiveRes.status === 'rejected' && arbeitnowRes.status === 'rejected') {
    throw new Error('Both Remotive and Arbeitnow public job feeds could not be reached.');
  }

  return prioritizeJdsByTargetRoles(combined, tokens);
}
