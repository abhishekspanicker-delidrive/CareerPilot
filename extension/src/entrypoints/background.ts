import { backendClient } from '../lib/backend-client';
import { sendTabMessage, type ExtensionMessage, type MessageResponseMap } from '../lib/messaging';
import { storage } from '../lib/storage';
import type { AutofillFieldPayload, AutofillResult } from '../types/autopilot';

async function extractJdFromTabWithFallback(
  tabId: number,
): Promise<MessageResponseMap['EXTRACT_JD_FROM_TAB']> {
  const sendToTopFrame = () =>
    sendTabMessage<'EXTRACT_JD_FROM_TAB'>(
      tabId,
      { type: 'EXTRACT_JD_FROM_TAB', tabId },
      { frameId: 0 },
    );

  try {
    return await sendToTopFrame();
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ['/content-scripts/content.js'],
      });
      return await sendToTopFrame();
    } catch (injectErr) {
      const msg = injectErr instanceof Error ? injectErr.message : String(injectErr);
      return {
        ok: false,
        error: `Could not read this page (${msg}). Click the CareerPilot toolbar icon on this tab to grant temporary access, or paste the JD manually.`,
      };
    }
  }
}

async function autofillTabAcrossFrames(
  tabId: number,
  payload: AutofillFieldPayload,
): Promise<MessageResponseMap['AUTOFILL_FORM_IN_TAB']> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['/content-scripts/content.js'],
    });

    const injections = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (data: AutofillFieldPayload) => {
        const fn = (
          window as Window & {
            __careerpilotAutofill?: (p: AutofillFieldPayload) => AutofillResult;
          }
        ).__careerpilotAutofill;
        return fn ? fn(data) : null;
      },
      args: [payload],
    });

    const merged: AutofillResult = {
      filledCount: 0,
      attachedFiles: [],
      filledFields: [],
      skippedFields: [],
      warnings: [],
      frameUrl: '',
    };

    for (const entry of injections) {
      const res = entry.result as AutofillResult | null | undefined;
      if (!res) continue;
      merged.filledCount += res.filledCount;
      merged.filledFields.push(...res.filledFields);
      merged.attachedFiles.push(...res.attachedFiles);
      merged.skippedFields.push(...res.skippedFields);
      merged.warnings.push(...res.warnings);
      if (!merged.frameUrl && res.filledCount > 0) {
        merged.frameUrl = res.frameUrl;
      }
    }

    merged.attachedFiles = Array.from(new Set(merged.attachedFiles));
    merged.skippedFields = Array.from(new Set(merged.skippedFields));
    merged.warnings = Array.from(new Set(merged.warnings));

    return { ok: true, result: merged };
  } catch (err) {
    try {
      return await sendTabMessage<'AUTOFILL_FORM_IN_TAB'>(tabId, {
        type: 'AUTOFILL_FORM_IN_TAB',
        tabId,
        payload,
      });
    } catch {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        error: `Could not autofill this page (${msg}). Make sure the application form tab is active and click the CareerPilot icon if needed.`,
      };
    }
  }
}

export default defineBackground(() => {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {
    // Ignore on browsers/versions that do not support setPanelBehavior
  });

  chrome.runtime.onMessage.addListener(
    (message: ExtensionMessage, _sender, sendResponse) => {
      if (message.type === 'GET_ACTIVE_TAB') {
        chrome.tabs
          .query({ active: true, currentWindow: true })
          .then(([tab]) => {
            if (!tab?.id) {
              sendResponse({ ok: false, error: 'No active tab found.' });
              return;
            }
            sendResponse({
              ok: true,
              tab: {
                tabId: tab.id,
                url: tab.url ?? '',
                title: tab.title ?? 'Untitled tab',
              },
            });
          })
          .catch((err) => {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        return true;
      }

      if (message.type === 'EXTRACT_JD_FROM_TAB') {
        extractJdFromTabWithFallback(message.tabId)
          .then((res) => sendResponse(res))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'AUTOFILL_FORM_IN_TAB') {
        autofillTabAcrossFrames(message.tabId, message.payload)
          .then((res) => sendResponse(res))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'CHECK_BACKEND_STATUS') {
        storage
          .getBackendSettings()
          .then(async (settings) => {
            const [health, quota] = await Promise.all([
              backendClient.checkHealth(settings.backendUrl),
              backendClient.getQuota(settings.backendUrl),
            ]);
            sendResponse({ ok: true, health, quota });
          })
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      return false;
    },
  );
});
