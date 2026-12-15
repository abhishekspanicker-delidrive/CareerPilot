import type {
  AutofillFieldPayload,
  AutofillFieldReport,
  AutofillResult,
} from '../types/autopilot';

const TEXT_INPUT_TYPES = new Set(['', 'text', 'email', 'tel', 'url', 'number', 'search']);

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
      const explicitLabel = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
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
  return null;
}

function isSponsorshipQuestion(signal: string): boolean {
  return /require.*sponsor|need.*sponsor|visa\s*sponsor|sponsorship/.test(signal);
}

function isWorkAuthQuestion(signal: string): boolean {
  return /work\s*auth|authorized\s*to\s*work|legally\s*authorized|eligible\s*to\s*work|work\s*permit/.test(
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

  return null;
}

function highlightFilledElement(el: HTMLElement): void {
  el.setAttribute('data-careerpilot-autofilled', 'true');
  el.style.outline = '2px solid rgba(99, 102, 241, 0.55)';
  el.style.outlineOffset = '1px';
}

export function hasFillableFormElements(doc: Document): boolean {
  return doc.querySelectorAll('input, textarea, select').length > 0;
}

export function autofillFormInDocument(
  doc: Document,
  payload: AutofillFieldPayload,
): AutofillResult {
  const filledFields: AutofillFieldReport[] = [];
  const attachedFiles: string[] = [];
  const skippedFields: string[] = [];
  const warnings: string[] = [];

  // 1. Attach PDFs to <input type="file"> (do NOT skip visually hidden file inputs, as ATS UIs wrap them).
  const fileInputs = Array.from(doc.querySelectorAll('input[type="file"]')) as HTMLInputElement[];
  for (const input of fileInputs) {
    if (input.disabled) continue;
    const labelText = getLabelText(input, doc);
    const signal = getSignalText(input, labelText);

    const isCoverLetterUpload = /cover\s*letter|covering\s*letter/.test(signal);
    if (isCoverLetterUpload) {
      if (payload.coverPdfBase64 && payload.coverPdfFilename) {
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

    if (payload.cvPdfBase64 && payload.cvPdfFilename) {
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
  const inputs = Array.from(doc.querySelectorAll('input')) as HTMLInputElement[];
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
  const textareas = Array.from(doc.querySelectorAll('textarea')) as HTMLTextAreaElement[];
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
  const selects = Array.from(doc.querySelectorAll('select')) as HTMLSelectElement[];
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

  return {
    filledCount: filledFields.length,
    attachedFiles,
    filledFields,
    skippedFields,
    warnings: Array.from(new Set(warnings)),
    frameUrl: doc.location?.href ?? '',
  };
}
