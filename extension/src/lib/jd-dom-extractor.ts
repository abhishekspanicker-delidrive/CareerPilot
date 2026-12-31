import type { ExtractedJD, JobSourcePlatform } from '../types/evaluation';

const CLOSED_POSTING_PATTERNS: RegExp[] = [
  /no longer accepting applications/i,
  /this job (?:posting )?(?:is|has) (?:closed|expired|been filled)/i,
  /the job you (?:are looking for|requested) is no longer available/i,
  /position has been filled/i,
  /applications are closed/i,
];

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section',
  'table', 'td', 'th', 'tr', 'ul',
]);

const CHROME_NOISE_SELECTORS = [
  'header',
  'nav',
  'footer',
  'aside',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '.global-nav',
  '#global-nav',
  '.msg-overlay-list-bubble',
  '[data-test-id="messaging-overlay"]',
  '[class*="similar-jobs" i]',
  '[class*="related-jobs" i]',
  '[class*="job-recommendations" i]',
];

export interface RawDomExtraction {
  jd: ExtractedJD;
  hiddenBlockCount: number;
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function detectPlatform(url: string): JobSourcePlatform {
  const lower = url.toLowerCase();
  if (lower.includes('linkedin.com')) return 'linkedin';
  if (lower.includes('greenhouse.io')) return 'greenhouse';
  if (lower.includes('lever.co')) return 'lever';
  if (lower.includes('ashbyhq.com')) return 'ashby';
  if (lower.includes('myworkdayjobs.com')) return 'workday';
  if (lower.includes('naukri.com')) return 'naukri';
  return 'generic';
}

export function detectLikelyClosed(text: string): boolean {
  return CLOSED_POSTING_PATTERNS.some((re) => re.test(text));
}

interface JsonLdJobData {
  title?: string;
  company?: string;
  location?: string;
  description?: string;
}

function parseJsonLdJob(doc: Document): JsonLdJobData | null {
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    const raw = script.textContent?.trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const graph = Array.isArray(obj['@graph']) ? obj['@graph'] : [obj];
        for (const node of graph) {
          if (!node || typeof node !== 'object') continue;
          const record = node as Record<string, unknown>;
          const typeVal = record['@type'];
          const isJob =
            typeVal === 'JobPosting' ||
            (Array.isArray(typeVal) && typeVal.includes('JobPosting'));
          if (!isJob) continue;

          const org = record.hiringOrganization as Record<string, unknown> | undefined;
          const loc = record.jobLocation as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
          const firstLoc = Array.isArray(loc) ? loc[0] : loc;
          const addr = firstLoc?.address as Record<string, unknown> | undefined;
          const locParts = [addr?.addressLocality, addr?.addressRegion, addr?.addressCountry]
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

          return {
            title: typeof record.title === 'string' ? record.title.trim() : undefined,
            company: typeof org?.name === 'string' ? org.name.trim() : undefined,
            location: locParts.length > 0 ? locParts.join(', ') : undefined,
            description:
              typeof record.description === 'string'
                ? stripHtmlToText(record.description)
                : undefined,
          };
        }
      }
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }
  return null;
}

function firstText(root: ParentNode, selectors: string[]): string {
  for (const sel of selectors) {
    try {
      const el = root.querySelector(sel);
      const txt = el?.textContent?.replace(/\s+/g, ' ').trim();
      if (txt) return txt;
    } catch {
      // Ignore invalid selector
    }
  }
  return '';
}

function inspectHiddenElement(el: Element): { hidden: boolean; cssHiddenTextCandidate: boolean } {
  const tag = el.tagName.toLowerCase();
  if (['script', 'style', 'noscript', 'svg', 'template'].includes(tag)) {
    return { hidden: true, cssHiddenTextCandidate: false };
  }
  if (el.getAttribute('aria-hidden') === 'true') {
    return { hidden: true, cssHiddenTextCandidate: false };
  }
  if (el.hasAttribute('hidden')) {
    return { hidden: true, cssHiddenTextCandidate: true };
  }
  const view = el.ownerDocument?.defaultView;
  if (view?.getComputedStyle) {
    try {
      const cs = view.getComputedStyle(el);
      if (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        cs.opacity === '0' ||
        cs.fontSize === '0px'
      ) {
        return { hidden: true, cssHiddenTextCandidate: true };
      }
    } catch {
      // Ignore detached node style errors
    }
  }
  return { hidden: false, cssHiddenTextCandidate: false };
}

function serializeCloneToText(root: Node): string {
  const parts: string[] = [];

  function walk(node: Node) {
    if (node.nodeType === 3) {
      const value = node.textContent ?? '';
      if (value.trim()) {
        parts.push(value.replace(/\s+/g, ' '));
      }
      return;
    }
    if (node.nodeType !== 1) return;

    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'svg', 'template'].includes(tag)) return;

    if (tag === 'li') {
      parts.push('\n• ');
    } else if (BLOCK_TAGS.has(tag)) {
      parts.push('\n');
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }

    if (BLOCK_TAGS.has(tag)) {
      parts.push('\n');
    } else {
      parts.push(' ');
    }
  }

  walk(root);

  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractVisibleText(
  root: Element,
  stripChrome: boolean,
): { text: string; hiddenCount: number } {
  const clone = root.cloneNode(true) as Element;
  let hiddenCount = 0;

  const origWalk = [root, ...Array.from(root.querySelectorAll('*'))];
  const cloneWalk = [clone, ...Array.from(clone.querySelectorAll('*'))];

  for (let i = origWalk.length - 1; i >= 1; i--) {
    const origEl = origWalk[i];
    const cloneEl = cloneWalk[i];
    if (!origEl || !cloneEl) continue;
    const { hidden, cssHiddenTextCandidate } = inspectHiddenElement(origEl);
    if (hidden) {
      if (cssHiddenTextCandidate && (cloneEl.textContent?.trim().length ?? 0) >= 8) {
        hiddenCount++;
      }
      cloneEl.remove();
    }
  }

  if (stripChrome) {
    for (const sel of CHROME_NOISE_SELECTORS) {
      for (const el of clone.querySelectorAll(sel)) {
        el.remove();
      }
    }
  }

  return {
    text: serializeCloneToText(clone),
    hiddenCount,
  };
}

function findLinkedInDetailContainer(doc: Document): Element | null {
  const known = [
    '.jobs-search__job-details--wrapper',
    '.jobs-search__job-details--container',
    '.scaffold-layout__detail',
    '.jobs-details__main-content',
    '.jobs-description__content',
    '.jobs-box__html-content',
    '#job-details',
  ];
  for (const sel of known) {
    const el = doc.querySelector(sel);
    if (el && (el.textContent?.trim().length ?? 0) > 200) {
      return el;
    }
  }

  const headings = doc.querySelectorAll('h1, h2, h3, h4, span, div, p');
  for (const node of headings) {
    if (node.children.length > 2) continue;
    const txt = node.textContent?.trim() ?? '';
    if (/^about the job$/i.test(txt)) {
      let cur: Element | null = node.parentElement;
      for (let depth = 0; depth < 6 && cur; depth++) {
        const len = cur.textContent?.trim().length ?? 0;
        if (len >= 300 && len <= 25000) {
          const next = cur.parentElement;
          if (
            next &&
            (next.textContent?.trim().length ?? 0) <= 30000 &&
            next.querySelector('a[href*="/company/"]')
          ) {
            cur = next;
          }
          return cur;
        }
        cur = cur.parentElement;
      }
    }
  }

  return null;
}

function cleanExtractedLocation(raw: string): string {
  const firstSegment = raw.split(/[·•|\n]/)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  return firstSegment || raw.trim();
}

function extractLinkedInTitleAndCompany(
  doc: Document,
  detailRoot: Element | null,
): { title: string; company: string; location: string } {
  const scope: ParentNode = detailRoot ?? doc;
  const searchRoots: ParentNode[] = detailRoot ? [scope, doc] : [doc];

  let title = '';
  for (const root of searchRoots) {
    title = firstText(root, [
      '.job-details-jobs-unified-top-card__job-title h1',
      '.job-details-jobs-unified-top-card__job-title a',
      '.job-details-jobs-unified-top-card__job-title',
      '.top-card-layout__title',
      'a[href*="/jobs/view/"] h1',
      'a[href*="/jobs/view/"] span',
      'a[href*="/jobs/view/"]',
      'h1',
      'h2',
    ]);
    if (title && !/^about the job$/i.test(title) && !/^jobs that match/i.test(title)) {
      break;
    }
    title = '';
  }

  if (!title && detailRoot) {
    for (const candidate of detailRoot.querySelectorAll('h1, h2, h3, a, p')) {
      const t = candidate.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      if (
        t.length >= 4 &&
        t.length <= 100 &&
        !/^(about the job|save|apply|easy apply|show more|reactivate)/i.test(t)
      ) {
        title = t;
        break;
      }
    }
  }

  let company = '';
  for (const root of searchRoots) {
    company = firstText(root, [
      '.job-details-jobs-unified-top-card__company-name a',
      '.job-details-jobs-unified-top-card__company-name',
      '.topcard__org-name-link',
      'a[href*="/company/"][aria-label]',
      'a[href*="/company/"]',
    ]);
    if (company) break;
  }

  let rawLocation = '';
  for (const root of searchRoots) {
    rawLocation = firstText(root, [
      '.job-details-jobs-unified-top-card__primary-description-container',
      '.job-details-jobs-unified-top-card__tertiary-description-container',
      '.jobs-unified-top-card__primary-description',
      '.jobs-unified-top-card__bullet',
      '.topcard__flavor--bullet',
    ]);
    if (rawLocation) break;
  }

  return { title, company, location: cleanExtractedLocation(rawLocation) };
}

const PLATFORM_DESCRIPTION_SELECTORS: Record<JobSourcePlatform, string[]> = {
  linkedin: [
    '.jobs-description__content',
    '.jobs-box__html-content',
    '.jobs-search__job-details--container',
    '.scaffold-layout__detail',
    '#job-details',
  ],
  greenhouse: ['#content', '.job__description', '.application-form', 'main'],
  lever: ['[data-qa="job-description"]', '.section-wrapper.page-full-width', '.content'],
  ashby: ['[class*="jobPosting"]', 'main', 'article'],
  workday: [
    '[data-automation-id="jobPostingDescription"]',
    '[data-automation-id="jobPostingPage"]',
    'main',
  ],
  naukri: ['[class*="JDC__dang-inner-html"]', '[class*="job-desc"]', 'main'],
  generic: [
    '[itemprop="description"]',
    '[data-testid*="job-description" i]',
    '[data-automation-id*="jobDescription" i]',
    '[class*="job-description" i]',
    '[class*="jobDescription" i]',
    '[id*="job-description" i]',
    '[id*="jobDescription" i]',
    '.joqReqDescription',
    '[class*="job-details" i]',
    'article',
    'main',
    '[role="main"]',
  ],
};

function guessTitleAndCompanyFromDoc(
  doc: Document,
  platform: JobSourcePlatform,
  url: string,
  detailRoot: Element | null,
): { title: string; company: string; location: string } {
  let title = '';
  let company = '';
  let location = '';

  if (platform === 'linkedin') {
    ({ title, company, location } = extractLinkedInTitleAndCompany(doc, detailRoot));
  } else if (platform === 'greenhouse') {
    title = firstText(doc, ['.app-title', 'h1']);
    company = firstText(doc, ['.company-name']);
    location = firstText(doc, ['.location']);
  } else if (platform === 'lever') {
    title = firstText(doc, ['.posting-headline h2', 'h1', 'h2']);
    location = firstText(doc, ['.posting-categories .location']);
  } else if (platform === 'workday') {
    title = firstText(doc, ['[data-automation-id="jobPostingHeader"]', 'h1', 'h2']);
    location = firstText(doc, ['[data-automation-id="locations"]']);
  } else if (platform === 'naukri') {
    title = firstText(doc, ['[class*="jd-header-title"]', 'h1']);
    company = firstText(doc, ['[class*="jd-header-comp-name"] a', '[class*="jd-header-comp-name"]']);
    location = firstText(doc, ['[class*="jhc__loc"]']);
  }

  if (!title) {
    const rawDocTitle = doc.title.replace(/^\(\d+\)\s*/, '').split(/[|\-–]/)[0]?.trim() ?? '';
    title = firstText(doc, ['h1']) || rawDocTitle || 'Untitled Role';
  }
  if (!company) {
    const ogSite = doc
      .querySelector('meta[property="og:site_name"]')
      ?.getAttribute('content')
      ?.trim();
    if (ogSite && !/linkedin|greenhouse|lever|ashby|workday|naukri/i.test(ogSite)) {
      company = ogSite;
    } else {
      try {
        const host = new URL(url).hostname.replace(/^www\./, '');
        company = host.split('.')[0] ?? 'Unknown Company';
      } catch {
        company = 'Unknown Company';
      }
    }
  }

  return { title, company, location };
}

export function extractJdFromDocument(doc: Document, url: string): RawDomExtraction {
  const platform = detectPlatform(url);
  const jsonLd = parseJsonLdJob(doc);

  let container: Element | null = null;
  let matchedSpecificSelector = false;
  if (platform === 'linkedin') {
    container = findLinkedInDetailContainer(doc);
    matchedSpecificSelector = Boolean(container);
  }
  if (!container) {
    const selectors = PLATFORM_DESCRIPTION_SELECTORS[platform];
    for (const sel of selectors) {
      try {
        const el = doc.querySelector(sel);
        if (el && (el.textContent?.trim().length ?? 0) > 120) {
          container = el;
          matchedSpecificSelector = !['main', 'article', '[role="main"]'].includes(sel);
          break;
        }
      } catch {
        // Ignore browser selector quirks
      }
    }
  }

  const guessed = guessTitleAndCompanyFromDoc(doc, platform, url, container);
  const stripChrome = !matchedSpecificSelector;
  const visible = extractVisibleText(container ?? doc.body ?? doc.documentElement, stripChrome);
  const rawText =
    !matchedSpecificSelector && jsonLd?.description && jsonLd.description.length >= 200
      ? jsonLd.description
      : visible.text.length >= 120
        ? visible.text
        : jsonLd?.description || visible.text;

  const topCardSignal =
    doc
      .querySelector('.jobs-details-top-card, .jobs-unified-top-card, main')
      ?.textContent?.slice(0, 2000) ?? '';
  const fullPageSignal = `${topCardSignal}\n${container?.textContent?.slice(0, 4000) ?? ''}\n${rawText}`;

  return {
    hiddenBlockCount: visible.hiddenCount,
    jd: {
      url,
      platform,
      title: jsonLd?.title || guessed.title,
      company: jsonLd?.company || guessed.company,
      location: jsonLd?.location || guessed.location || undefined,
      rawText,
      sanitizedText: rawText,
      isLikelyClosed: detectLikelyClosed(fullPageSignal),
      injectionWarnings: [],
      extractedAt: new Date().toISOString(),
    },
  };
}

export function buildPastedJd(params: {
  rawText: string;
  title?: string;
  company?: string;
  url?: string;
}): ExtractedJD {
  const trimmed = params.rawText.trim();
  return {
    url: params.url?.trim() || 'manual://pasted-jd',
    platform: params.url ? detectPlatform(params.url) : 'generic',
    title: params.title?.trim() || 'Pasted Role',
    company: params.company?.trim() || 'Unknown Company',
    rawText: trimmed,
    sanitizedText: trimmed,
    isLikelyClosed: detectLikelyClosed(trimmed),
    injectionWarnings: [],
    extractedAt: new Date().toISOString(),
  };
}
