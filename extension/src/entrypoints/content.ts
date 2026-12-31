import {
  advanceApplicationStep,
  autofillFormInDocument,
  clickApplyTriggerInDocument,
  confirmSubmitApplication,
  detectJobLocationInDocument,
  detectJobUnavailableReason,
  ensureUploadedResumeSelected,
  hasFillableFormElements,
  inspectApplicationStep,
} from '../lib/autofill';
import { extractJdFromDocument } from '../lib/jd-dom-extractor';
import type { ExtensionMessage, SearchScanResult } from '../lib/messaging';
import {
  detectAuthOrCaptchaWall,
  extractSearchLinksFromDocument,
  findLinkedInClickableCards,
} from '../lib/portal-scanner';
import type {
  ApplicationStepInfo,
  AutofillFieldPayload,
  AutofillResult,
} from '../types/autopilot';

declare global {
  interface Window {
    __careerpilotContentRegistered?: boolean;
    __careerpilotAutofill?: (payload: AutofillFieldPayload) => AutofillResult;
    __careerpilotScanSearch?: () => SearchScanResult;
    __careerpilotGetCardCount?: () => number;
    __careerpilotClickCardAt?: (index: number) => {
      clicked: boolean;
      totalCards: number;
      label: string;
    };
    __careerpilotClickApply?: () => ReturnType<typeof clickApplyTriggerInDocument>;
    __careerpilotCheckUnavailable?: () => ReturnType<typeof detectJobUnavailableReason>;
    __careerpilotInspectStep?: () => ApplicationStepInfo;
    __careerpilotAdvanceStep?: () => ReturnType<typeof advanceApplicationStep>;
    __careerpilotConfirmSubmit?: () => ReturnType<typeof confirmSubmitApplication>;
    __careerpilotExtractLocation?: () => string;
    __careerpilotEnsureResumeSelected?: (
      filename: string,
    ) => ReturnType<typeof ensureUploadedResumeSelected>;
  }
}

export default defineContentScript({
  matches: [
    '*://*.linkedin.com/*',
    '*://*.greenhouse.io/*',
    '*://*.lever.co/*',
    '*://*.ashbyhq.com/*',
    '*://*.myworkdayjobs.com/*',
    '*://*.naukri.com/*',
  ],
  allFrames: true,
  main() {
    window.__careerpilotAutofill = (payload: AutofillFieldPayload) =>
      autofillFormInDocument(document, payload);
    window.__careerpilotScanSearch = () => ({
      authIssue: detectAuthOrCaptchaWall(document, window.location.href),
      links: extractSearchLinksFromDocument(document, window.location.href),
    });
    window.__careerpilotGetCardCount = () => findLinkedInClickableCards(document).length;
    window.__careerpilotClickCardAt = (index: number) => {
      const cards = findLinkedInClickableCards(document);
      const card = cards[index];
      if (!card) {
        return { clicked: false, totalCards: cards.length, label: '' };
      }
      card.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
      const target =
        (card.querySelector('a, [role="button"], button') as HTMLElement | null) ?? card;
      target.click();
      const label = (card.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      return { clicked: true, totalCards: cards.length, label };
    };
    window.__careerpilotClickApply = () => clickApplyTriggerInDocument(document);
    window.__careerpilotCheckUnavailable = () => detectJobUnavailableReason(document);
    window.__careerpilotInspectStep = () => inspectApplicationStep(document);
    window.__careerpilotAdvanceStep = () => advanceApplicationStep(document);
    window.__careerpilotConfirmSubmit = () => confirmSubmitApplication(document);
    window.__careerpilotExtractLocation = () => detectJobLocationInDocument(document);
    window.__careerpilotEnsureResumeSelected = (filename: string) =>
      ensureUploadedResumeSelected(document, filename);

    if (window.__careerpilotContentRegistered) return;
    window.__careerpilotContentRegistered = true;

    chrome.runtime.onMessage.addListener(
      (message: ExtensionMessage, _sender, sendResponse) => {
        if (message.type === 'PING_CONTENT') {
          sendResponse({
            ok: true,
            url: window.location.href,
            title: document.title,
          });
          return false;
        }

        if (message.type === 'EXTRACT_JD_FROM_TAB') {
          if (window !== window.top) {
            return false;
          }
          try {
            const extraction = extractJdFromDocument(document, window.location.href);
            sendResponse({ ok: true, extraction });
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
          return false;
        }

        if (message.type === 'AUTOFILL_FORM_IN_TAB') {
          if (window !== window.top && !hasFillableFormElements(document)) {
            return false;
          }
          try {
            const result = autofillFormInDocument(document, message.payload);
            sendResponse({ ok: true, result });
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
          return false;
        }

        return false;
      },
    );
  },
});
