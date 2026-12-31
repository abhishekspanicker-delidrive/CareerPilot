import { enrichPayloadWithProfile } from '../lib/autofill';
import { backendClient } from '../lib/backend-client';
import { resolveCityCoordinates } from '../lib/location-commute';
import {
  sendTabMessage,
  type ExtensionMessage,
  type MessageResponseMap,
  type SearchScanResult,
} from '../lib/messaging';
import {
  fetchAtsBoardJds,
  fetchPublicGlobalFeedJds,
  normalizeJobUrl,
  prioritizeJdsByTargetRoles,
} from '../lib/portal-scanner';
import type {
  ApplicationStepInfo,
  ApplyQueueState,
  AutofillFieldPayload,
  AutofillFieldReport,
  AutofillResult,
  PatrolState,
} from '../types/autopilot';
import type { EvaluationResult, ExtractedJD } from '../types/evaluation';
import type { MasterCV, UserProfile } from '../types/profile';
import type { TrackerEntry, TrackerStatus } from '../types/tracker';
import { DEFAULT_APPLY_QUEUE_STATE, storage } from '../lib/storage';

const PATROL_ALARM_NAME = 'careerpilot-portal-patrol';

let patrolRunning = false;
let stopRequested = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTabComplete(
  tabId: number,
  expectedUrl?: string,
  previousUrl?: string,
  timeoutMs = 25_000,
): Promise<string> {
  const normExpected = expectedUrl ? normalizeJobUrl(expectedUrl) : '';
  const normPrev = previousUrl ? normalizeJobUrl(previousUrl) : '';

  const isTargetReady = (url: string, sawLoading: boolean): boolean => {
    if (!url || url.startsWith('about:blank')) return false;
    const normCurrent = normalizeJobUrl(url);
    if (normExpected && normCurrent === normExpected) {
      return sawLoading || normPrev !== normExpected;
    }
    if (sawLoading && (!normPrev || normCurrent !== normPrev)) {
      return true;
    }
    return !expectedUrl;
  };

  return new Promise((resolve) => {
    let settled = false;
    let sawLoading = false;

    const finish = (url: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(poller);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(url);
    };

    const timer = setTimeout(() => {
      chrome.tabs.get(tabId).then(
        (t) => finish(t.url ?? ''),
        () => finish(''),
      );
    }, timeoutMs);

    function onUpdated(updatedId: number, info: { status?: string }, tab: chrome.tabs.Tab) {
      if (updatedId !== tabId || settled) return;
      if (info.status === 'loading') {
        sawLoading = true;
        return;
      }
      if (info.status === 'complete' && isTargetReady(tab.url ?? '', sawLoading)) {
        finish(tab.url ?? '');
      }
    }

    chrome.tabs.onUpdated.addListener(onUpdated);

    const poller = setInterval(() => {
      chrome.tabs.get(tabId).then(
        (t) => {
          if (t.status === 'complete' && isTargetReady(t.url ?? '', sawLoading)) {
            finish(t.url ?? '');
          }
        },
        () => finish(''),
      );
    }, 600);
  });
}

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

async function scanSearchResultsInTab(
  tabId: number,
  scrollStep = false,
): Promise<SearchScanResult> {
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    files: ['/content-scripts/content.js'],
  });
  const res = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    func: (shouldScroll: boolean) => {
      if (shouldScroll) {
        // Scroll any scrollable job list containers (including inside Shadow DOM) to hydrate virtualized cards
        const scrollables: HTMLElement[] = [];
        const walk = (root: Document | ShadowRoot) => {
          for (const el of Array.from(root.querySelectorAll('*')) as HTMLElement[]) {
            if (el.scrollHeight > el.clientHeight + 80) {
              scrollables.push(el);
            }
            if (el.shadowRoot) walk(el.shadowRoot);
          }
        };
        walk(document);
        for (const el of scrollables.slice(0, 12)) {
          el.scrollTop = (el.scrollTop || 0) + 600;
        }
        window.scrollBy(0, 600);
      }
      const fn = (
        window as Window & { __careerpilotScanSearch?: () => SearchScanResult }
      ).__careerpilotScanSearch;
      return fn ? fn() : { authIssue: null, links: [] };
    },
    args: [scrollStep],
  });
  return (res[0]?.result as SearchScanResult | undefined) ?? { authIssue: null, links: [] };
}

async function waitForSearchResultsInTab(
  tabId: number,
  desiredCount: number,
  maxWaitMs = 16_000,
): Promise<SearchScanResult> {
  const deadline = Date.now() + maxWaitMs;
  let bestScan: SearchScanResult = { authIssue: null, links: [] };
  let stableRounds = 0;
  let activatedTab = false;

  while (Date.now() < deadline && !stopRequested) {
    const scan = await scanSearchResultsInTab(tabId, true);
    if (scan.authIssue) {
      return scan;
    }
    if (scan.links.length > bestScan.links.length) {
      bestScan = scan;
      stableRounds = 0;
    } else if (bestScan.links.length > 0) {
      stableRounds += 1;
    }

    // If Chrome throttled rendering in a background tab (<= 1 card found), briefly focus it so SPA hydrates
    if (!activatedTab && bestScan.links.length <= 1 && stableRounds >= 1) {
      activatedTab = true;
      await chrome.tabs.update(tabId, { active: true }).catch(() => {});
      await sleep(1800);
      continue;
    }

    const requiredStableRounds = bestScan.links.length <= 1 ? 3 : 2;
    if (bestScan.links.length >= desiredCount || stableRounds >= requiredStableRounds) {
      return bestScan;
    }
    await sleep(1300);
  }
  return bestScan;
}

async function extractJdWithRetry(
  tabId: number,
  maxWaitMs = 6_000,
): Promise<MessageResponseMap['EXTRACT_JD_FROM_TAB']> {
  const deadline = Date.now() + maxWaitMs;
  let lastRes: MessageResponseMap['EXTRACT_JD_FROM_TAB'] = {
    ok: false,
    error: 'Failed to extract JD.',
  };
  while (Date.now() < deadline && !stopRequested) {
    lastRes = await extractJdFromTabWithFallback(tabId);
    if (lastRes.ok && (lastRes.extraction.jd.rawText || '').trim().length >= 80) {
      return lastRes;
    }
    await sleep(1000);
  }
  return lastRes;
}

async function getClickableCardCountInTab(tabId: number): Promise<number> {
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    files: ['/content-scripts/content.js'],
  });
  const res = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    func: () => {
      const fn = (window as Window & { __careerpilotGetCardCount?: () => number })
        .__careerpilotGetCardCount;
      return fn ? fn() : 0;
    },
  });
  return (res[0]?.result as number | undefined) ?? 0;
}

async function clickCardAtInTab(
  tabId: number,
  index: number,
): Promise<{ clicked: boolean; totalCards: number; label: string }> {
  const res = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    func: (idx: number) => {
      const fn = (
        window as Window & {
          __careerpilotClickCardAt?: (i: number) => {
            clicked: boolean;
            totalCards: number;
            label: string;
          };
        }
      ).__careerpilotClickCardAt;
      return fn ? fn(idx) : { clicked: false, totalCards: 0, label: '' };
    },
    args: [index],
  });
  return (
    (res[0]?.result as { clicked: boolean; totalCards: number; label: string } | undefined) ?? {
      clicked: false,
      totalCards: 0,
      label: '',
    }
  );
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

async function persistAutopilotEvaluation(
  evaluation: EvaluationResult,
  qualified: boolean,
  pdfGenerated: boolean,
): Promise<void> {
  await storage.saveEvaluation(evaluation);
  const currentTracker = await storage.getTrackerEntries();
  const normUrl = normalizeJobUrl(evaluation.jd.url);
  const existingRow = currentTracker.find(
    (t) =>
      t.evaluationId === evaluation.id ||
      (normUrl && t.url && normalizeJobUrl(t.url) === normUrl),
  );
  const initialStatus: TrackerStatus = qualified
    ? 'Ready'
    : evaluation.globalScore < 3.0
      ? 'SKIP'
      : 'Evaluated';
  const nextRow: TrackerEntry = existingRow
    ? {
        ...existingRow,
        evaluationId: evaluation.id,
        score: evaluation.globalScore,
        status:
          qualified && (existingRow.status === 'Evaluated' || existingRow.status === 'SKIP')
            ? 'Ready'
            : existingRow.status,
        pdfReady: existingRow.pdfReady || pdfGenerated,
        company: evaluation.jd.company || existingRow.company,
        role: evaluation.jd.title || existingRow.role,
        updatedAt: new Date().toISOString(),
      }
    : {
        id: `trk-${evaluation.id}`,
        evaluationId: evaluation.id,
        date: new Date().toISOString().slice(0, 10),
        company: evaluation.jd.company || '?',
        role: evaluation.jd.title || 'Role',
        url: evaluation.jd.url,
        platform: evaluation.jd.platform,
        score: evaluation.globalScore,
        status: initialStatus,
        pdfReady: pdfGenerated,
        notes: evaluation.redFlags.length > 0 ? evaluation.redFlags.join('; ') : '',
        updatedAt: new Date().toISOString(),
      };
  await storage.upsertTrackerEntry(nextRow);
}

async function processDiscoveredJd(
  jd: ExtractedJD,
  hiddenBlockCount: number,
  cv: MasterCV,
  profile: UserProfile,
  threshold: number,
  useAi: boolean,
  state: PatrolState,
): Promise<void> {
  const { packet } = await backendClient.prepareAutopilot({
    jd,
    hiddenBlockCount,
    cv,
    profile,
    minScoreThreshold: threshold,
    pageFormat: 'letter',
    maxPages: 1,
    useAi,
  });

  state.scannedCount += 1;
  if (packet.qualified) {
    state.qualifiedCount += 1;
    if (packet.tailoredCv) await storage.saveTailoredCv(packet.tailoredCv);
    if (packet.outreach) await storage.saveOutreachPack(packet.outreach);
  } else {
    state.skippedCount += 1;
  }
  await storage.saveAutofillPayload(packet.evaluation.id, packet.autofillPayload);
  await persistAutopilotEvaluation(
    packet.evaluation,
    packet.qualified,
    Boolean(packet.cvPdf),
  );
}

async function savePatrolProgress(state: PatrolState): Promise<void> {
  await storage.savePatrolState({ ...state });
}

async function runPortalPatrol(trigger: 'manual' | 'scheduled'): Promise<PatrolState> {
  if (patrolRunning) {
    return storage.getPatrolState();
  }
  patrolRunning = true;
  stopRequested = false;

  const state: PatrolState = {
    status: 'running',
    scannedCount: 0,
    qualifiedCount: 0,
    skippedCount: 0,
    duplicateSkippedCount: 0,
    message: trigger === 'scheduled' ? 'Starting scheduled portal patrol...' : 'Starting portal patrol...',
    lastRunAt: new Date().toISOString(),
  };
  await savePatrolProgress(state);

  let patrolTabId: number | null = null;
  let keepTabOpenForAuth = false;

  try {
    const [config, cv, profile, settings, threshold, trackerEntries, evaluations] =
      await Promise.all([
        storage.getPatrolConfig(),
        storage.getMasterCV(),
        storage.getUserProfile(),
        storage.getBackendSettings(),
        storage.getAutopilotThreshold(),
        storage.getTrackerEntries(),
        storage.getEvaluations(),
      ]);

    if (!cv || (!cv.fullName.trim() && !cv.rawText?.trim())) {
      state.status = 'error';
      state.message = 'Master CV is required before running Portal Patrol.';
      await savePatrolProgress(state);
      return state;
    }

    const enabledSources = config.sources.filter((s) => s.enabled && s.target.trim());
    if (enabledSources.length === 0) {
      state.status = 'error';
      state.message = 'Add at least one enabled portal URL or ATS company board first.';
      await savePatrolProgress(state);
      return state;
    }

    const health = await backendClient.checkHealth(settings.backendUrl);
    if (!health) {
      state.status = 'error';
      state.message = 'Java backend is offline. Start Spring Boot on port 8080 to run patrol.';
      await savePatrolProgress(state);
      return state;
    }

    const seenUrls = new Set<string>();
    for (const row of trackerEntries) {
      if (row.url) seenUrls.add(normalizeJobUrl(row.url));
    }
    for (const ev of evaluations) {
      if (ev.jd?.url) seenUrls.add(normalizeJobUrl(ev.jd.url));
    }

    const maxPerSource = Math.max(1, Math.min(25, config.maxJobsPerSource || 8));
    const delayMs = Math.max(1500, config.delayMs || 3500);
    const usingByok = Boolean(settings.useByok && settings.byokApiKey.trim());
    const effectiveUseAi = Boolean(config.useAi && (health.aiConfigured || usingByok));
    const emptyPortals: string[] = [];

    for (const source of enabledSources) {
      if (stopRequested) break;
      state.currentPortal = source.label || source.kind;
      state.message = `Scanning ${state.currentPortal}...`;
      await savePatrolProgress(state);

      if (
        source.kind === 'public_feeds_api' ||
        source.kind === 'greenhouse_api' ||
        source.kind === 'lever_api' ||
        source.kind === 'ashby_api'
      ) {
        const boardJds =
          source.kind === 'public_feeds_api'
            ? await fetchPublicGlobalFeedJds(source.target)
            : await fetchAtsBoardJds(source.kind, source.target, source.label);
        const prioritized = prioritizeJdsByTargetRoles(boardJds, profile.targetRoles ?? []);
        let processed = 0;

        for (const jd of prioritized) {
          if (stopRequested || processed >= maxPerSource) break;
          const norm = normalizeJobUrl(jd.url);
          if (norm && seenUrls.has(norm)) {
            state.duplicateSkippedCount += 1;
            continue;
          }
          if (norm) seenUrls.add(norm);
          processed += 1;
          state.message = `${state.currentPortal}: evaluating ${jd.title} (${processed}/${maxPerSource})...`;
          await savePatrolProgress(state);

          await processDiscoveredJd(jd, 0, cv, profile, threshold, effectiveUseAi, state);
          await savePatrolProgress(state);
        }
        continue;
      }

      // Tab-based patrol (LinkedIn / Naukri)
      let prevTabUrl = '';
      if (patrolTabId === null) {
        const created = await chrome.tabs.create({ url: source.target, active: true });
        if (!created.id) {
          throw new Error('Could not open a browser tab for portal patrol.');
        }
        patrolTabId = created.id;
      } else {
        const existingTab = await chrome.tabs.get(patrolTabId).catch(() => null);
        prevTabUrl = existingTab?.url ?? '';
        await chrome.tabs.update(patrolTabId, { url: source.target, active: true });
      }

      const loadedUrl = await waitForTabComplete(patrolTabId, source.target, prevTabUrl);
      await sleep(2500);

      const scan = await waitForSearchResultsInTab(patrolTabId, maxPerSource);
      if (scan.authIssue) {
        state.status = 'paused_auth';
        state.pausedTabUrl = loadedUrl || source.target;
        state.message = `${state.currentPortal}: ${scan.authIssue}`;
        keepTabOpenForAuth = true;
        await chrome.tabs.update(patrolTabId, { active: true });
        await savePatrolProgress(state);
        return state;
      }

      if (scan.links.length <= 1 && /linkedin\.com\/jobs\/view\//i.test(source.target)) {
        keepTabOpenForAuth = true;
        state.status = 'error';
        state.pausedTabUrl = loadedUrl || source.target;
        state.message = `${state.currentPortal}: saved URL is a single job posting (/jobs/view/), not a search URL (/jobs/search/?...). Remove it and add a LinkedIn Search instead.`;
        await savePatrolProgress(state);
        return state;
      }

      if (scan.links.length <= 1 && source.kind === 'linkedin') {
        const cardCount = await getClickableCardCountInTab(patrolTabId);
        if (cardCount >= 2) {
          keepTabOpenForAuth = false;
          state.pausedTabUrl = undefined;
          let processed = 0;
          let lastSignature = '';
          const seenSplitKeys = new Set<string>();
          const totalToVisit = Math.min(cardCount, maxPerSource + 5);

          for (let cardIdx = 0; cardIdx < totalToVisit && processed < maxPerSource; cardIdx += 1) {
            if (stopRequested) break;
            const clickRes = await clickCardAtInTab(patrolTabId, cardIdx);
            if (!clickRes.clicked) break;

            state.message = `${state.currentPortal}: reading card ${cardIdx + 1}/${totalToVisit}...`;
            await savePatrolProgress(state);

            // Wait for the right-hand detail pane / URL to update after clicking the card
            let extracted: MessageResponseMap['EXTRACT_JD_FROM_TAB'] | null = null;
            const waitDeadline = Date.now() + 4500;
            while (Date.now() < waitDeadline && !stopRequested) {
              await sleep(1000);
              const attempt = await extractJdFromTabWithFallback(patrolTabId);
              if (!attempt.ok) continue;
              const jdTry = attempt.extraction.jd;
              const sig = `${jdTry.title}|${jdTry.company}|${(jdTry.rawText || '').slice(0, 80)}`;
              if ((jdTry.rawText || '').trim().length >= 80 && (cardIdx === 0 || sig !== lastSignature)) {
                extracted = attempt;
                lastSignature = sig;
                break;
              }
            }

            if (!extracted || !extracted.ok) continue;
            const rawJd = extracted.extraction.jd;
            const canonicalUrl = normalizeJobUrl(rawJd.url) || rawJd.url;
            const titleKey = `${rawJd.title.toLowerCase().trim()}|${rawJd.company.toLowerCase().trim()}`;

            if (
              (canonicalUrl && seenUrls.has(canonicalUrl)) ||
              seenSplitKeys.has(titleKey)
            ) {
              state.duplicateSkippedCount += 1;
              await savePatrolProgress(state);
              continue;
            }
            if (canonicalUrl) seenUrls.add(canonicalUrl);
            seenSplitKeys.add(titleKey);
            processed += 1;

            const normalizedJd: ExtractedJD = {
              ...rawJd,
              url: canonicalUrl || rawJd.url,
            };
            await processDiscoveredJd(
              normalizedJd,
              extracted.extraction.hiddenBlockCount,
              cv,
              profile,
              threshold,
              effectiveUseAi,
              state,
            );
            await savePatrolProgress(state);
            await sleep(Math.max(1000, delayMs - 1000));
          }
          continue;
        }
      }

      if (scan.links.length === 0) {
        emptyPortals.push(state.currentPortal);
        keepTabOpenForAuth = true;
        state.pausedTabUrl = loadedUrl || source.target;
        state.message = `${state.currentPortal}: 0 job links found on ${loadedUrl || source.target}. Tab left open so you can check login/filters.`;
        await savePatrolProgress(state);
        continue;
      }

      if (scan.links.length === 1) {
        keepTabOpenForAuth = true;
        state.pausedTabUrl = loadedUrl || source.target;
      }

      const unseenLinks = scan.links.filter((link) => {
        const norm = normalizeJobUrl(link.url);
        if (!norm) return false;
        if (seenUrls.has(norm)) {
          state.duplicateSkippedCount += 1;
          return false;
        }
        return true;
      });

      const batch = unseenLinks.slice(0, maxPerSource);
      state.message = `${state.currentPortal}: found ${scan.links.length} link(s), ${batch.length} new to check...`;
      await savePatrolProgress(state);
      let currentTabUrl = loadedUrl || source.target;
      for (let i = 0; i < batch.length; i += 1) {
        if (stopRequested) break;
        const link = batch[i];
        if (!link) continue;
        seenUrls.add(normalizeJobUrl(link.url));

        state.message = `${state.currentPortal}: checking ${link.title || 'job'} (${i + 1}/${batch.length})...`;
        await savePatrolProgress(state);

        await chrome.tabs.update(patrolTabId, { url: link.url });
        const jobUrl = await waitForTabComplete(patrolTabId, link.url, currentTabUrl);
        currentTabUrl = jobUrl || link.url;
        await sleep(delayMs);

        const jobScan = await scanSearchResultsInTab(patrolTabId, false);
        if (jobScan.authIssue) {
          state.status = 'paused_auth';
          state.pausedTabUrl = currentTabUrl;
          state.message = `${state.currentPortal}: ${jobScan.authIssue}`;
          keepTabOpenForAuth = true;
          await chrome.tabs.update(patrolTabId, { active: true });
          await savePatrolProgress(state);
          return state;
        }

        const extracted = await extractJdWithRetry(patrolTabId);
        if (!extracted.ok) continue;
        if ((extracted.extraction.jd.rawText || '').trim().length < 60) continue;

        await processDiscoveredJd(
          extracted.extraction.jd,
          extracted.extraction.hiddenBlockCount,
          cv,
          profile,
          threshold,
          effectiveUseAi,
          state,
        );
        await savePatrolProgress(state);
      }
    }

    state.status = stopRequested ? 'stopped' : 'completed';
    state.currentPortal = undefined;
    state.message = stopRequested
      ? `Patrol stopped (${state.qualifiedCount} Ready, ${state.skippedCount} below threshold).`
      : state.scannedCount === 0 && state.duplicateSkippedCount === 0 && emptyPortals.length > 0
        ? `0 job links found on ${emptyPortals.join(', ')}. Left tab open so you can check login or search filters.`
        : state.pausedTabUrl && state.scannedCount <= 1 && state.duplicateSkippedCount <= 1
          ? `Found only 1 job link on ${state.pausedTabUrl} (${state.scannedCount} scanned · ${state.duplicateSkippedCount} already tracked). Tab left open so you can inspect the search page.`
          : `Patrol done: ${state.scannedCount} scanned · ${state.qualifiedCount} Ready · ${state.skippedCount} skipped · ${state.duplicateSkippedCount} already tracked.`;
    await savePatrolProgress(state);
    return state;
  } catch (err) {
    state.status = 'error';
    state.message = err instanceof Error ? err.message : String(err);
    await savePatrolProgress(state);
    return state;
  } finally {
    if (patrolTabId !== null && !keepTabOpenForAuth) {
      await chrome.tabs.remove(patrolTabId).catch(() => {});
    }
    patrolRunning = false;
    stopRequested = false;
  }
}

async function syncPatrolAlarm(scheduleMinutes: number): Promise<void> {
  if (!chrome.alarms) return;
  await chrome.alarms.clear(PATROL_ALARM_NAME);
  if (scheduleMinutes >= 1) {
    chrome.alarms.create(PATROL_ALARM_NAME, { periodInMinutes: scheduleMinutes });
  }
}

function buildFallbackPayload(cv: MasterCV, profile: UserProfile): AutofillFieldPayload {
  const fullName = (cv.fullName || '').trim();
  const parts = fullName ? fullName.split(/\s+/) : [];
  return {
    fullName,
    firstName: parts[0] ?? '',
    lastName: parts.length > 1 ? parts.slice(1).join(' ') : '',
    email: cv.email || '',
    phone: cv.phone || '',
    location: cv.location || '',
    linkedin: cv.links?.linkedin || '',
    github: cv.links?.github || '',
    portfolio: cv.links?.portfolio || '',
    workAuthorization: profile.workAuthorization || '',
    noticePeriodDays: profile.noticePeriodDays ?? null,
    whyCompanyAnswer: '',
    coverLetterText: '',
  };
}

async function resolveAutofillPayload(
  evaluationId?: string,
): Promise<{ payload: AutofillFieldPayload } | { error: string }> {
  const [cv, profile, payloads, tailoredMap, outreachMap, evaluations, settings] =
    await Promise.all([
      storage.getMasterCV(),
      storage.getUserProfile(),
      storage.getAutofillPayloads(),
      storage.getTailoredCvs(),
      storage.getOutreachPacks(),
      storage.getEvaluations(),
      storage.getBackendSettings(),
    ]);

  if (!cv) {
    return { error: 'Set up your Master CV in Profile first.' };
  }

  const ev = evaluationId ? evaluations.find((e) => e.id === evaluationId) ?? null : null;
  let tailoredCv = evaluationId ? tailoredMap[evaluationId] ?? null : null;
  let payload: AutofillFieldPayload | null = evaluationId ? payloads[evaluationId] ?? null : null;
  if (!payload || (!payload.cvPdfBase64 && ev)) {
    const health = await backendClient.checkHealth(settings.backendUrl);
    if (health) {
      if (!tailoredCv && ev) {
        try {
          const tailoredRes = await backendClient.tailorCv({
            cv,
            evaluation: ev,
            profile,
            useAi: false,
          });
          tailoredCv = tailoredRes.tailoredCv;
          await storage.saveTailoredCv(tailoredCv);
        } catch {
          // Proceed even if auto-tailoring fails; backend answers will still build basic fields.
        }
      }
      payload = await backendClient.getAutopilotAnswers({
        cv,
        profile,
        evaluation: ev,
        tailoredCv,
        outreach: evaluationId ? outreachMap[evaluationId] ?? null : null,
        pageFormat: 'letter',
        maxPages: 1,
      });
      if (evaluationId) {
        await storage.saveAutofillPayload(evaluationId, payload);
      }
    } else if (!payload) {
      payload = buildFallbackPayload(cv, profile);
    }
  }
  return { payload: enrichPayloadWithProfile(payload, profile, inferJobLocation(ev)) };
}

function inferJobLocation(ev: EvaluationResult | null): string {
  const explicit = ev?.jd?.location?.trim();
  if (explicit) return explicit;
  const headerLines = (ev?.jd?.rawText || '').slice(0, 600).split(/\n+/);
  for (const rawLine of headerLines) {
    const line = rawLine.trim();
    if (!line || line.length > 100) continue;
    const hit = resolveCityCoordinates(line);
    if (hit) return line;
  }
  return '';
}

async function detectLocationInTab(tabId: number): Promise<string> {
  try {
    await ensureContentInjectedAllFrames(tabId);
    const res = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => {
        const fn = (window as Window & { __careerpilotExtractLocation?: () => string })
          .__careerpilotExtractLocation;
        return fn ? fn() : '';
      },
    });
    const loc = res[0]?.result;
    return typeof loc === 'string' ? loc.trim() : '';
  } catch {
    return '';
  }
}

async function openAndAutofillUrl(
  url: string,
  evaluationId?: string,
): Promise<MessageResponseMap['OPEN_NEXT_READY_AND_AUTOFILL']> {
  const resolved = await resolveAutofillPayload(evaluationId);
  if ('error' in resolved) {
    return { ok: false, error: resolved.error };
  }

  const tab = await chrome.tabs.create({ url, active: true });
  if (!tab.id) {
    return { ok: false, error: 'Could not open target job tab.' };
  }
  await waitForTabComplete(tab.id, url);
  await sleep(1600);

  const fillRes = await autofillTabAcrossFrames(tab.id, resolved.payload);
  if (!fillRes.ok) {
    return fillRes;
  }
  return { ok: true, tabId: tab.id, result: fillRes.result };
}

async function waitForUploadedResumeSelection(
  tabId: number,
  filename: string,
): Promise<{ found: boolean; selected: boolean; hasOtherResumeCards: boolean }> {
  const deadline = Date.now() + 5500;
  let lastResult = { found: false, selected: false, hasOtherResumeCards: false };
  while (Date.now() < deadline) {
    await sleep(500);
    try {
      const res = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (targetName: string) => {
          const fn = (
            window as Window & {
              __careerpilotEnsureResumeSelected?: (f: string) => {
                found: boolean;
                selected: boolean;
                hasOtherResumeCards: boolean;
              };
            }
          ).__careerpilotEnsureResumeSelected;
          return fn
            ? fn(targetName)
            : { found: false, selected: false, hasOtherResumeCards: false };
        },
        args: [filename],
      });
      for (const item of res) {
        const r = item.result as
          | { found?: boolean; selected?: boolean; hasOtherResumeCards?: boolean }
          | undefined;
        if (!r) continue;
        if (r.hasOtherResumeCards) lastResult.hasOtherResumeCards = true;
        if (r.found && r.selected) {
          // Give LinkedIn a brief beat to settle selection before clicking Next.
          await sleep(300);
          return {
            found: true,
            selected: true,
            hasOtherResumeCards: Boolean(r.hasOtherResumeCards),
          };
        }
      }
    } catch {
      // Ignore transient frame errors while modal updates.
    }
  }
  return lastResult;
}

async function ensureContentInjectedAllFrames(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ['/content-scripts/content.js'],
  });
}

async function clickApplyInTab(tabId: number): Promise<{
  clicked: boolean;
  kind: string;
  externalHref?: string;
}> {
  await ensureContentInjectedAllFrames(tabId);
  const res = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => {
      const fn = (
        window as Window & {
          __careerpilotClickApply?: () => {
            clicked: boolean;
            kind: string;
            label: string;
            externalHref?: string;
          };
        }
      ).__careerpilotClickApply;
      return fn ? fn() : { clicked: false, kind: 'none', label: '' };
    },
  });
  for (const item of res) {
    const r = item.result as { clicked: boolean; kind: string; externalHref?: string } | undefined;
    if (r?.clicked) return r;
  }
  for (const item of res) {
    const r = item.result as { clicked: boolean; kind: string; externalHref?: string } | undefined;
    if (r?.kind === 'already_open') return r;
  }
  return { clicked: false, kind: 'none' };
}

async function inspectStepInTab(tabId: number): Promise<ApplicationStepInfo> {
  await ensureContentInjectedAllFrames(tabId);
  const res = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => {
      const fn = (window as Window & { __careerpilotInspectStep?: () => ApplicationStepInfo })
        .__careerpilotInspectStep;
      return fn ? fn() : null;
    },
  });
  const merged: ApplicationStepInfo = {
    hasOpenForm: false,
    hasCaptcha: false,
    unfilledRequired: [],
  };
  for (const item of res) {
    const info = item.result as ApplicationStepInfo | null | undefined;
    if (!info) continue;
    if (info.hasOpenForm) merged.hasOpenForm = true;
    if (info.hasCaptcha) merged.hasCaptcha = true;
    if (!merged.submitButtonLabel && info.submitButtonLabel) {
      merged.submitButtonLabel = info.submitButtonLabel;
    }
    if (!merged.reviewButtonLabel && info.reviewButtonLabel) {
      merged.reviewButtonLabel = info.reviewButtonLabel;
    }
    if (!merged.nextButtonLabel && info.nextButtonLabel) {
      merged.nextButtonLabel = info.nextButtonLabel;
    }
    merged.unfilledRequired.push(...info.unfilledRequired);
  }
  merged.unfilledRequired = Array.from(new Set(merged.unfilledRequired)).slice(0, 8);
  return merged;
}

async function advanceStepInTab(tabId: number): Promise<{ advanced: boolean; label: string }> {
  await ensureContentInjectedAllFrames(tabId);
  const res = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => {
      const fn = (
        window as Window & {
          __careerpilotAdvanceStep?: () => { advanced: boolean; label: string };
        }
      ).__careerpilotAdvanceStep;
      return fn ? fn() : { advanced: false, label: '' };
    },
  });
  for (const item of res) {
    const r = item.result as { advanced: boolean; label: string } | undefined;
    if (r?.advanced) return r;
  }
  return { advanced: false, label: '' };
}

async function confirmSubmitInTab(tabId: number): Promise<{ submitted: boolean; label: string }> {
  await ensureContentInjectedAllFrames(tabId);
  const res = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => {
      const fn = (
        window as Window & {
          __careerpilotConfirmSubmit?: () => { submitted: boolean; label: string };
        }
      ).__careerpilotConfirmSubmit;
      return fn ? fn() : { submitted: false, label: '' };
    },
  });
  for (const item of res) {
    const r = item.result as { submitted: boolean; label: string } | undefined;
    if (r?.submitted) return r;
  }
  return { submitted: false, label: '' };
}

async function checkUnavailableInTab(
  tabId: number,
): Promise<{ kind: 'closed' | 'already_applied'; message: string } | null> {
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    files: ['/content-scripts/content.js'],
  });
  const res = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    func: () => {
      const fn = (
        window as Window & {
          __careerpilotCheckUnavailable?: () => {
            kind: 'closed' | 'already_applied';
            message: string;
          } | null;
        }
      ).__careerpilotCheckUnavailable;
      return fn ? fn() : null;
    },
  });
  return (
    (res[0]?.result as { kind: 'closed' | 'already_applied'; message: string } | null | undefined) ??
    null
  );
}

async function saveApplyState(state: ApplyQueueState): Promise<ApplyQueueState> {
  await storage.saveApplyQueueState(state);
  return state;
}

async function prepareTabUpToConfirmation(
  initialTabId: number,
  entry: TrackerEntry,
  remainingReadyCount: number,
  tryClickApply: boolean,
): Promise<ApplyQueueState> {
  const resolved = await resolveAutofillPayload(entry.evaluationId);
  if ('error' in resolved) {
    return saveApplyState({
      ...DEFAULT_APPLY_QUEUE_STATE,
      status: 'error',
      trackerId: entry.id,
      evaluationId: entry.evaluationId,
      company: entry.company,
      role: entry.role,
      score: entry.score,
      url: entry.url,
      tabId: initialTabId,
      remainingReadyCount,
      message: resolved.error,
    });
  }

  let activeTabId = initialTabId;
  const filledMap = new Map<string, AutofillFieldReport>();
  const attachedSet = new Set<string>();
  const warningSet = new Set<string>();

  await saveApplyState({
    status: 'filling',
    trackerId: entry.id,
    evaluationId: entry.evaluationId,
    company: entry.company,
    role: entry.role,
    score: entry.score,
    url: entry.url,
    tabId: activeTabId,
    filledCount: 0,
    attachedFiles: [],
    filledFields: [],
    unfilledRequired: [],
    warnings: [],
    remainingReadyCount,
    message: `Checking ${entry.company} — ${entry.role}...`,
  });

  const unavailable = await checkUnavailableInTab(activeTabId);
  if (unavailable) {
    return {
      ...DEFAULT_APPLY_QUEUE_STATE,
      status: 'closed',
      trackerId: entry.id,
      evaluationId: entry.evaluationId,
      company: entry.company,
      role: entry.role,
      score: entry.score,
      url: entry.url,
      tabId: activeTabId,
      warnings: [unavailable.kind],
      remainingReadyCount,
      message: unavailable.message,
    };
  }

  if (!resolved.payload.targetJobLocation) {
    const detectedLoc = await detectLocationInTab(activeTabId);
    if (detectedLoc) {
      resolved.payload = { ...resolved.payload, targetJobLocation: detectedLoc };
    }
  }

  if (tryClickApply) {
    const initialStep = await inspectStepInTab(activeTabId);
    if (!initialStep.hasOpenForm) {
      const preTabs = await chrome.tabs.query({ currentWindow: true });
      const preIds = new Set(preTabs.map((t) => t.id).filter(Boolean));
      const clickRes = await clickApplyInTab(activeTabId);
      if (clickRes.clicked) {
        await sleep(1800);
        const postTabs = await chrome.tabs.query({ currentWindow: true });
        const spawned = postTabs.find((t) => t.id && !preIds.has(t.id) && t.active);
        if (spawned?.id) {
          activeTabId = spawned.id;
          await waitForTabComplete(activeTabId, spawned.url);
          await sleep(1500);
        } else {
          await waitForTabComplete(activeTabId);
          await sleep(1000);
        }
      }
    }
  }

  let lastStep: ApplicationStepInfo = {
    hasOpenForm: false,
    hasCaptcha: false,
    unfilledRequired: [],
  };

  for (let stepIdx = 0; stepIdx < 8; stepIdx += 1) {
    const fillRes = await autofillTabAcrossFrames(activeTabId, resolved.payload);
    let attachedNewFile = false;
    if (fillRes.ok) {
      for (const f of fillRes.result.filledFields) {
        filledMap.set(`${f.kind}:${f.field}:${f.matchedLabel}`, f);
        if (f.kind === 'file' && f.field === 'cvPdf') {
          attachedNewFile = true;
        }
      }
      for (const file of fillRes.result.attachedFiles) attachedSet.add(file);
      for (const w of fillRes.result.warnings) warningSet.add(w);
    }

    if (attachedNewFile && resolved.payload.cvPdfFilename) {
      const resumeSync = await waitForUploadedResumeSelection(
        activeTabId,
        resolved.payload.cvPdfFilename,
      );
      if (resumeSync.hasOtherResumeCards && !resumeSync.selected) {
        warningSet.add(
          `Could not verify tailored CV (${resolved.payload.cvPdfFilename}) was selected over LinkedIn's saved resumes.`,
        );
        lastStep = await inspectStepInTab(activeTabId);
        return saveApplyState({
          status: 'needs_input',
          trackerId: entry.id,
          evaluationId: entry.evaluationId,
          company: entry.company,
          role: entry.role,
          score: entry.score,
          url: entry.url,
          tabId: activeTabId,
          filledCount: filledMap.size,
          attachedFiles: Array.from(attachedSet),
          filledFields: Array.from(filledMap.values()),
          unfilledRequired: lastStep.unfilledRequired,
          warnings: Array.from(warningSet),
          submitButtonLabel: lastStep.submitButtonLabel,
          remainingReadyCount,
          message: `LinkedIn kept its pre-selected resume active instead of ${resolved.payload.cvPdfFilename}. Upload or select your tailored CV on the page, then click Resume & Continue.`,
        });
      }
    } else {
      await sleep(500);
    }
    lastStep = await inspectStepInTab(activeTabId);

    if (lastStep.hasCaptcha) {
      return saveApplyState({
        status: 'needs_input',
        trackerId: entry.id,
        evaluationId: entry.evaluationId,
        company: entry.company,
        role: entry.role,
        score: entry.score,
        url: entry.url,
        tabId: activeTabId,
        filledCount: filledMap.size,
        attachedFiles: Array.from(attachedSet),
        filledFields: Array.from(filledMap.values()),
        unfilledRequired: lastStep.unfilledRequired,
        warnings: Array.from(warningSet),
        submitButtonLabel: lastStep.submitButtonLabel,
        remainingReadyCount,
        message: 'Verification / CAPTCHA detected on the page. Complete it manually, then click Resume & Continue.',
      });
    }

    if (lastStep.unfilledRequired.length > 0) {
      return saveApplyState({
        status: 'needs_input',
        trackerId: entry.id,
        evaluationId: entry.evaluationId,
        company: entry.company,
        role: entry.role,
        score: entry.score,
        url: entry.url,
        tabId: activeTabId,
        filledCount: filledMap.size,
        attachedFiles: Array.from(attachedSet),
        filledFields: Array.from(filledMap.values()),
        unfilledRequired: lastStep.unfilledRequired,
        warnings: Array.from(warningSet),
        submitButtonLabel: lastStep.submitButtonLabel,
        remainingReadyCount,
        message: `Please fill ${lastStep.unfilledRequired.length} required field(s) on the page, then click Resume & Continue.`,
      });
    }

    if (lastStep.submitButtonLabel) {
      return saveApplyState({
        status: 'awaiting_confirmation',
        trackerId: entry.id,
        evaluationId: entry.evaluationId,
        company: entry.company,
        role: entry.role,
        score: entry.score,
        url: entry.url,
        tabId: activeTabId,
        filledCount: filledMap.size,
        attachedFiles: Array.from(attachedSet),
        filledFields: Array.from(filledMap.values()),
        unfilledRequired: [],
        warnings: Array.from(warningSet),
        submitButtonLabel: lastStep.submitButtonLabel,
        remainingReadyCount,
        message: `Ready to submit for ${entry.company} (${entry.role}). Review the form on screen and confirm below.`,
      });
    }

    if (lastStep.reviewButtonLabel || lastStep.nextButtonLabel) {
      const prevBtnSig = `${lastStep.reviewButtonLabel ?? ''}|${lastStep.nextButtonLabel ?? ''}|${filledMap.size}`;
      const adv = await advanceStepInTab(activeTabId);
      if (!adv.advanced) break;
      await sleep(1500);

      const postStep = await inspectStepInTab(activeTabId);
      if (postStep.unfilledRequired.length > 0) {
        lastStep = postStep;
        return saveApplyState({
          status: 'needs_input',
          trackerId: entry.id,
          evaluationId: entry.evaluationId,
          company: entry.company,
          role: entry.role,
          score: entry.score,
          url: entry.url,
          tabId: activeTabId,
          filledCount: filledMap.size,
          attachedFiles: Array.from(attachedSet),
          filledFields: Array.from(filledMap.values()),
          unfilledRequired: postStep.unfilledRequired,
          warnings: Array.from(warningSet),
          submitButtonLabel: postStep.submitButtonLabel,
          remainingReadyCount,
          message: `Please fill ${postStep.unfilledRequired.length} required field(s) on the page, then click Resume & Continue.`,
        });
      }

      const postBtnSig = `${postStep.reviewButtonLabel ?? ''}|${postStep.nextButtonLabel ?? ''}|${filledMap.size}`;
      if (!postStep.submitButtonLabel && postBtnSig === prevBtnSig && stepIdx >= 1) {
        lastStep = postStep;
        break;
      }
      continue;
    }

    break;
  }

  if (filledMap.size > 0 && !lastStep.reviewButtonLabel && !lastStep.nextButtonLabel) {
    return saveApplyState({
      status: 'awaiting_confirmation',
      trackerId: entry.id,
      evaluationId: entry.evaluationId,
      company: entry.company,
      role: entry.role,
      score: entry.score,
      url: entry.url,
      tabId: activeTabId,
      filledCount: filledMap.size,
      attachedFiles: Array.from(attachedSet),
      filledFields: Array.from(filledMap.values()),
      unfilledRequired: [],
      warnings: Array.from(warningSet),
      remainingReadyCount,
      message: `Auto-filled ${filledMap.size} field(s) for ${entry.company}. Review & submit on the page, or click Mark Applied & Next.`,
    });
  }

  return saveApplyState({
    status: 'needs_input',
    trackerId: entry.id,
    evaluationId: entry.evaluationId,
    company: entry.company,
    role: entry.role,
    score: entry.score,
    url: entry.url,
    tabId: activeTabId,
    filledCount: filledMap.size,
    attachedFiles: Array.from(attachedSet),
    filledFields: Array.from(filledMap.values()),
    unfilledRequired: lastStep.unfilledRequired,
    warnings: Array.from(warningSet),
    remainingReadyCount,
    message: lastStep.hasOpenForm
      ? 'Please complete the remaining question(s) in the open form, then click Resume & Continue.'
      : `Opened ${entry.company} — ${entry.role}. Click Apply / Easy Apply on the page, then click Resume & Continue.`,
  });
}

async function setEntryTrackerStatus(
  trackerId: string,
  nextStatus: TrackerStatus,
): Promise<TrackerEntry[]> {
  const entries = await storage.getTrackerEntries();
  const today = new Date().toISOString().slice(0, 10);
  const updated = entries.map((e) =>
    e.id === trackerId
      ? {
          ...e,
          status: nextStatus,
          lastContactAt: nextStatus === 'Applied' ? today : e.lastContactAt,
          updatedAt: new Date().toISOString(),
        }
      : e,
  );
  await storage.saveTrackerEntries(updated);
  return updated;
}

async function startApplyQueue(): Promise<ApplyQueueState> {
  let autoSkippedCount = 0;

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const entries = await storage.getTrackerEntries();
    const readyEntries = entries.filter((e) => e.status === 'Ready' && Boolean(e.url));
    const next = readyEntries[0];
    if (!next || !next.url) {
      return saveApplyState({
        ...DEFAULT_APPLY_QUEUE_STATE,
        status: 'completed',
        remainingReadyCount: 0,
        message:
          autoSkippedCount > 0
            ? `Auto-skipped ${autoSkippedCount} closed/already-applied job(s). No Ready jobs left in Tracker.`
            : 'No Ready jobs with a URL left in Tracker.',
      });
    }

    await saveApplyState({
      ...DEFAULT_APPLY_QUEUE_STATE,
      status: 'opening',
      trackerId: next.id,
      evaluationId: next.evaluationId,
      company: next.company,
      role: next.role,
      score: next.score,
      url: next.url,
      remainingReadyCount: readyEntries.length,
      message:
        autoSkippedCount > 0
          ? `Skipped ${autoSkippedCount} closed/applied · Opening ${next.company} — ${next.role}...`
          : `Opening ${next.company} — ${next.role}...`,
    });

    const tab = await chrome.tabs.create({ url: next.url, active: true });
    if (!tab.id) {
      return saveApplyState({
        ...DEFAULT_APPLY_QUEUE_STATE,
        status: 'error',
        message: 'Could not open target job tab.',
        remainingReadyCount: readyEntries.length,
      });
    }
    await waitForTabComplete(tab.id, next.url);
    await sleep(1800);

    const result = await prepareTabUpToConfirmation(tab.id, next, readyEntries.length, true);
    if (result.status === 'closed') {
      await chrome.tabs.remove(result.tabId ?? tab.id).catch(() => {});
      const resolvedStatus: TrackerStatus = result.warnings.includes('already_applied')
        ? 'Applied'
        : 'Discarded';
      await setEntryTrackerStatus(next.id, resolvedStatus);
      autoSkippedCount += 1;
      await saveApplyState({
        ...DEFAULT_APPLY_QUEUE_STATE,
        status: 'opening',
        remainingReadyCount: Math.max(0, readyEntries.length - 1),
        message: `${next.company} is ${resolvedStatus === 'Applied' ? 'already applied' : 'closed'} — moving to next Ready job...`,
      });
      continue;
    }

    return result;
  }

  return saveApplyState({
    ...DEFAULT_APPLY_QUEUE_STATE,
    status: 'completed',
    remainingReadyCount: 0,
    message: `Auto-skipped ${autoSkippedCount} closed/already-applied job(s). Click Auto-Apply again to continue.`,
  });
}

async function resumeApplyQueue(): Promise<ApplyQueueState> {
  const [state, entries] = await Promise.all([
    storage.getApplyQueueState(),
    storage.getTrackerEntries(),
  ]);
  if (!state.tabId || !state.trackerId) {
    return startApplyQueue();
  }
  const entry = entries.find((e) => e.id === state.trackerId);
  if (!entry) {
    return startApplyQueue();
  }
  const remaining = entries.filter((e) => e.status === 'Ready' && Boolean(e.url)).length;
  await chrome.tabs.update(state.tabId, { active: true }).catch(() => {});
  const result = await prepareTabUpToConfirmation(state.tabId, entry, remaining, true);
  if (result.status === 'closed') {
    await chrome.tabs.remove(result.tabId ?? state.tabId).catch(() => {});
    const resolvedStatus: TrackerStatus = result.warnings.includes('already_applied')
      ? 'Applied'
      : 'Discarded';
    await setEntryTrackerStatus(entry.id, resolvedStatus);
    return startApplyQueue();
  }
  return result;
}

async function updateEntryStatusAndAdvance(
  trackerId: string | undefined,
  nextStatus: TrackerStatus,
  autoAdvance: boolean,
  customDoneMessage: string,
): Promise<ApplyQueueState> {
  const entries = await storage.getTrackerEntries();
  const today = new Date().toISOString().slice(0, 10);
  const updated = entries.map((e) =>
    e.id === trackerId
      ? {
          ...e,
          status: nextStatus,
          lastContactAt: nextStatus === 'Applied' ? today : e.lastContactAt,
          updatedAt: new Date().toISOString(),
        }
      : e,
  );
  await storage.saveTrackerEntries(updated);

  if (autoAdvance) {
    const remainingReady = updated.filter((e) => e.status === 'Ready' && Boolean(e.url));
    if (remainingReady.length > 0) {
      return startApplyQueue();
    }
  }

  return saveApplyState({
    ...DEFAULT_APPLY_QUEUE_STATE,
    status: 'completed',
    remainingReadyCount: updated.filter((e) => e.status === 'Ready' && Boolean(e.url)).length,
    message: customDoneMessage,
  });
}

async function confirmAndSubmitApply(autoAdvance: boolean): Promise<ApplyQueueState> {
  const state = await storage.getApplyQueueState();
  if (state.status !== 'awaiting_confirmation' || !state.tabId) {
    return saveApplyState({
      ...state,
      status: 'error',
      message: 'No application is currently awaiting confirmation.',
    });
  }

  await saveApplyState({
    ...state,
    status: 'submitting',
    message: `Submitting application for ${state.company ?? 'role'}...`,
  });

  const submitRes = await confirmSubmitInTab(state.tabId);
  if (!submitRes.submitted) {
    return saveApplyState({
      ...state,
      status: 'needs_input',
      message:
        'Could not find an active Submit button on the page. Submit manually on the tab, then click Mark Applied & Next.',
    });
  }

  await sleep(1200);
  return updateEntryStatusAndAdvance(
    state.trackerId,
    'Applied',
    autoAdvance,
    `Submitted application for ${state.company ?? 'role'} and marked Applied!`,
  );
}

export default defineBackground(() => {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {
    // Ignore on browsers/versions that do not support setPanelBehavior
  });

  const restoreSchedule = () => {
    storage
      .getPatrolConfig()
      .then((cfg) => syncPatrolAlarm(cfg.scheduleMinutes))
      .catch(() => {});
  };
  chrome.runtime.onInstalled?.addListener(restoreSchedule);
  chrome.runtime.onStartup?.addListener(restoreSchedule);
  restoreSchedule();

  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === PATROL_ALARM_NAME) {
      void runPortalPatrol('scheduled');
    }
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

      if (message.type === 'START_PORTAL_PATROL') {
        runPortalPatrol('manual')
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'STOP_PORTAL_PATROL') {
        stopRequested = true;
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'UPDATE_PATROL_SCHEDULE') {
        syncPatrolAlarm(message.scheduleMinutes)
          .then(() => sendResponse({ ok: true, scheduleMinutes: message.scheduleMinutes }))
          .catch(() => sendResponse({ ok: true, scheduleMinutes: message.scheduleMinutes }));
        return true;
      }

      if (message.type === 'OPEN_NEXT_READY_AND_AUTOFILL') {
        openAndAutofillUrl(message.url, message.evaluationId)
          .then((res) => sendResponse(res))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'START_APPLY_QUEUE') {
        startApplyQueue()
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'RESUME_APPLY_QUEUE') {
        resumeApplyQueue()
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'CONFIRM_SUBMIT_APPLY') {
        confirmAndSubmitApply(message.autoAdvance)
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'MARK_APPLIED_AND_NEXT') {
        storage
          .getApplyQueueState()
          .then((st) =>
            updateEntryStatusAndAdvance(
              st.trackerId,
              'Applied',
              message.autoAdvance,
              `Marked ${st.company ?? 'role'} as Applied!`,
            ),
          )
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'DISCARD_CURRENT_APPLY') {
        storage
          .getApplyQueueState()
          .then((st) =>
            updateEntryStatusAndAdvance(
              st.trackerId,
              'Discarded',
              message.autoAdvance,
              `Discarded closed posting (${st.company ?? 'role'}).`,
            ),
          )
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'SKIP_CURRENT_APPLY') {
        storage
          .getApplyQueueState()
          .then((st) =>
            updateEntryStatusAndAdvance(
              st.trackerId,
              'SKIP',
              true,
              `Skipped ${st.company ?? 'role'}.`,
            ),
          )
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }

      if (message.type === 'STOP_APPLY_QUEUE') {
        saveApplyState(DEFAULT_APPLY_QUEUE_STATE)
          .then(() => sendResponse({ ok: true }))
          .catch(() => sendResponse({ ok: true }));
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
