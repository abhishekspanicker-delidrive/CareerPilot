import type { BackendHealth, QuotaStatus } from '../types/ai';
import type {
  ApplyQueueState,
  AutofillFieldPayload,
  AutofillResult,
  DiscoveredJobLink,
  PatrolState,
} from '../types/autopilot';
import type { RawDomExtraction } from './jd-dom-extractor';

export interface ActiveTabSummary {
  tabId: number;
  url: string;
  title: string;
}

export interface SearchScanResult {
  authIssue: string | null;
  links: DiscoveredJobLink[];
}

export type ExtensionMessage =
  | { type: 'GET_ACTIVE_TAB' }
  | { type: 'EXTRACT_JD_FROM_TAB'; tabId: number }
  | { type: 'AUTOFILL_FORM_IN_TAB'; tabId: number; payload: AutofillFieldPayload }
  | { type: 'START_PORTAL_PATROL' }
  | { type: 'STOP_PORTAL_PATROL' }
  | { type: 'UPDATE_PATROL_SCHEDULE'; scheduleMinutes: number }
  | { type: 'OPEN_NEXT_READY_AND_AUTOFILL'; url: string; evaluationId?: string }
  | { type: 'START_APPLY_QUEUE' }
  | { type: 'RESUME_APPLY_QUEUE' }
  | { type: 'CONFIRM_SUBMIT_APPLY'; autoAdvance: boolean }
  | { type: 'MARK_APPLIED_AND_NEXT'; autoAdvance: boolean }
  | { type: 'DISCARD_CURRENT_APPLY'; autoAdvance: boolean }
  | { type: 'SKIP_CURRENT_APPLY' }
  | { type: 'STOP_APPLY_QUEUE' }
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
  START_PORTAL_PATROL:
    | { ok: true; state: PatrolState }
    | { ok: false; error: string };
  STOP_PORTAL_PATROL: { ok: true };
  UPDATE_PATROL_SCHEDULE: { ok: true; scheduleMinutes: number };
  OPEN_NEXT_READY_AND_AUTOFILL:
    | { ok: true; tabId: number; result: AutofillResult }
    | { ok: false; error: string };
  START_APPLY_QUEUE:
    | { ok: true; state: ApplyQueueState }
    | { ok: false; error: string };
  RESUME_APPLY_QUEUE:
    | { ok: true; state: ApplyQueueState }
    | { ok: false; error: string };
  CONFIRM_SUBMIT_APPLY:
    | { ok: true; state: ApplyQueueState }
    | { ok: false; error: string };
  MARK_APPLIED_AND_NEXT:
    | { ok: true; state: ApplyQueueState }
    | { ok: false; error: string };
  DISCARD_CURRENT_APPLY:
    | { ok: true; state: ApplyQueueState }
    | { ok: false; error: string };
  SKIP_CURRENT_APPLY:
    | { ok: true; state: ApplyQueueState }
    | { ok: false; error: string };
  STOP_APPLY_QUEUE: { ok: true };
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
