import { autofillFormInDocument, hasFillableFormElements } from '../lib/autofill';
import { extractJdFromDocument } from '../lib/jd-dom-extractor';
import type { ExtensionMessage } from '../lib/messaging';
import type { AutofillFieldPayload, AutofillResult } from '../types/autopilot';

declare global {
  interface Window {
    __careerpilotContentRegistered?: boolean;
    __careerpilotAutofill?: (payload: AutofillFieldPayload) => AutofillResult;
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
