import type { BackendHealth, QuotaStatus } from '../types/ai';
import type { AutofillFieldPayload, AutofillResult } from '../types/autopilot';
import type { RawDomExtraction } from './jd-dom-extractor';

export interface ActiveTabSummary {
  tabId: number;
  url: string;
  title: string;
}

export type ExtensionMessage =
  | { type: 'GET_ACTIVE_TAB' }
  | { type: 'EXTRACT_JD_FROM_TAB'; tabId: number }
  | { type: 'AUTOFILL_FORM_IN_TAB'; tabId: number; payload: AutofillFieldPayload }
  | { type: 'CHECK_BACKEND_STATUS' }
  | { type: 'PING_CONTENT' };

export type MessageResponseMap = {
  GET_ACTIVE_TAB: { ok: true; tab: ActiveTabSummary } | { ok: false; error: string };
  EXTRACT_JD_FROM_TAB:
    | { ok: true; extraction: RawDomExtraction }
    | { ok: false; error: string };
  AUTOFILL_FORM_IN_TAB:
    | { ok: true; result: AutofillResult }
    | { ok: false; error: string };
  CHECK_BACKEND_STATUS:
    | { ok: true; health: BackendHealth | null; quota: QuotaStatus | null }
    | { ok: false; error: string };
  PING_CONTENT: { ok: true; url: string; title: string };
};

export function sendRuntimeMessage<T extends ExtensionMessage['type']>(
  message: Extract<ExtensionMessage, { type: T }>,
): Promise<MessageResponseMap[T]> {
  return chrome.runtime.sendMessage(message);
}

export function sendTabMessage<T extends ExtensionMessage['type']>(
  tabId: number,
  message: Extract<ExtensionMessage, { type: T }>,
  options?: { frameId?: number },
): Promise<MessageResponseMap[T]> {
  return options?.frameId !== undefined
    ? chrome.tabs.sendMessage(tabId, message, { frameId: options.frameId })
    : chrome.tabs.sendMessage(tabId, message);
}
