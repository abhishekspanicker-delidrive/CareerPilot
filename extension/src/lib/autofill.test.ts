import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutofillFieldPayload } from '../types/autopilot';
import {
  advanceApplicationStep,
  autofillFormInDocument,
  clickApplyTriggerInDocument,
  confirmSubmitApplication,
  detectJobUnavailableReason,
  enrichPayloadWithProfile,
  ensureUploadedResumeSelected,
  inspectApplicationStep,
} from './autofill';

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
    name: opts.name ?? '',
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

  it('clicks Apply trigger, inspects multi-step Next/Submit, and submits only on confirmSubmitApplication', () => {
    let applyClicked = false;
    let nextClicked = false;
    let submitClicked = false;

    const applyBtn = {
      tagName: 'BUTTON',
      disabled: false,
      classList: { contains: (c: string) => c === 'jobs-apply-button' },
      getAttribute: () => 'Easy Apply',
      hasAttribute: () => false,
      textContent: 'Easy Apply',
      click: () => {
        applyClicked = true;
      },
    };
    const fakeApplyDoc = {
      defaultView: null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel.includes('button') ? [applyBtn] : []),
    } as unknown as Document;

    const applyRes = clickApplyTriggerInDocument(fakeApplyDoc);
    expect(applyRes.clicked).toBe(true);
    expect(applyRes.kind).toBe('easy_apply');
    expect(applyClicked).toBe(true);

    const nextBtn = {
      tagName: 'BUTTON',
      disabled: false,
      getAttribute: () => 'Next',
      hasAttribute: () => false,
      textContent: 'Next',
      click: () => {
        nextClicked = true;
      },
    };
    const submitBtn = {
      tagName: 'BUTTON',
      disabled: false,
      getAttribute: () => 'Submit application',
      hasAttribute: () => false,
      textContent: 'Submit application',
      click: () => {
        submitClicked = true;
      },
    };
    const requiredEmptyInput = {
      tagName: 'INPUT',
      type: 'text',
      name: 'years_java',
      value: '',
      disabled: false,
      getAttribute: (k: string) => (k === 'aria-label' ? 'Years of Java' : null),
      hasAttribute: (k: string) => k === 'required',
      closest: () => null,
    };

    const modalQuery = (sel: string) => {
      if (sel.includes('button')) return [nextBtn, submitBtn];
      if (sel.includes('input, textarea, select')) return [requiredEmptyInput];
      return [];
    };
    const dialogEl = {
      hasAttribute: () => false,
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: modalQuery,
    };
    const modalDoc = {
      defaultView: null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('[role="dialog"]')) return [dialogEl];
        return modalQuery(sel);
      },
    } as unknown as Document;

    const step = inspectApplicationStep(modalDoc);
    expect(step.hasOpenForm).toBe(true);
    expect(step.nextButtonLabel).toBe('Next');
    expect(step.submitButtonLabel).toBe('Submit application');
    expect(step.unfilledRequired).toEqual(['Years of Java']);
    expect(submitClicked).toBe(false);

    const adv = advanceApplicationStep(modalDoc);
    expect(adv.advanced).toBe(true);
    expect(nextClicked).toBe(true);
    expect(submitClicked).toBe(false);

    const sub = confirmSubmitApplication(modalDoc);
    expect(sub.submitted).toBe(true);
    expect(submitClicked).toBe(true);
  });

  it('ignores hidden background recaptcha badge/iframe and catches visible modal captcha', () => {
    const hiddenBadgeIframe = {
      closest: (sel: string) => (sel === '.grecaptcha-badge' ? {} : null),
      hasAttribute: () => false,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 256, height: 60 }),
    };
    const nextBtn = {
      tagName: 'BUTTON',
      disabled: false,
      getAttribute: () => 'Review',
      hasAttribute: () => false,
      textContent: 'Review',
    };
    const dialogEl = {
      hasAttribute: () => false,
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('button')) return [nextBtn];
        return [];
      },
    };
    const docWithHiddenBadge = {
      defaultView: null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('[role="dialog"]')) return [dialogEl];
        if (sel.includes('bframe')) return [hiddenBadgeIframe];
        return [];
      },
    } as unknown as Document;

    const cleanStep = inspectApplicationStep(docWithHiddenBadge);
    expect(cleanStep.hasCaptcha).toBe(false);
    expect(cleanStep.reviewButtonLabel).toBe('Review');

    const visibleChallenge = {
      closest: () => null,
      hasAttribute: () => false,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 320, height: 400 }),
    };
    const dialogWithCaptcha = {
      hasAttribute: () => false,
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('.g-recaptcha')) return [visibleChallenge];
        if (sel === 'input, textarea, select, button') return [nextBtn];
        return [];
      },
    };
    const docWithRealCaptcha = {
      defaultView: null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('[role="dialog"]')) return [dialogWithCaptcha];
        return [];
      },
    } as unknown as Document;

    expect(inspectApplicationStep(docWithRealCaptcha).hasCaptcha).toBe(true);
  });

  it('detects closed job postings and already-applied banners', () => {
    const closedDoc = {
      defaultView: null,
      querySelector: (sel: string) =>
        sel.includes('jobs-details-top-card')
          ? { textContent: 'Software Engineer · Infor · No longer accepting applications' }
          : null,
      querySelectorAll: () => [],
    } as unknown as Document;

    const closedRes = detectJobUnavailableReason(closedDoc);
    expect(closedRes?.kind).toBe('closed');

    const appliedBadge = {
      textContent: 'Applied 2 hours ago',
      hasAttribute: () => false,
      getAttribute: () => null,
    };
    const appliedDoc = {
      defaultView: null,
      querySelector: () => ({ textContent: 'Software Engineer · Open' }),
      querySelectorAll: (sel: string) =>
        sel.includes('jobs-s-apply__application-link') ? [appliedBadge] : [],
    } as unknown as Document;

    const appliedRes = detectJobUnavailableReason(appliedDoc);
    expect(appliedRes?.kind).toBe('already_applied');
  });

  it('ignores empty toast dialogs and detects asterisk-required radio groups in Easy Apply modal', () => {
    const emptyToastDialog = {
      hasAttribute: () => false,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 0, height: 0 }),
      querySelectorAll: () => [],
    };
    const radioOpt = {
      tagName: 'INPUT',
      type: 'radio',
      name: 'commute_q',
      value: 'Yes',
      checked: false,
      disabled: false,
      hasAttribute: () => false,
      getAttribute: () => null,
      closest: () => ({
        hasAttribute: () => false,
        getAttribute: () => null,
        querySelector: () => ({
          textContent: "Are you comfortable commuting to this job's location?*",
        }),
      }),
    };
    const reviewBtn = {
      tagName: 'BUTTON',
      disabled: false,
      getAttribute: () => 'Review',
      hasAttribute: () => false,
      textContent: 'Review',
    };
    const realModal = {
      hasAttribute: () => false,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 560, height: 420 }),
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('button')) return [reviewBtn];
        if (sel.includes('input, textarea, select')) return [radioOpt];
        return [];
      },
    };
    const doc = {
      defaultView: null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('.jobs-easy-apply-modal')) return [emptyToastDialog, realModal];
        return [];
      },
    } as unknown as Document;

    const step = inspectApplicationStep(doc);
    expect(step.hasOpenForm).toBe(true);
    expect(step.reviewButtonLabel).toBe('Review');
    expect(step.unfilledRequired).toEqual([
      "Are you comfortable commuting to this job's location?*",
    ]);
  });

  it('autofills FAQ screening answers (skill years, commuting radio, custom rules) from profile defaults', () => {
    const javaYearsInput = createFakeElement({
      tagName: 'input',
      type: 'text',
      name: 'java_exp',
      ariaLabel: 'How many years of work experience do you have with Java?',
    });
    const commuteYesRadio = {
      ...createFakeElement({
        tagName: 'input',
        type: 'radio',
        name: 'commute_q',
        value: 'Yes',
        ariaLabel: 'Yes',
      }),
      checked: false,
      closest: (sel: string) =>
        sel.includes('fieldset')
          ? {
              querySelector: () => ({
                textContent: "Are you comfortable commuting to this job's location?*",
                contains: () => false,
              }),
            }
          : null,
    };
    const shiftYesRadio = {
      ...createFakeElement({
        tagName: 'input',
        type: 'radio',
        name: 'shift_q',
        value: 'Yes',
        ariaLabel: 'Yes',
      }),
      checked: false,
      closest: (sel: string) =>
        sel.includes('fieldset')
          ? {
              querySelector: () => ({
                textContent: 'Are you open to working night shift if required?*',
                contains: () => false,
              }),
            }
          : null,
    };

    const fakeDoc = {
      location: { href: 'https://www.linkedin.com/jobs/view/123/apply/' },
      defaultView: null,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel === 'input') return [javaYearsInput];
        if (sel === 'input[type="radio"]') return [commuteYesRadio, shiftYesRadio];
        return [];
      },
    } as unknown as Document;

    const basePayload: AutofillFieldPayload = {
      fullName: 'Priya Nair',
      firstName: 'Priya',
      lastName: 'Nair',
      email: 'priya@example.com',
      phone: '+91 9999999999',
      location: 'Kochi, India',
      linkedin: '',
      github: '',
      portfolio: '',
      workAuthorization: 'Citizen',
      noticePeriodDays: 30,
      whyCompanyAnswer: '',
      coverLetterText: '',
    };

    const enriched = enrichPayloadWithProfile(basePayload, {
      targetRoles: ['Java Developer'],
      workAuthorization: 'Citizen',
      noticePeriodDays: 30,
      remotePreference: 'any',
      dealbreakers: [],
      bannedAiPhrases: [],
      lockedSections: [],
      screeningDefaults: {
        defaultYearsOfExperience: 2,
        skillYears: { Java: 4 },
        willingToCommute: 'yes',
        customRules: [{ keyword: 'night shift', answer: 'Yes' }],
      },
    });

    const result = autofillFormInDocument(fakeDoc, enriched);
    expect(javaYearsInput.value).toBe('4');
    expect(commuteYesRadio.checked).toBe(true);
    expect(shiftYesRadio.checked).toBe(true);
    expect(result.filledCount).toBe(3);
  });

  it('clicks visible <label for=...> when LinkedIn hides native <input type="radio"> with aria-hidden', () => {
    let labelClicked = false;
    const hiddenNativeRadio = {
      ...createFakeElement({
        tagName: 'input',
        type: 'radio',
        id: 'urn-yes',
        name: 'urn-commute',
        value: 'Yes',
      }),
      checked: false,
      hasAttribute: (k: string) => k === 'aria-hidden',
      getAttribute: (k: string) => (k === 'aria-hidden' ? 'true' : k === 'name' ? 'urn-commute' : null),
      closest: (sel: string) =>
        sel.includes('fieldset')
          ? {
              querySelector: () => ({
                textContent: "Are you comfortable commuting to this job's location?*",
                contains: () => false,
              }),
            }
          : null,
    };
    const visibleLabel = {
      textContent: 'Yes',
      style: {} as Record<string, string>,
      hasAttribute: () => false,
      getAttribute: () => null,
      setAttribute: () => {},
      click: () => {
        labelClicked = true;
        hiddenNativeRadio.checked = true;
      },
    };
    const fakeDoc = {
      location: { href: 'https://www.linkedin.com/jobs/view/123/apply/' },
      defaultView: null,
      getElementById: () => null,
      querySelector: (sel: string) => (sel.includes('urn-yes') ? visibleLabel : null),
      querySelectorAll: (sel: string) => (sel === 'input[type="radio"]' ? [hiddenNativeRadio] : []),
    } as unknown as Document;

    const payload = enrichPayloadWithProfile(
      {
        fullName: 'Priya Nair',
        firstName: 'Priya',
        lastName: 'Nair',
        email: 'priya@example.com',
        phone: '',
        location: '',
        linkedin: '',
        github: '',
        portfolio: '',
        workAuthorization: '',
        noticePeriodDays: null,
        whyCompanyAnswer: '',
        coverLetterText: '',
      },
      {
        targetRoles: [],
        workAuthorization: '',
        remotePreference: 'any',
        dealbreakers: [],
        bannedAiPhrases: [],
        lockedSections: [],
        screeningDefaults: { willingToCommute: 'yes' },
      },
    );

    const res = autofillFormInDocument(fakeDoc, payload);
    expect(labelClicked).toBe(true);
    expect(hiddenNativeRadio.checked).toBe(true);
    expect(res.filledCount).toBe(1);
  });

  it('handles location-aware commuting ("local_only") using targetJobLocation or page DOM', () => {
    function buildCommuteDoc(jobLocationDom?: string) {
      const yesRadio = {
        ...createFakeElement({
          tagName: 'input',
          type: 'radio',
          id: 'c-yes',
          name: 'commute-q',
          value: 'Yes',
        }),
        checked: false,
        closest: (sel: string) =>
          sel.includes('fieldset')
            ? {
                querySelector: () => ({
                  textContent: "Are you comfortable commuting to this job's location?*",
                  contains: () => false,
                }),
              }
            : null,
      };
      const noRadio = {
        ...createFakeElement({
          tagName: 'input',
          type: 'radio',
          id: 'c-no',
          name: 'commute-q',
          value: 'No',
        }),
        checked: false,
        closest: yesRadio.closest,
      };
      const labelYes = {
        textContent: 'Yes',
        style: {} as Record<string, string>,
        hasAttribute: () => false,
        getAttribute: () => null,
        setAttribute: () => {},
      };
      const labelNo = {
        textContent: 'No',
        style: {} as Record<string, string>,
        hasAttribute: () => false,
        getAttribute: () => null,
        setAttribute: () => {},
      };
      const fakeDoc = {
        location: { href: 'https://www.linkedin.com/jobs/view/456/apply/' },
        defaultView: null,
        getElementById: () => null,
        querySelector: (sel: string) => {
          if (sel.includes('c-yes')) return labelYes;
          if (sel.includes('c-no')) return labelNo;
          if (
            jobLocationDom &&
            sel === '.jobs-details-top-card__primary-description-container'
          ) {
            return { textContent: jobLocationDom };
          }
          return null;
        },
        querySelectorAll: (sel: string) =>
          sel === 'input[type="radio"]' ? [yesRadio, noRadio] : [],
      } as unknown as Document;

      return { fakeDoc, yesRadio, noRadio };
    }

    const basePayload: AutofillFieldPayload = {
      fullName: 'Priya Nair',
      firstName: 'Priya',
      lastName: 'Nair',
      email: 'priya@example.com',
      phone: '',
      location: '',
      linkedin: '',
      github: '',
      portfolio: '',
      workAuthorization: '',
      noticePeriodDays: null,
      whyCompanyAnswer: '',
      coverLetterText: '',
    };

    // 1. Within radius (DOM-detected location)
    const within = buildCommuteDoc('Bengaluru, Karnataka, India · 1 hour ago');
    autofillFormInDocument(
      within.fakeDoc,
      enrichPayloadWithProfile(basePayload, {
        targetRoles: [],
        workAuthorization: '',
        remotePreference: 'any',
        dealbreakers: [],
        bannedAiPhrases: [],
        lockedSections: [],
        screeningDefaults: {
          willingToCommute: 'local_only',
          commuteCity: 'Bangalore',
          commuteRadiusKm: 25,
          commuteOutsideAction: '',
        },
      }),
    );
    expect(within.yesRadio.checked).toBe(true);
    expect(within.noRadio.checked).toBe(false);

    // 2. Outside radius with commuteOutsideAction: '' -> pauses without checking
    const outsideAsk = buildCommuteDoc();
    const askRes = autofillFormInDocument(
      outsideAsk.fakeDoc,
      enrichPayloadWithProfile(
        basePayload,
        {
          targetRoles: [],
          workAuthorization: '',
          remotePreference: 'any',
          dealbreakers: [],
          bannedAiPhrases: [],
          lockedSections: [],
          screeningDefaults: {
            willingToCommute: 'local_only',
            commuteCity: 'Pune',
            commuteRadiusKm: 50,
            commuteOutsideAction: '',
          },
        },
        'Mumbai, Maharashtra, India',
      ),
    );
    expect(outsideAsk.yesRadio.checked).toBe(false);
    expect(outsideAsk.noRadio.checked).toBe(false);
    expect(askRes.filledCount).toBe(0);

    // 3. Outside radius with commuteOutsideAction: 'no' -> checks No
    const outsideNo = buildCommuteDoc();
    autofillFormInDocument(
      outsideNo.fakeDoc,
      enrichPayloadWithProfile(
        basePayload,
        {
          targetRoles: [],
          workAuthorization: '',
          remotePreference: 'any',
          dealbreakers: [],
          bannedAiPhrases: [],
          lockedSections: [],
          screeningDefaults: {
            willingToCommute: 'local_only',
            commuteCity: 'Pune',
            commuteRadiusKm: 50,
            commuteOutsideAction: 'no',
          },
        },
        'Mumbai, Maharashtra, India',
      ),
    );
    expect(outsideNo.yesRadio.checked).toBe(false);
    expect(outsideNo.noRadio.checked).toBe(true);

    // 4. Required '*' span does not mask the commute question inside .fb-dash-form-element
    const maskedContainer = {
      querySelector: () => null,
      querySelectorAll: () => [
        { textContent: '*' },
        { textContent: "Are you comfortable commuting to this job's location?*" },
        { textContent: 'Yes' },
      ],
      getAttribute: () => null,
    };
    const starYesRadio = {
      ...createFakeElement({
        tagName: 'input',
        type: 'radio',
        id: 'star-yes',
        name: 'star-commute',
        value: 'Yes',
      }),
      checked: false,
      closest: (sel: string) => (sel.includes('fb-dash-form-element') ? maskedContainer : null),
    };
    const starDoc = {
      location: { href: 'https://www.linkedin.com/jobs/view/789/apply/' },
      defaultView: null,
      getElementById: () => null,
      querySelector: (sel: string) =>
        sel.includes('star-yes') ? { textContent: 'Yes', style: {}, setAttribute: () => {} } : null,
      querySelectorAll: (sel: string) => (sel === 'input[type="radio"]' ? [starYesRadio] : []),
    } as unknown as Document;

    const missingLocRes = autofillFormInDocument(
      starDoc,
      enrichPayloadWithProfile(basePayload, {
        targetRoles: [],
        workAuthorization: '',
        remotePreference: 'any',
        dealbreakers: [],
        bannedAiPhrases: [],
        lockedSections: [],
        screeningDefaults: {
          willingToCommute: 'local_only',
          commuteCity: 'Bengaluru',
          commuteRadiusKm: 25,
        },
      }),
    );
    expect(starYesRadio.checked).toBe(false);
    expect(missingLocRes.warnings.some((w) => w.includes('did not expose the job city'))).toBe(true);

    const starYesRes = autofillFormInDocument(
      starDoc,
      enrichPayloadWithProfile(
        basePayload,
        {
          targetRoles: [],
          workAuthorization: '',
          remotePreference: 'any',
          dealbreakers: [],
          bannedAiPhrases: [],
          lockedSections: [],
          screeningDefaults: {
            willingToCommute: 'local_only',
            commuteCity: 'Bengaluru',
            commuteRadiusKm: 25,
          },
        },
        'Bengaluru, Karnataka, India',
      ),
    );
    expect(starYesRadio.checked).toBe(true);
    expect(starYesRes.filledCount).toBe(1);
  });

  it('prefers selecting the extension-generated CV radio card over pre-selected LinkedIn resumes and uploads when absent', () => {
    vi.stubGlobal('DataTransfer', FakeDataTransfer);

    const oldLinkedInResume = {
      ...createFakeElement({
        tagName: 'input',
        type: 'radio',
        id: 'li-cv-old',
        name: 'resume-choice',
        value: 'old',
      }),
      checked: true,
    };
    const tailoredCardResume = {
      ...createFakeElement({
        tagName: 'input',
        type: 'radio',
        id: 'li-cv-tailored',
        name: 'resume-choice',
        value: 'tailored',
      }),
      checked: false,
    };
    const hiddenFileInput = createFakeElement({
      tagName: 'input',
      type: 'file',
      id: 'jobs-document-upload-file-input-upload-resume-123',
      name: 'file',
    });

    const labelOld = { textContent: 'vishnunarayancv2.pdf', style: {}, setAttribute: () => {} };
    const labelTailored = {
      textContent: 'Vishnu_Narayan_JMR_CV.pdf',
      style: {},
      setAttribute: () => {},
      click: () => {
        oldLinkedInResume.checked = false;
        tailoredCardResume.checked = true;
      },
    };

    // Case 1: Tailored PDF not in LinkedIn list yet -> attaches to <input type="file">
    let uploadedCards: typeof tailoredCardResume[] = [oldLinkedInResume];
    const resumeDoc = {
      location: { href: 'https://www.linkedin.com/jobs/view/4504799027/apply/' },
      defaultView: null,
      getElementById: () => null,
      querySelector: (sel: string) => {
        if (sel.includes('li-cv-old')) return labelOld;
        if (sel.includes('li-cv-tailored')) return labelTailored;
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel === 'input[type="radio"]') return uploadedCards;
        if (sel === 'input[type="file"]') return [hiddenFileInput];
        return [];
      },
    } as unknown as Document;

    const payload: AutofillFieldPayload = {
      fullName: 'Vishnu Narayan',
      firstName: 'Vishnu',
      lastName: 'Narayan',
      email: 'v@example.com',
      phone: '',
      location: '',
      linkedin: '',
      github: '',
      portfolio: '',
      workAuthorization: '',
      noticePeriodDays: null,
      whyCompanyAnswer: '',
      coverLetterText: '',
      cvPdfFilename: 'Vishnu_Narayan_JMR_CV.pdf',
      cvPdfBase64: btoa('%PDF-1.4 mock'),
    };

    const firstPass = autofillFormInDocument(resumeDoc, payload);
    expect(firstPass.attachedFiles).toEqual(['Vishnu_Narayan_JMR_CV.pdf']);
    expect((hiddenFileInput.files as File[])[0]?.name).toBe('Vishnu_Narayan_JMR_CV.pdf');

    // Case 2: LinkedIn finishes async upload & mounts the new card unchecked -> helper selects it
    uploadedCards = [oldLinkedInResume, tailoredCardResume];
    const ensureRes = ensureUploadedResumeSelected(resumeDoc, 'Vishnu_Narayan_JMR_CV.pdf');
    expect(ensureRes).toEqual({
      found: true,
      selected: true,
      hasOtherResumeCards: true,
    });
    expect(tailoredCardResume.checked).toBe(true);
    expect(oldLinkedInResume.checked).toBe(false);
  });

  it('pierces open ShadowRoots for Easy Apply radios and catches unfilled inline errors', () => {
    const shadowYes = {
      ...createFakeElement({
        tagName: 'input',
        type: 'radio',
        id: 'sr-yes',
        name: 'urn:li:commute:1',
        value: 'Yes',
      }),
      checked: false,
      closest: (sel: string) =>
        sel.includes('fieldset')
          ? {
              querySelector: () => ({
                textContent: "Are you comfortable commuting to this job's location?*",
              }),
            }
          : null,
    };
    const shadowLabel = {
      textContent: 'Yes',
      style: {},
      setAttribute: () => {},
      click: () => {
        shadowYes.checked = true;
      },
    };
    const shadowRoot = {
      children: [],
      querySelector: (sel: string) => (sel.includes('sr-yes') ? shadowLabel : null),
      querySelectorAll: (sel: string) => {
        if (sel.includes('input[type="radio"]') || sel === 'input, textarea, select') {
          return [shadowYes];
        }
        if (sel.includes('button')) {
          return [
            {
              tagName: 'BUTTON',
              textContent: 'Review',
              disabled: false,
              style: {},
              hasAttribute: () => false,
              getAttribute: () => null,
            },
          ];
        }
        if (sel.includes('error')) {
          return [{ textContent: 'This field is required', style: {}, hasAttribute: () => false, getAttribute: () => null }];
        }
        return [];
      },
    };
    const shadowHost = {
      shadowRoot,
      children: [],
    };
    const fakeDoc = {
      location: { href: 'https://www.linkedin.com/jobs/view/999/apply/' },
      defaultView: null,
      documentElement: { children: [shadowHost] },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    } as unknown as Document;

    // 1. When Commuting OK is unset ("Ask me"), inspects required radio + inline error and emits diagnostic warning
    const askRes = autofillFormInDocument(
      fakeDoc,
      enrichPayloadWithProfile(
        {
          fullName: 'Priya Nair',
          firstName: 'Priya',
          lastName: 'Nair',
          email: 'priya@example.com',
          phone: '',
          location: '',
          linkedin: '',
          github: '',
          portfolio: '',
          workAuthorization: '',
          noticePeriodDays: null,
          whyCompanyAnswer: '',
          coverLetterText: '',
        },
        {
          targetRoles: [],
          workAuthorization: '',
          remotePreference: 'any',
          dealbreakers: [],
          bannedAiPhrases: [],
          lockedSections: [],
          screeningDefaults: { willingToCommute: '' },
        },
      ),
    );
    expect(shadowYes.checked).toBe(false);
    expect(askRes.warnings.some((w) => w.includes('Commuting OK?'))).toBe(true);

    const stepBefore = inspectApplicationStep(fakeDoc);
    expect(stepBefore.unfilledRequired.some((u) => u.includes('commuting'))).toBe(true);
    expect(stepBefore.unfilledRequired.some((u) => u.includes('This field is required'))).toBe(true);

    // 2. When Commuting OK matches, clicks shadow radio cleanly
    autofillFormInDocument(
      fakeDoc,
      enrichPayloadWithProfile(
        {
          fullName: 'Priya Nair',
          firstName: 'Priya',
          lastName: 'Nair',
          email: 'priya@example.com',
          phone: '',
          location: '',
          linkedin: '',
          github: '',
          portfolio: '',
          workAuthorization: '',
          noticePeriodDays: null,
          whyCompanyAnswer: '',
          coverLetterText: '',
        },
        {
          targetRoles: [],
          workAuthorization: '',
          remotePreference: 'any',
          dealbreakers: [],
          bannedAiPhrases: [],
          lockedSections: [],
          screeningDefaults: { willingToCommute: 'yes' },
        },
      ),
    );
    expect(shadowYes.checked).toBe(true);
  });
});
