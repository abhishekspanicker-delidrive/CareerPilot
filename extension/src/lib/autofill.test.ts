import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutofillFieldPayload } from '../types/autopilot';
import { autofillFormInDocument } from './autofill';

interface FakeElementOptions {
  tagName: string;
  type?: string;
  id?: string;
  name?: string;
  placeholder?: string;
  ariaLabel?: string;
  autocomplete?: string;
  value?: string;
  options?: Array<{ value: string; textContent: string; disabled?: boolean }>;
}

function createFakeElement(opts: FakeElementOptions) {
  const attrs: Record<string, string> = {};
  if (opts.id) attrs.id = opts.id;
  if (opts.name) attrs.name = opts.name;
  if (opts.placeholder) attrs.placeholder = opts.placeholder;
  if (opts.ariaLabel) attrs['aria-label'] = opts.ariaLabel;
  if (opts.autocomplete) attrs.autocomplete = opts.autocomplete;

  const events: string[] = [];
  return {
    tagName: opts.tagName.toUpperCase(),
    type: opts.type ?? '',
    id: opts.id ?? '',
    value: opts.value ?? '',
    disabled: false,
    readOnly: false,
    files: null as unknown,
    options: (opts.options ?? []).map((o) => ({
      value: o.value,
      textContent: o.textContent,
      disabled: Boolean(o.disabled),
    })),
    style: {} as Record<string, string>,
    events,
    getAttribute(k: string) {
      return attrs[k] ?? null;
    },
    setAttribute(k: string, v: string) {
      attrs[k] = v;
    },
    hasAttribute(k: string) {
      return k in attrs;
    },
    closest() {
      return null;
    },
    contains() {
      return false;
    },
    dispatchEvent(evt: Event) {
      events.push(evt.type);
      return true;
    },
  };
}

class FakeDataTransfer {
  private list: File[] = [];
  items = {
    add: (file: File) => {
      this.list.push(file);
    },
  };
  get files() {
    return this.list;
  }
}

describe('autofillFormInDocument', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fills <input>, <textarea>, <select>, and attaches tailored CV PDF without clicking submit', () => {
    vi.stubGlobal('DataTransfer', FakeDataTransfer);

    const fileInput = createFakeElement({
      tagName: 'input',
      type: 'file',
      id: 'resume-upload',
      ariaLabel: 'Resume / CV',
    });
    const firstNameInput = createFakeElement({
      tagName: 'input',
      type: 'text',
      name: 'first_name',
      ariaLabel: 'First Name',
    });
    const emailInput = createFakeElement({
      tagName: 'input',
      type: 'email',
      name: 'email',
      ariaLabel: 'Email',
    });
    const linkedinInput = createFakeElement({
      tagName: 'input',
      type: 'url',
      name: 'urls[LinkedIn]',
      placeholder: 'LinkedIn URL',
    });
    const whyTextarea = createFakeElement({
      tagName: 'textarea',
      name: 'why_company',
      ariaLabel: 'Why do you want to join Trois?',
    });
    const sponsorSelect = createFakeElement({
      tagName: 'select',
      name: 'visa_sponsorship',
      ariaLabel: 'Will you now or in the future require visa sponsorship?',
      options: [
        { value: '', textContent: 'Select...' },
        { value: 'yes', textContent: 'Yes' },
        { value: 'no', textContent: 'No' },
      ],
    });

    const fakeDoc = {
      location: { href: 'https://boards.greenhouse.io/trois/jobs/1' },
      defaultView: null,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: (selector: string) => {
        if (selector === 'input[type="file"]') return [fileInput];
        if (selector === 'input') return [fileInput, firstNameInput, emailInput, linkedinInput];
        if (selector === 'textarea') return [whyTextarea];
        if (selector === 'select') return [sponsorSelect];
        return [];
      },
    } as unknown as Document;

    const payload: AutofillFieldPayload = {
      fullName: 'Priya Nair',
      firstName: 'Priya',
      lastName: 'Nair',
      email: 'priya@example.com',
      phone: '+91 9999999999',
      location: 'Kochi, India',
      linkedin: 'https://linkedin.com/in/priya',
      github: 'https://github.com/priya',
      portfolio: '',
      workAuthorization: 'Authorized (Citizen)',
      noticePeriodDays: 30,
      whyCompanyAnswer: 'Built Spring Boot payment APIs aligned with Trois.',
      coverLetterText: 'Dear Hiring Team...',
      cvPdfBase64: btoa('%PDF-1.4 fake-pdf'),
      cvPdfFilename: 'cv-priya-nair-trois.pdf',
    };

    const result = autofillFormInDocument(fakeDoc, payload);

    expect(result.filledCount).toBe(6);
    expect(result.attachedFiles).toEqual(['cv-priya-nair-trois.pdf']);
    expect(firstNameInput.value).toBe('Priya');
    expect(emailInput.value).toBe('priya@example.com');
    expect(linkedinInput.value).toBe('https://linkedin.com/in/priya');
    expect(whyTextarea.value).toBe('Built Spring Boot payment APIs aligned with Trois.');
    expect(sponsorSelect.value).toBe('no');
    expect((fileInput.files as File[])[0]?.name).toBe('cv-priya-nair-trois.pdf');
    expect(firstNameInput.events).toContain('input');
    expect(firstNameInput.events).toContain('change');
  });
});
