import type {
  ApplicationStepInfo,
  AutofillFieldPayload,
  AutofillFieldReport,
  AutofillResult,
} from '../types/autopilot';
import type { ScreeningDefaults, UserProfile, YesNoPreference } from '../types/profile';
import { detectLikelyClosed } from './jd-dom-extractor';
import { evaluateCommuteRadius } from './location-commute';

export function enrichPayloadWithProfile(
  payload: AutofillFieldPayload,
  profile: UserProfile,
  targetJobLocation?: string,
): AutofillFieldPayload {
  return {
    ...payload,
    workAuthorization: payload.workAuthorization || profile.workAuthorization || '',
    noticePeriodDays: payload.noticePeriodDays ?? profile.noticePeriodDays ?? null,
    screeningDefaults: profile.screeningDefaults ?? payload.screeningDefaults,
    targetJobLocation: targetJobLocation?.trim() || payload.targetJobLocation || '',
  };
}

const TEXT_INPUT_TYPES = new Set(['', 'text', 'email', 'tel', 'url', 'number', 'search']);

function collectDeepRoots(root: ParentNode): ParentNode[] {
  const roots: ParentNode[] = [root];
  const seen = new Set<ParentNode>([root]);
  const docEl = (root as Document).documentElement;
  const queue: Element[] = docEl
    ? [docEl]
    : typeof (root as Element).children !== 'undefined'
      ? Array.from((root as Element).children)
      : [];

  while (queue.length > 0 && roots.length < 150) {
    const el = queue.shift();
    if (!el) continue;
    const sr = (el as HTMLElement).shadowRoot;
    if (sr && !seen.has(sr)) {
      seen.add(sr);
      roots.push(sr);
      if (sr.children?.length) {
        queue.push(...Array.from(sr.children));
      }
    }
    if (el.children?.length) {
      queue.push(...Array.from(el.children));
    }
  }
  return roots;
}

function querySelectorAllDeep(root: ParentNode, selector: string): Element[] {
  const roots = collectDeepRoots(root);
  if (roots.length === 1 && typeof root.querySelectorAll === 'function') {
    return Array.from(root.querySelectorAll(selector));
  }
  const out: Element[] = [];
  const seen = new Set<Element>();
  for (const r of roots) {
    if (typeof r.querySelectorAll !== 'function') continue;
    try {
      for (const el of Array.from(r.querySelectorAll(selector))) {
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      }
    } catch {
      // Ignore partial mock root errors in unit tests.
    }
  }
  return out;
}

function querySelectorDeep(root: ParentNode, selector: string): Element | null {
  for (const r of collectDeepRoots(root)) {
    if (typeof r.querySelector !== 'function') continue;
    try {
      const hit = r.querySelector(selector);
      if (hit) return hit;
    } catch {
      // Ignore invalid selector in partial mock DOMs.
    }
  }
  return null;
}

function findAssociatedLabelElement(el: HTMLElement, doc: Document): HTMLElement | null {
  if (el.id) {
    try {
      const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(el.id) : el.id;
      const localRoot =
        typeof el.getRootNode === 'function' ? (el.getRootNode() as ParentNode) : null;
      if (localRoot && localRoot !== doc && typeof localRoot.querySelector === 'function') {
        const localLabel = localRoot.querySelector(`label[for="${escaped}"]`) as HTMLElement | null;
        if (localLabel) return localLabel;
      }
      const explicit = querySelectorDeep(doc, `label[for="${escaped}"]`) as HTMLElement | null;
      if (explicit) return explicit;
    } catch {
      // Ignore selector edge cases
    }
  }
  const wrapped = el.closest('label') as HTMLElement | null;
  if (wrapped) return wrapped;
  if (
    el.parentElement &&
    typeof el.parentElement.querySelectorAll === 'function' &&
    el.parentElement.querySelectorAll('input').length <= 1
  ) {
    const siblingLabel = el.parentElement.querySelector('label') as HTMLElement | null;
    if (siblingLabel) return siblingLabel;
  }
  return null;
}

function isRadioOrLabelVisible(radio: HTMLInputElement, doc: Document): boolean {
  if (!isElementVisiblyHidden(radio, doc)) return true;
  const labelEl = findAssociatedLabelElement(radio, doc);
  return Boolean(labelEl && !isElementVisiblyHidden(labelEl, doc));
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function isElementVisiblyHidden(el: HTMLElement, doc: Document): boolean {
  const view = doc.defaultView;
  if (!view) return false;
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  const style = view.getComputedStyle(el);
  return style.display === 'none' || style.visibility === 'hidden';
}

function getLabelText(el: HTMLElement, doc: Document): string {
  const parts: string[] = [];

  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) parts.push(ariaLabel);

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      const ref = doc.getElementById(id);
      if (ref?.textContent) parts.push(ref.textContent);
    }
  }

  if (el.id) {
    try {
      const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(el.id) : el.id;
      const explicitLabel = doc.querySelector(`label[for="${escaped}"]`);
      if (explicitLabel?.textContent) parts.push(explicitLabel.textContent);
    } catch {
      // Ignore invalid CSS selector edge cases in tests/older DOMs.
    }
  }

  const parentLabel = el.closest('label');
  if (parentLabel?.textContent) parts.push(parentLabel.textContent);

  const fieldContainer = el.closest(
    '.field, .form-group, [data-field], .application-question, .jobs-easy-apply-form-element, [data-automation-id*="formField"], fieldset, li, tr',
  );
  if (fieldContainer) {
    const labelLike = fieldContainer.querySelector(
      'label, legend, .label, [class*="label" i], [data-automation-id="formLabel"], h3, h4, span',
    );
    if (labelLike && !labelLike.contains(el) && labelLike.textContent) {
      parts.push(labelLike.textContent);
    } else if (parts.length === 0 && fieldContainer.textContent) {
      const snippet = normalizeText(fieldContainer.textContent).slice(0, 140);
      if (snippet) parts.push(snippet);
    }
  }

  const placeholder = el.getAttribute('placeholder');
  if (placeholder) parts.push(placeholder);

  return normalizeText(parts.join(' '));
}

function getSignalText(el: HTMLElement, labelText: string): string {
  const attrs = [
    labelText,
    el.getAttribute('name'),
    el.getAttribute('id'),
    el.getAttribute('autocomplete'),
    el.getAttribute('data-testid'),
    el.getAttribute('data-qa'),
    el.getAttribute('data-automation-id'),
  ];
  return normalizeText(attrs.filter(Boolean).join(' ')).toLowerCase();
}

function setNativeControlValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  const proto =
    typeof HTMLTextAreaElement !== 'undefined' && el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : typeof HTMLSelectElement !== 'undefined' && el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : typeof HTMLInputElement !== 'undefined'
          ? HTMLInputElement.prototype
          : undefined;
  const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : undefined;
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

function base64ToPdfFile(base64: string, filename: string): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, { type: 'application/pdf' });
}

function attachPdfToFileInput(
  input: HTMLInputElement,
  base64: string,
  filename: string,
): boolean {
  if (typeof DataTransfer === 'undefined') {
    return false;
  }
  const file = base64ToPdfFile(base64, filename);
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function resolveTextInputValue(
  input: HTMLInputElement,
  signal: string,
  payload: AutofillFieldPayload,
): { field: string; value: string } | null {
  const inputType = (input.type || '').toLowerCase();
  const autocomplete = (input.getAttribute('autocomplete') || '').toLowerCase();

  if (inputType === 'email' || autocomplete === 'email' || /\be-?mail\b/.test(signal)) {
    return payload.email ? { field: 'email', value: payload.email } : null;
  }
  if (
    inputType === 'tel' ||
    autocomplete === 'tel' ||
    /\b(phone|mobile|telephone|contact\s*number|cell)\b/.test(signal)
  ) {
    return payload.phone ? { field: 'phone', value: payload.phone } : null;
  }
  if (/linkedin/.test(signal)) {
    return payload.linkedin ? { field: 'linkedin', value: payload.linkedin } : null;
  }
  if (/github/.test(signal)) {
    return payload.github ? { field: 'github', value: payload.github } : null;
  }
  if (/\b(portfolio|website|personal\s*site|personal\s*url|blog|homepage)\b/.test(signal)) {
    const url = payload.portfolio || payload.github || payload.linkedin;
    return url ? { field: 'portfolio', value: url } : null;
  }
  if (
    autocomplete === 'given-name' ||
    /\b(first[\s_-]*name|given[\s_-]*name|fname)\b/.test(signal)
  ) {
    return payload.firstName ? { field: 'firstName', value: payload.firstName } : null;
  }
  if (
    autocomplete === 'family-name' ||
    /\b(last[\s_-]*name|family[\s_-]*name|surname|lname)\b/.test(signal)
  ) {
    return payload.lastName ? { field: 'lastName', value: payload.lastName } : null;
  }
  if (
    autocomplete === 'name' ||
    (/\b(full[\s_-]*name|your[\s_-]*name|candidate[\s_-]*name|applicant[\s_-]*name)\b/.test(signal) &&
      !/company|employer|manager|referee/.test(signal)) ||
    (/^\s*name\s*\*?\s*$/.test(signal) && !/company|file/.test(signal))
  ) {
    return payload.fullName ? { field: 'fullName', value: payload.fullName } : null;
  }
  if (
    autocomplete === 'address-level2' ||
    /\b(city|location|current\s*city|address|country)\b/.test(signal)
  ) {
    return payload.location ? { field: 'location', value: payload.location } : null;
  }
  if (/\b(notice\s*period|days\s*to\s*start|availability\s*(?:in\s*)?days)\b/.test(signal)) {
    return payload.noticePeriodDays != null
      ? { field: 'noticePeriodDays', value: String(payload.noticePeriodDays) }
      : null;
  }
  if (/\b(work\s*auth|authorized\s*to\s*work|legally\s*authorized|visa|sponsorship)\b/.test(signal)) {
    return payload.workAuthorization
      ? { field: 'workAuthorization', value: payload.workAuthorization }
      : null;
  }

  const faq = payload.screeningDefaults;
  if (faq) {
    const custom = matchCustomRule(signal, faq);
    if (custom) {
      return { field: `faq:${custom.keyword}`, value: custom.answer };
    }
    const years = resolveYearsAnswer(signal, faq);
    if (years !== null) {
      return { field: 'yearsExperience', value: years };
    }
    if (faq.expectedSalary?.trim() && isExpectedSalaryQuestion(signal)) {
      return { field: 'expectedSalary', value: faq.expectedSalary.trim() };
    }
    if (faq.currentSalary?.trim() && isCurrentSalaryQuestion(signal)) {
      return { field: 'currentSalary', value: faq.currentSalary.trim() };
    }
  }
  return null;
}

function resolveTextareaValue(
  signal: string,
  payload: AutofillFieldPayload,
): { field: string; value: string } | null {
  if (/cover\s*letter|covering\s*letter/.test(signal)) {
    const val = payload.coverLetterText || payload.whyCompanyAnswer;
    return val ? { field: 'coverLetterText', value: val } : null;
  }
  if (
    /why\s*(?:do\s*you\s*want|are\s*you\s*interested|this\s*(?:company|role)|us\b|join)|motivation|summary|about\s*yourself|additional\s*(?:info|information|notes)|tell\s*us/.test(
      signal,
    )
  ) {
    const val = payload.whyCompanyAnswer || payload.coverLetterText;
    return val ? { field: 'whyCompanyAnswer', value: val } : null;
  }
  const custom = payload.screeningDefaults ? matchCustomRule(signal, payload.screeningDefaults) : null;
  if (custom) {
    return { field: `faq:${custom.keyword}`, value: custom.answer };
  }
  return null;
}

function matchCustomRule(
  signal: string,
  faq: ScreeningDefaults,
): { keyword: string; answer: string } | null {
  for (const rule of faq.customRules ?? []) {
    const kw = rule.keyword.trim().toLowerCase();
    const ans = rule.answer.trim();
    if (kw && ans && signal.includes(kw)) {
      return { keyword: rule.keyword.trim(), answer: ans };
    }
  }
  return null;
}

function isYearsExperienceQuestion(signal: string): boolean {
  return /\b(?:how\s+many\s+)?years?\b.*\b(?:experience|exp|using|with|working)\b|\b(?:experience|exp)\b.*\byears?\b/.test(
    signal,
  );
}

function resolveYearsAnswer(signal: string, faq: ScreeningDefaults): string | null {
  if (!isYearsExperienceQuestion(signal)) return null;
  const skillEntries = Object.entries(faq.skillYears ?? {}).sort(
    (a, b) => b[0].length - a[0].length,
  );
  for (const [skill, yrs] of skillEntries) {
    const clean = skill.trim().toLowerCase();
    if (!clean || !Number.isFinite(yrs)) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\W)${escaped}(?:$|\\W)`, 'i').test(signal)) {
      return String(yrs);
    }
  }
  if (faq.defaultYearsOfExperience != null && Number.isFinite(faq.defaultYearsOfExperience)) {
    return String(faq.defaultYearsOfExperience);
  }
  return null;
}

function isExpectedSalaryQuestion(signal: string): boolean {
  return /\b(?:expected|desired|target)\b.*\b(?:salary|ctc|compensation|pay|package)\b/.test(
    signal,
  );
}

function isCurrentSalaryQuestion(signal: string): boolean {
  return /\b(?:current|present|existing)\b.*\b(?:salary|ctc|compensation|pay|package)\b/.test(
    signal,
  );
}

function isCommuteQuestion(signal: string): boolean {
  return /comfortable\s+commut|commut(?:e|ing)\s+to\s+this\s+job|commute\s+to\s+(?:the\s+)?office/.test(
    signal,
  );
}

function isRelocateQuestion(signal: string): boolean {
  return /willing\s+to\s+relocat|open\s+to\s+relocat|relocat(?:e|ing)\s+to/.test(signal);
}

function isDegreeQuestion(signal: string): boolean {
  return /completed.*(?:bachelor|degree|education)|have\s+a\s+bachelor|education:\s*bachelor/.test(
    signal,
  );
}

function yesNoPrefToBool(pref: YesNoPreference | undefined): boolean | null {
  if (pref === 'yes') return true;
  if (pref === 'no') return false;
  return null;
}

const JOB_LOCATION_SELECTORS = [
  '.jobs-unified-top-card__bullet',
  '.job-details-jobs-unified-top-card__primary-description-container',
  '.job-details-jobs-unified-top-card__tertiary-description-container',
  '.jobs-unified-top-card__primary-description',
  '.jobs-details-top-card__primary-description-container',
  '.topcard__flavor--bullet',
  '.posting-categories .location',
  '[data-automation-id="locations"]',
  '[data-testid*="location" i]',
  '.location',
];

function extractJsonLdJobLocation(doc: Document): string {
  try {
    const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
    for (const script of scripts) {
      const raw = script.textContent?.trim();
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Record<string, unknown> | Array<Record<string, unknown>>;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const graph = Array.isArray(item?.['@graph'])
          ? (item['@graph'] as Array<Record<string, unknown>>)
          : [item];
        for (const node of graph) {
          if (!node || typeof node !== 'object') continue;
          const jobLoc = node.jobLocation as
            | Record<string, unknown>
            | Array<Record<string, unknown>>
            | undefined;
          const first = Array.isArray(jobLoc) ? jobLoc[0] : jobLoc;
          const addr = first?.address as Record<string, unknown> | undefined;
          const parts = [addr?.addressLocality, addr?.addressRegion, addr?.addressCountry].filter(
            (v): v is string => typeof v === 'string' && v.trim().length > 0,
          );
          if (parts.length > 0) return parts.join(', ');
        }
      }
    }
  } catch {
    // Ignore malformed JSON-LD blocks or partial mock documents.
  }
  return '';
}

export function detectJobLocationInDocument(doc: Document): string {
  for (const selector of JOB_LOCATION_SELECTORS) {
    try {
      const el = doc.querySelector(selector);
      const raw = normalizeText(el?.textContent);
      if (!raw) continue;
      // LinkedIn top-card descriptions join location, timestamp, and applicant counts with middle dots.
      const firstSegment = normalizeText(raw.split(/[·•|\n]/)[0] ?? '');
      if (firstSegment) return firstSegment;
    } catch {
      // Ignore selector issues on partial mock documents in unit tests.
    }
  }
  return extractJsonLdJobLocation(doc);
}

function resolveCurrentJobLocation(doc: Document, payload: AutofillFieldPayload): string {
  const explicit = payload.targetJobLocation?.trim();
  if (explicit) return explicit;
  return detectJobLocationInDocument(doc);
}

interface CommuteDecision {
  answer: boolean | null;
  warning?: string;
}

function resolveCommuteDecision(payload: AutofillFieldPayload): CommuteDecision {
  const faq = payload.screeningDefaults;
  const pref = faq?.willingToCommute;
  if (pref === 'yes') return { answer: true };
  if (pref === 'no') return { answer: false };
  if (pref !== 'local_only') return { answer: null };

  const commuteCity = faq?.commuteCity?.trim() || payload.location?.trim() || '';
  const jobLocation = payload.targetJobLocation?.trim() || '';
  if (!commuteCity) {
    return {
      answer: null,
      warning: 'Commute question paused: set your Commute City in Master CV & Profile.',
    };
  }
  if (!jobLocation) {
    return {
      answer: null,
      warning:
        'Commute question paused: this page did not expose the job city (you can answer once or set Commuting OK to Yes).',
    };
  }

  const radiusKm =
    typeof faq?.commuteRadiusKm === 'number' && faq.commuteRadiusKm > 0
      ? faq.commuteRadiusKm
      : 25;
  const match = evaluateCommuteRadius(commuteCity, radiusKm, jobLocation);
  if (match.withinRadius === true) return { answer: true };
  if (match.withinRadius === false) {
    return faq?.commuteOutsideAction === 'no'
      ? { answer: false }
      : { answer: null, warning: `${match.reason} (Paused per Outside Radius setting.)` };
  }
  return { answer: null, warning: `Commute question paused: ${match.reason}` };
}

function isSponsorshipQuestion(signal: string): boolean {
  return /require.*sponsor|need.*sponsor|visa\s*sponsor|sponsorship/.test(signal);
}

function isWorkAuthQuestion(signal: string): boolean {
  return /work\s*auth|authorized\s*to\s*work|legally\s*authorized|eligible\s*to\s*work|work\s*permit/.test(
    signal,
  );
}

function isImmediateStartQuestion(signal: string): boolean {
  return /start\s+immediately|available\s+immediately|join\s+immediately|immediate\s+joiner|begin\s+immediately/.test(
    signal,
  );
}

function interpretsAsAuthorizedWithoutSponsor(workAuth: string): boolean {
  const lower = workAuth.toLowerCase();
  if (/require|sponsor|h1b|h-1b|opt|cpt|need\s*visa/.test(lower) && !/no\s*sponsor|not\s*require/.test(lower)) {
    return false;
  }
  return /citizen|permanent\s*resident|green\s*card|\bpr\b|authorized|eligible|yes|no\s*sponsor/.test(
    lower,
  );
}

function findBestSelectOption(
  select: HTMLSelectElement,
  signal: string,
  payload: AutofillFieldPayload,
): { field: string; optionValue: string } | null {
  const options = Array.from(select.options).filter((opt) => !opt.disabled && opt.value.trim() !== '');
  if (options.length === 0) return null;

  const workAuth = payload.workAuthorization.trim();

  if (workAuth && (isSponsorshipQuestion(signal) || isWorkAuthQuestion(signal))) {
    const directMatch = options.find((opt) => {
      const txt = normalizeText(opt.textContent).toLowerCase();
      const val = opt.value.toLowerCase();
      const target = workAuth.toLowerCase();
      return txt === target || val === target || txt.includes(target) || target.includes(txt);
    });
    if (directMatch) {
      return { field: 'workAuthorization', optionValue: directMatch.value };
    }

    const authorizedNoSponsor = interpretsAsAuthorizedWithoutSponsor(workAuth);
    const wantYes = isSponsorshipQuestion(signal) ? !authorizedNoSponsor : authorizedNoSponsor;
    const yesNoMatch = options.find((opt) => {
      const txt = normalizeText(opt.textContent).toLowerCase();
      return wantYes ? /^yes\b/.test(txt) : /^no\b/.test(txt);
    });
    if (yesNoMatch) {
      return { field: 'workAuthorization', optionValue: yesNoMatch.value };
    }
  }

  if (payload.noticePeriodDays != null && /notice\s*period|availability|start/.test(signal)) {
    const days = payload.noticePeriodDays;
    const candidates: string[] = [String(days)];
    if (days <= 0) candidates.push('immediate', 'immediately');
    else if (days <= 15) candidates.push('2 weeks', '15 days');
    else if (days <= 30) candidates.push('1 month', '30 days');
    else if (days <= 60) candidates.push('2 months', '60 days');
    else candidates.push('3 months', '90 days');

    const match = options.find((opt) => {
      const txt = normalizeText(opt.textContent).toLowerCase();
      return candidates.some((c) => txt.includes(c));
    });
    if (match) {
      return { field: 'noticePeriodDays', optionValue: match.value };
    }
  }

  if (payload.location && /\b(location|city|country|region)\b/.test(signal)) {
    const tokens = payload.location
      .toLowerCase()
      .split(/[,/|]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    const match = options.find((opt) => {
      const txt = normalizeText(opt.textContent).toLowerCase();
      return tokens.some((tok) => txt === tok || txt.includes(tok));
    });
    if (match) {
      return { field: 'location', optionValue: match.value };
    }
  }

  const faq = payload.screeningDefaults;
  if (faq) {
    const custom = matchCustomRule(signal, faq);
    if (custom) {
      const target = custom.answer.toLowerCase();
      const match = options.find((opt) => {
        const txt = normalizeText(opt.textContent).toLowerCase();
        return txt === target || txt.includes(target);
      });
      if (match) {
        return { field: `faq:${custom.keyword}`, optionValue: match.value };
      }
    }

    const years = resolveYearsAnswer(signal, faq);
    if (years !== null) {
      const match = options.find((opt) => {
        const txt = normalizeText(opt.textContent).toLowerCase();
        return txt === years || new RegExp(`(?:^|\\D)${years}(?:\\D|$)`).test(txt);
      });
      if (match) {
        return { field: 'yearsExperience', optionValue: match.value };
      }
    }

    let wantYes: boolean | null = null;
    let fieldName = '';
    if (isCommuteQuestion(signal)) {
      wantYes = resolveCommuteDecision(payload).answer;
      fieldName = 'willingToCommute';
    } else if (isRelocateQuestion(signal)) {
      wantYes = yesNoPrefToBool(faq.willingToRelocate);
      fieldName = 'willingToRelocate';
    } else if (isDegreeQuestion(signal)) {
      wantYes = yesNoPrefToBool(faq.hasBachelorsDegree);
      fieldName = 'hasBachelorsDegree';
    }
    if (wantYes !== null && fieldName) {
      const match = options.find((opt) => {
        const txt = normalizeText(opt.textContent).toLowerCase();
        return wantYes ? /^yes\b/.test(txt) : /^no\b/.test(txt);
      });
      if (match) {
        return { field: fieldName, optionValue: match.value };
      }
    }
  }

  return null;
}

function highlightFilledElement(el: HTMLElement): void {
  el.setAttribute('data-careerpilot-autofilled', 'true');
  el.style.outline = '2px solid rgba(99, 102, 241, 0.55)';
  el.style.outlineOffset = '1px';
}

export function hasFillableFormElements(doc: Document): boolean {
  return querySelectorAllDeep(doc, 'input, textarea, select').length > 0;
}

export function ensureUploadedResumeSelected(
  doc: Document,
  cvFilename?: string | null,
): { found: boolean; selected: boolean; hasOtherResumeCards: boolean } {
  const target = cvFilename?.trim().toLowerCase();
  const radios = querySelectorAllDeep(doc, 'input[type="radio"]') as HTMLInputElement[];
  let hasOtherResumeCards = false;

  for (const r of radios) {
    if (r.disabled || !isRadioOrLabelVisible(r, doc)) continue;
    const labelEl = findAssociatedLabelElement(r, doc);
    const card =
      typeof r.closest === 'function'
        ? r.closest(
            '.jobs-document-upload-redesign-card, .jobs-document-upload-redesign-card__container, [data-test-document-upload-card], li, fieldset, .fb-dash-form-element',
          )
        : null;
    const cardRadioCount =
      card && typeof card.querySelectorAll === 'function'
        ? card.querySelectorAll('input[type="radio"]').length
        : 2;
    const textParts = [
      labelEl?.textContent,
      r.getAttribute('aria-label'),
      r.value,
      cardRadioCount <= 1 ? card?.textContent : '',
    ];
    const combined = normalizeText(textParts.filter(Boolean).join(' ')).toLowerCase();
    if (!combined) continue;

    if (target && combined.includes(target)) {
      if (!r.checked) {
        if (labelEl && typeof labelEl.click === 'function') {
          labelEl.click();
        } else if (typeof r.click === 'function') {
          r.click();
        }
        if (!r.checked) {
          r.checked = true;
          r.dispatchEvent(new Event('input', { bubbles: true }));
          r.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      if (labelEl) {
        highlightFilledElement(labelEl);
      } else {
        highlightFilledElement(r);
      }
      return { found: true, selected: true, hasOtherResumeCards };
    }

    if (/\.(?:pdf|docx?)\b/i.test(combined)) {
      hasOtherResumeCards = true;
    }
  }

  return { found: false, selected: false, hasOtherResumeCards };
}

export function autofillFormInDocument(
  doc: Document,
  rawPayload: AutofillFieldPayload,
): AutofillResult {
  const detectedLocation = resolveCurrentJobLocation(doc, rawPayload);
  const payload: AutofillFieldPayload =
    detectedLocation && detectedLocation !== rawPayload.targetJobLocation
      ? { ...rawPayload, targetJobLocation: detectedLocation }
      : rawPayload;
  const filledFields: AutofillFieldReport[] = [];
  const attachedFiles: string[] = [];
  const skippedFields: string[] = [];
  const warnings: string[] = [];

  // 1. Select already-uploaded tailored CV card if present, or attach PDFs to <input type="file">
  // (do NOT skip visually hidden file inputs, as ATS / LinkedIn Easy Apply UIs wrap them).
  const resumeCardMatch = ensureUploadedResumeSelected(doc, payload.cvPdfFilename);
  if (resumeCardMatch.found && payload.cvPdfFilename) {
    attachedFiles.push(payload.cvPdfFilename);
    filledFields.push({
      field: 'cvPdf',
      matchedLabel: `Selected ${payload.cvPdfFilename}`,
      kind: 'radio',
    });
  }

  const fileInputs = querySelectorAllDeep(doc, 'input[type="file"]') as HTMLInputElement[];
  for (const input of fileInputs) {
    if (input.disabled) continue;
    const labelText = getLabelText(input, doc);
    const signal = getSignalText(input, labelText);

    const isCoverLetterUpload =
      /cover\s*letter|covering\s*letter/.test(signal) && !/\bupload[-_\s]*resume\b/.test(signal);
    if (isCoverLetterUpload) {
      if (payload.coverPdfBase64 && payload.coverPdfFilename) {
        if (input.files?.[0]?.name === payload.coverPdfFilename) {
          continue;
        }
        if (attachPdfToFileInput(input, payload.coverPdfBase64, payload.coverPdfFilename)) {
          attachedFiles.push(payload.coverPdfFilename);
          filledFields.push({
            field: 'coverPdf',
            matchedLabel: labelText || 'Cover Letter Upload',
            kind: 'file',
          });
        } else {
          warnings.push('Browser DataTransfer API unavailable for cover letter attachment.');
        }
      }
      continue;
    }

    if (resumeCardMatch.found) {
      continue;
    }

    if (payload.cvPdfBase64 && payload.cvPdfFilename) {
      if (input.files?.[0]?.name === payload.cvPdfFilename) {
        continue;
      }
      if (attachPdfToFileInput(input, payload.cvPdfBase64, payload.cvPdfFilename)) {
        attachedFiles.push(payload.cvPdfFilename);
        filledFields.push({
          field: 'cvPdf',
          matchedLabel: labelText || 'Resume / CV Upload',
          kind: 'file',
        });
      } else {
        warnings.push('Browser DataTransfer API unavailable for CV PDF attachment.');
      }
    } else {
      warnings.push('Tailored CV PDF not generated yet — attach manually or run 1-Click Auto-Prepare first.');
    }
  }

  // 2. Fill text/email/tel/url/number <input> fields.
  const inputs = querySelectorAllDeep(doc, 'input') as HTMLInputElement[];
  for (const input of inputs) {
    const inputType = (input.type || '').toLowerCase();
    if (!TEXT_INPUT_TYPES.has(inputType)) continue;
    if (input.disabled || input.readOnly || isElementVisiblyHidden(input, doc)) continue;

    const labelText = getLabelText(input, doc);
    const signal = getSignalText(input, labelText);
    const match = resolveTextInputValue(input, signal, payload);
    if (!match) continue;

    if (input.value.trim().length > 0 && input.value.trim() !== match.value.trim()) {
      skippedFields.push(`${match.field} (already filled)`);
      continue;
    }

    setNativeControlValue(input, match.value);
    highlightFilledElement(input);
    filledFields.push({
      field: match.field,
      matchedLabel: labelText || match.field,
      kind: 'input',
    });
  }

  // 3. Fill <textarea> fields (Cover Letter, Why Company, Additional Info).
  const textareas = querySelectorAllDeep(doc, 'textarea') as HTMLTextAreaElement[];
  for (const textarea of textareas) {
    if (textarea.disabled || textarea.readOnly || isElementVisiblyHidden(textarea, doc)) continue;

    const labelText = getLabelText(textarea, doc);
    const signal = getSignalText(textarea, labelText);
    const match = resolveTextareaValue(signal, payload);
    if (!match) continue;

    if (textarea.value.trim().length > 0 && textarea.value.trim() !== match.value.trim()) {
      skippedFields.push(`${match.field} (already filled)`);
      continue;
    }

    setNativeControlValue(textarea, match.value);
    highlightFilledElement(textarea);
    filledFields.push({
      field: match.field,
      matchedLabel: labelText || match.field,
      kind: 'textarea',
    });
  }

  // 4. Fill <select> dropdowns (Work Authorization, Sponsorship, Notice Period, Location).
  const selects = querySelectorAllDeep(doc, 'select') as HTMLSelectElement[];
  for (const select of selects) {
    if (select.disabled || isElementVisiblyHidden(select, doc)) continue;

    const labelText = getLabelText(select, doc);
    const signal = getSignalText(select, labelText);
    const match = findBestSelectOption(select, signal, payload);
    if (!match) continue;

    setNativeControlValue(select, match.optionValue);
    highlightFilledElement(select);
    filledFields.push({
      field: match.field,
      matchedLabel: labelText || match.field,
      kind: 'select',
    });
  }

  // 5. Fill yes/no <input type="radio"> groups for work auth, sponsorship, immediate start, and FAQ defaults.
  const faq = payload.screeningDefaults;
  if (payload.workAuthorization.trim() || payload.noticePeriodDays != null || faq) {
    const radios = querySelectorAllDeep(doc, 'input[type="radio"]') as HTMLInputElement[];
    const byName = new Map<string, HTMLInputElement[]>();
    for (const r of radios) {
      if (r.disabled || !isRadioOrLabelVisible(r, doc)) continue;
      const key = r.name || r.getAttribute('name') || r.id || '';
      if (!key) continue;
      const group = byName.get(key) ?? [];
      group.push(r);
      byName.set(key, group);
    }

    const authorizedNoSponsor = payload.workAuthorization.trim()
      ? interpretsAsAuthorizedWithoutSponsor(payload.workAuthorization)
      : null;

    for (const [, group] of byName) {
      if (group.some((r) => r.checked)) continue;
      const first = group[0];
      if (!first) continue;
      const container = first.closest(
        'fieldset, [role="radiogroup"], .jobs-easy-apply-form-element, .fb-dash-form-element, .field, .form-group, [data-field]',
      );
      const legendText = normalizeText(container?.querySelector?.('legend')?.textContent);
      const labelledByAttr =
        typeof container?.getAttribute === 'function'
          ? container.getAttribute('aria-labelledby') || ''
          : '';
      const containerLabelledText = labelledByAttr
        ? normalizeText(
            labelledByAttr
              .split(/\s+/)
              .map((id) => doc.getElementById(id)?.textContent || '')
              .join(' '),
          )
        : '';
      const candidateTextNodes =
        container && typeof container.querySelectorAll === 'function'
          ? Array.from(
              container.querySelectorAll(
                '.fb-dash-form-element__label, [data-test-form-builder-radio-button-form-component__title], h3, h4, p, span, label',
              ),
            )
              .map((n) => normalizeText(n.textContent))
              .filter((t) => {
                const lower = t.toLowerCase();
                return (
                  t.length >= 4 &&
                  !/^(?:yes|no|required|optional|this field is required)$/i.test(lower)
                );
              })
          : [];
      const fallbackSingleNodeText = normalizeText(
        container?.querySelector?.('label, span, p')?.textContent,
      );
      const questionSignal = normalizeText(
        legendText ||
          containerLabelledText ||
          candidateTextNodes.join(' ') ||
          (fallbackSingleNodeText.length >= 4 ? fallbackSingleNodeText : '') ||
          getLabelText(first, doc) ||
          container?.textContent?.slice(0, 320),
      ).toLowerCase();

      let fieldName = 'workAuthorization';
      let wantAnswer: string | null = null;

      const custom = faq ? matchCustomRule(questionSignal, faq) : null;
      if (custom) {
        fieldName = `faq:${custom.keyword}`;
        wantAnswer = custom.answer.toLowerCase();
      } else if (
        authorizedNoSponsor !== null &&
        (isSponsorshipQuestion(questionSignal) || isWorkAuthQuestion(questionSignal))
      ) {
        const wantYes = isSponsorshipQuestion(questionSignal)
          ? !authorizedNoSponsor
          : authorizedNoSponsor;
        wantAnswer = wantYes ? 'yes' : 'no';
      } else if (
        payload.noticePeriodDays != null &&
        isImmediateStartQuestion(questionSignal)
      ) {
        fieldName = 'noticePeriodDays';
        wantAnswer = payload.noticePeriodDays <= 0 ? 'yes' : 'no';
      } else if (isCommuteQuestion(questionSignal)) {
        const commute = resolveCommuteDecision(payload);
        if (commute.answer !== null) {
          fieldName = 'willingToCommute';
          wantAnswer = commute.answer ? 'yes' : 'no';
        } else {
          warnings.push(
            commute.warning ||
              'Commute question paused: set "Commuting OK?" in Master CV & Profile ("Only within city / radius" or "Yes").',
          );
        }
      } else if (faq && isRelocateQuestion(questionSignal)) {
        const b = yesNoPrefToBool(faq.willingToRelocate);
        if (b !== null) {
          fieldName = 'willingToRelocate';
          wantAnswer = b ? 'yes' : 'no';
        }
      } else if (faq && isDegreeQuestion(questionSignal)) {
        const b = yesNoPrefToBool(faq.hasBachelorsDegree);
        if (b !== null) {
          fieldName = 'hasBachelorsDegree';
          wantAnswer = b ? 'yes' : 'no';
        }
      }

      if (wantAnswer === null) continue;

      const matchRadio = group.find((r) => {
        const optLabelEl = findAssociatedLabelElement(r, doc);
        const optLabel = normalizeText(
          optLabelEl?.textContent || r.getAttribute('aria-label') || r.value,
        ).toLowerCase();
        if (wantAnswer === 'yes') return /\byes\b/.test(optLabel);
        if (wantAnswer === 'no') return /\bno\b/.test(optLabel);
        return optLabel === wantAnswer || optLabel.includes(wantAnswer);
      });
      if (matchRadio) {
        const labelEl = findAssociatedLabelElement(matchRadio, doc);
        if (labelEl && typeof labelEl.click === 'function') {
          labelEl.click();
        } else if (typeof matchRadio.click === 'function') {
          matchRadio.click();
        }
        if (!matchRadio.checked) {
          matchRadio.checked = true;
          matchRadio.dispatchEvent(new Event('input', { bubbles: true }));
          matchRadio.dispatchEvent(new Event('change', { bubbles: true }));
        }
        highlightFilledElement(labelEl ?? matchRadio);
        filledFields.push({
          field: fieldName,
          matchedLabel: questionSignal.slice(0, 60) || fieldName,
          kind: 'radio',
        });
      }
    }
  }

  return {
    filledCount: filledFields.length,
    attachedFiles,
    filledFields,
    skippedFields,
    warnings: Array.from(new Set(warnings)),
    frameUrl: doc.location?.href ?? '',
  };
}

function getButtonLabel(el: Element): string {
  return normalizeText(
    el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent,
  );
}

function isVisibleClickable(el: Element, doc: Document): boolean {
  const htmlEl = el as HTMLElement;
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  return !isElementVisiblyHidden(htmlEl, doc);
}

function findActionScope(doc: Document): ParentNode {
  const dialogs = querySelectorAllDeep(
    doc,
    '.jobs-easy-apply-modal, [role="dialog"], .artdeco-modal',
  ) as HTMLElement[];

  for (const d of dialogs) {
    if (isElementVisiblyHidden(d, doc)) continue;
    if (d.getBoundingClientRect) {
      const rect = d.getBoundingClientRect();
      if (rect.width < 150 || rect.height < 80) continue;
    }
    if (querySelectorAllDeep(d, 'input, textarea, select, button').length === 0) continue;
    return d;
  }
  return doc;
}

function findStepButtons(doc: Document): {
  submitBtn: HTMLElement | null;
  reviewBtn: HTMLElement | null;
  nextBtn: HTMLElement | null;
} {
  const scope = findActionScope(doc);
  const buttons = querySelectorAllDeep(
    scope,
    'button, input[type="submit"], a[role="button"]',
  ) as HTMLElement[];

  let submitBtn: HTMLElement | null = null;
  let reviewBtn: HTMLElement | null = null;
  let nextBtn: HTMLElement | null = null;

  for (const btn of buttons) {
    if (!isVisibleClickable(btn, doc)) continue;
    const label =
      btn.tagName === 'INPUT'
        ? normalizeText((btn as HTMLInputElement).value || getButtonLabel(btn))
        : getButtonLabel(btn);
    if (!label) continue;

    if (
      !submitBtn &&
      /^(?:submit(?:\s+(?:my\s+)?application)?|send\s+application|complete\s+application|apply\s+now)$/i.test(
        label,
      )
    ) {
      submitBtn = btn;
      continue;
    }
    if (!reviewBtn && /^(?:review|review\s+(?:your\s+)?application)$/i.test(label)) {
      reviewBtn = btn;
      continue;
    }
    if (
      !nextBtn &&
      /^(?:next|continue|save\s*(?:&|and)\s*continue|proceed|continue\s+to\s+next\s+step)$/i.test(
        label,
      )
    ) {
      nextBtn = btn;
    }
  }

  return { submitBtn, reviewBtn, nextBtn };
}

export function findUnfilledRequiredFields(doc: Document): string[] {
  const scope = findActionScope(doc);
  const missing: string[] = [];
  const seen = new Set<string>();

  const controls = querySelectorAllDeep(
    scope,
    'input, textarea, select',
  ) as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;

  const hasRequiredStarLabel = (el: HTMLElement): string | null => {
    const container = el.closest(
      'fieldset, [role="radiogroup"], .jobs-easy-apply-form-element, .fb-dash-form-element, .field, .form-group, [data-field]',
    );
    const labelNodes =
      container && typeof container.querySelectorAll === 'function'
        ? Array.from(container.querySelectorAll('legend, label, span, p'))
        : container?.querySelector?.('legend, label, span, p')
          ? [container.querySelector('legend, label, span, p')!]
          : [];
    const starCandidate = labelNodes
      .map((n) => normalizeText(n.textContent))
      .find((t) => t.includes('*') && t.length >= 2);
    const txt = normalizeText(
      starCandidate ||
        container?.querySelector?.('legend, label, span, p')?.textContent ||
        getLabelText(el, doc),
    );
    if (txt.includes('*')) return txt;
    if (container?.hasAttribute('required') || container?.getAttribute('aria-required') === 'true') {
      return txt || 'Required question';
    }
    return null;
  };

  const allScopedRadios = controls.filter(
    (c) => c.tagName === 'INPUT' && (c as HTMLInputElement).type?.toLowerCase() === 'radio',
  ) as HTMLInputElement[];

  for (const el of controls) {
    const starLabel = hasRequiredStarLabel(el);
    const isReq =
      el.hasAttribute('required') ||
      el.getAttribute('aria-required') === 'true' ||
      Boolean(starLabel);
    if (!isReq || el.disabled) continue;

    const isInput = el.tagName === 'INPUT';
    const inputType = isInput ? ((el as HTMLInputElement).type || '').toLowerCase() : '';

    if (isInput && inputType === 'file') {
      const fileEl = el as HTMLInputElement;
      if (!fileEl.files || fileEl.files.length === 0) {
        const lbl = getLabelText(el, doc) || 'Resume / File upload';
        if (!seen.has(lbl)) {
          seen.add(lbl);
          missing.push(lbl);
        }
      }
      continue;
    }

    if (isInput && inputType === 'radio') {
      const radioEl = el as HTMLInputElement;
      if (!isRadioOrLabelVisible(radioEl, doc)) continue;
      const name = radioEl.name || radioEl.getAttribute('name') || '';
      if (name) {
        const hasCheckedSibling = allScopedRadios.some(
          (other) => other.checked && (other.name || other.getAttribute('name')) === name,
        );
        if (hasCheckedSibling) continue;
      } else if (radioEl.checked) {
        continue;
      }
      const lbl = starLabel || getLabelText(el, doc) || name || 'Required choice';
      if (!seen.has(lbl)) {
        seen.add(lbl);
        missing.push(lbl);
      }
      continue;
    }

    if (isElementVisiblyHidden(el, doc)) continue;

    if (isInput && inputType === 'checkbox') {
      if (!(el as HTMLInputElement).checked) {
        const lbl = starLabel || getLabelText(el, doc) || 'Required checkbox';
        if (!seen.has(lbl)) {
          seen.add(lbl);
          missing.push(lbl);
        }
      }
      continue;
    }

    if (!el.value || !el.value.trim()) {
      const lbl = starLabel || getLabelText(el, doc) || el.name || 'Required field';
      if (!seen.has(lbl)) {
        seen.add(lbl);
        missing.push(lbl);
      }
    }
  }

  const inlineErrors = querySelectorAllDeep(
    scope,
    '.artdeco-inline-feedback--error, .artdeco-inline-feedback__message, .artdeco-inline-feedback, .fb-dash-form-element__error-message, .fb-dash-form-element__error-text, [data-test-form-element-error], [role="alert"], [class*="error-message" i]',
  ) as HTMLElement[];
  for (const errEl of inlineErrors) {
    if (isElementVisiblyHidden(errEl, doc)) continue;
    const msg = normalizeText(errEl.textContent);
    if (
      msg &&
      (/required|invalid|enter a valid|please (?:enter|select|choose)|must be/i.test(msg) ||
        errEl.classList?.contains('artdeco-inline-feedback--error')) &&
      !seen.has(msg)
    ) {
      seen.add(msg);
      missing.push(msg);
    }
  }

  return missing.slice(0, 8);
}

export function detectJobUnavailableReason(doc: Document): {
  kind: 'closed' | 'already_applied';
  message: string;
} | null {
  const headerArea = doc.querySelector(
    '.jobs-details-top-card, .jobs-unified-top-card, .jobs-s-apply, main',
  );
  const sampleText = normalizeText(
    headerArea?.textContent?.slice(0, 3000) || doc.body?.textContent?.slice(0, 3000) || '',
  );
  if (sampleText && detectLikelyClosed(sampleText)) {
    return {
      kind: 'closed',
      message: 'This job posting is closed (no longer accepting applications).',
    };
  }

  const feedbackNodes = Array.from(
    doc.querySelectorAll(
      '.jobs-s-apply__application-link, .jobs-apply-button--top-card, .artdeco-inline-feedback',
    ),
  ) as HTMLElement[];
  for (const node of feedbackNodes) {
    if (isElementVisiblyHidden(node, doc)) continue;
    const txt = normalizeText(node.textContent);
    if (/^applied\b|applied\s+(?:on\s+|\d|\w+\s+ago)/i.test(txt)) {
      return {
        kind: 'already_applied',
        message: 'You already applied to this job.',
      };
    }
  }

  return null;
}

export function clickApplyTriggerInDocument(doc: Document): {
  clicked: boolean;
  kind: 'easy_apply' | 'apply_link' | 'already_open' | 'none';
  label: string;
  externalHref?: string;
} {
  const scope = findActionScope(doc);
  if (scope !== doc || doc.querySelector('form input[type="file"], #application_form')) {
    return { clicked: false, kind: 'already_open', label: '' };
  }

  const candidates = Array.from(
    doc.querySelectorAll('button, a[role="button"], a.postings-btn, a[href*="#app"]'),
  ) as HTMLElement[];

  for (const el of candidates) {
    if (!isVisibleClickable(el, doc)) continue;
    const label = getButtonLabel(el);
    if (!label || /applied/i.test(label)) continue;

    const isEasyApply = /\beasy\s*apply\b/i.test(label) || el.classList?.contains('jobs-apply-button');
    const isApply =
      /^(?:apply(?:\s+now|\s+for\s+this\s+job|\s+on\s+company\s+website)?)$/i.test(label);

    if (isEasyApply || isApply) {
      const href = el.tagName === 'A' ? (el as HTMLAnchorElement).href : undefined;
      el.click();
      return {
        clicked: true,
        kind: isEasyApply ? 'easy_apply' : 'apply_link',
        label,
        externalHref: href,
      };
    }
  }

  return { clicked: false, kind: 'none', label: '' };
}

function isVisibleCaptchaElement(
  el: Element,
  doc: Document,
  minWidth: number,
  minHeight: number,
): boolean {
  const htmlEl = el as HTMLElement;
  if (htmlEl.closest?.('.grecaptcha-badge')) return false;
  if (isElementVisiblyHidden(htmlEl, doc)) return false;
  if (htmlEl.getBoundingClientRect) {
    const rect = htmlEl.getBoundingClientRect();
    if (rect.width < minWidth || rect.height < minHeight) return false;
  }
  return true;
}

export function inspectApplicationStep(doc: Document): ApplicationStepInfo {
  const scope = findActionScope(doc);
  const { submitBtn, reviewBtn, nextBtn } = findStepButtons(doc);

  const atsFileInput = doc.querySelector('form input[type="file"]');
  const hasRealAtsFileForm = Boolean(
    atsFileInput && !atsFileInput.closest('[data-test-id="messaging-overlay"], .msg-overlay-list-bubble'),
  );
  const hasOpenForm =
    scope !== doc ||
    Boolean(doc.querySelector('#application_form, form[action*="apply" i]')) ||
    hasRealAtsFileForm ||
    Boolean(submitBtn || reviewBtn || nextBtn);

  // Only flag interactive/visible CAPTCHAs (ignore LinkedIn's hidden background reCAPTCHA Enterprise iframe/badge)
  const scopedCaptchas = Array.from(
    scope.querySelectorAll(
      '.g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[title*="recaptcha challenge" i], iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"]',
    ),
  );
  const challengeFrames = Array.from(
    doc.querySelectorAll(
      'iframe[title*="recaptcha challenge" i], iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"], iframe[title*="hcaptcha" i]',
    ),
  );
  const hasCaptcha =
    scopedCaptchas.some((el) => isVisibleCaptchaElement(el, doc, 40, 40)) ||
    challengeFrames.some((el) => isVisibleCaptchaElement(el, doc, 120, 120));

  return {
    hasOpenForm,
    hasCaptcha,
    submitButtonLabel: submitBtn ? getButtonLabel(submitBtn) : undefined,
    reviewButtonLabel: reviewBtn ? getButtonLabel(reviewBtn) : undefined,
    nextButtonLabel: nextBtn ? getButtonLabel(nextBtn) : undefined,
    unfilledRequired: hasOpenForm ? findUnfilledRequiredFields(doc) : [],
  };
}

export function advanceApplicationStep(doc: Document): {
  advanced: boolean;
  label: string;
} {
  const { reviewBtn, nextBtn } = findStepButtons(doc);
  const btn = reviewBtn ?? nextBtn;
  if (!btn) {
    return { advanced: false, label: '' };
  }
  const label = getButtonLabel(btn);
  btn.click();
  return { advanced: true, label };
}

export function confirmSubmitApplication(doc: Document): {
  submitted: boolean;
  label: string;
} {
  const { submitBtn } = findStepButtons(doc);
  if (!submitBtn) {
    return { submitted: false, label: '' };
  }
  const label =
    submitBtn.tagName === 'INPUT'
      ? normalizeText((submitBtn as HTMLInputElement).value || getButtonLabel(submitBtn))
      : getButtonLabel(submitBtn);
  submitBtn.click();
  return { submitted: true, label };
}
