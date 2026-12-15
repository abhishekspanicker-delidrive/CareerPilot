import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Mail,
  MessageSquare,
  Printer,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { backendClient } from '../../../lib/backend-client';
import { downloadBase64Pdf } from '../../../lib/pdf-download';
import { storage } from '../../../lib/storage';
import type { BackendHealth, QuotaStatus } from '../../../types/ai';
import type {
  ContactType,
  EmailVariant,
  OutreachPack,
  OutreachTone,
  TailoredCV,
} from '../../../types/cv';
import type { EvaluationResult } from '../../../types/evaluation';
import type { MasterCV, UserProfile } from '../../../types/profile';

interface Props {
  masterCv: MasterCV;
  userProfile: UserProfile;
  backendHealth: BackendHealth | null;
  aiReady: boolean;
  aiCreditsAvailable: boolean;
  quota: QuotaStatus | null;
  activeEvaluation: EvaluationResult;
  tailoredCv: TailoredCV | null;
  onQuotaUpdate: (q: QuotaStatus) => void;
}

export default function OutreachPrepPanel({
  masterCv,
  userProfile,
  backendHealth,
  aiReady,
  aiCreditsAvailable,
  quota,
  activeEvaluation,
  tailoredCv,
  onQuotaUpdate,
}: Props) {
  const [contactType, setContactType] = useState<ContactType>('recruiter');
  const [emailVariant, setEmailVariant] = useState<EmailVariant>('hr_application');
  const [tone, setTone] = useState<OutreachTone>('direct');
  const [linkedinLimit, setLinkedinLimit] = useState<200 | 300>(200);
  const [whyCompany, setWhyCompany] = useState('');
  const [pack, setPack] = useState<OutreachPack | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);
  const [loadingQuick, setLoadingQuick] = useState(false);
  const [printingCover, setPrintingCover] = useState(false);
  const [downloadingCoverPdf, setDownloadingCoverPdf] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const cache = await storage.getOutreachPacks();
      if (!cancelled) {
        setPack(cache[activeEvaluation.id] ?? null);
        setError(null);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeEvaluation.id]);

  async function handleGenerate(useAi: boolean) {
    setError(null);
    if (useAi) setLoadingAi(true);
    else setLoadingQuick(true);

    try {
      const res = await backendClient.generateOutreach({
        cv: masterCv,
        evaluation: activeEvaluation,
        profile: userProfile,
        tailoredCv,
        contactType,
        emailVariant,
        tone,
        whyCompany,
        linkedinCharLimit: linkedinLimit,
        useAi,
      });
      setPack(res.outreach);
      onQuotaUpdate(res.quota);
      await storage.saveOutreachPack(res.outreach);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to generate outreach & prep.');
    } finally {
      setLoadingAi(false);
      setLoadingQuick(false);
    }
  }

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  async function handlePrintCoverLetter() {
    if (!pack) return;
    setPrintingCover(true);
    setError(null);
    try {
      const res = await backendClient.exportCoverLetterHtml({
        outreach: pack,
        cv: masterCv,
      });
      const blob = new Blob([res.content], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
        await chrome.tabs.create({ url });
      } else {
        window.open(url, '_blank', 'noopener');
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to open cover letter preview.');
    } finally {
      setPrintingCover(false);
    }
  }

  async function handleDownloadCoverPdf() {
    if (!pack) return;
    setDownloadingCoverPdf(true);
    setError(null);
    try {
      const res = await backendClient.exportCoverLetterPdf({
        outreach: pack,
        cv: masterCv,
        pageFormat: 'letter',
        maxPages: 1,
      });
      downloadBase64Pdf(res.base64Pdf, res.filename);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to render cover letter PDF.');
    } finally {
      setDownloadingCoverPdf(false);
    }
  }

  function updatePackField<K extends keyof OutreachPack>(field: K, value: OutreachPack[K]) {
    if (!pack) return;
    const updated = { ...pack, [field]: value };
    setPack(updated);
    void storage.saveOutreachPack(updated);
  }

  const linkedinChars = pack?.linkedinNote.length ?? 0;
  const effectiveLimit = pack?.linkedinCharLimit ?? linkedinLimit;
  const linkedinOver = linkedinChars > effectiveLimit;

  return (
    <div className="space-y-4">
      {/* Options & Generate */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-indigo-300 font-semibold">
            Cover Letter, Outreach & Prep (Draft-Only)
          </p>
          <p className="text-[11px] text-slate-400">
            Matches career-ops cover, contacto, email & STAR+R prep. Never sends anything automatically.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <label className="space-y-1">
            <span className="text-slate-400">LinkedIn Target</span>
            <select
              value={contactType}
              onChange={(e) => setContactType(e.target.value as ContactType)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-200"
            >
              <option value="recruiter">Recruiter</option>
              <option value="hiring_manager">Hiring Manager</option>
              <option value="peer">Team Peer (Referral)</option>
              <option value="referral">Internal Referral</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">LinkedIn Tier Limit</span>
            <select
              value={linkedinLimit}
              onChange={(e) => setLinkedinLimit(Number(e.target.value) as 200 | 300)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-200"
            >
              <option value={200}>200 chars (Free)</option>
              <option value={300}>300 chars (Premium)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Email Variant</span>
            <select
              value={emailVariant}
              onChange={(e) => setEmailVariant(e.target.value as EmailVariant)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-200"
            >
              <option value="hr_application">HR Application</option>
              <option value="referral_request">Referral Ask</option>
              <option value="cold_application">Cold Application</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Letter Tone</span>
            <select
              value={tone}
              onChange={(e) => setTone(e.target.value as OutreachTone)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-200"
            >
              <option value="direct">Direct</option>
              <option value="formal">Formal</option>
              <option value="warm">Warm</option>
            </select>
          </label>
        </div>

        <label className="block space-y-1 text-[11px]">
          <span className="text-slate-400">Why this company / your angle (optional)</span>
          <input
            type="text"
            value={whyCompany}
            onChange={(e) => setWhyCompany(e.target.value)}
            placeholder="e.g., Built similar Spring Boot APIs and want to work on high-throughput payments"
            className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => void handleGenerate(true)}
            disabled={loadingAi || !backendHealth || !aiReady || !aiCreditsAvailable}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-medium text-white"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {loadingAi ? 'Drafting...' : 'Draft Pack (AI)'}
          </button>
          <button
            onClick={() => void handleGenerate(false)}
            disabled={loadingQuick || !backendHealth}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200"
          >
            <Wrench className="h-3.5 w-3.5" />
            {loadingQuick ? 'Drafting...' : 'Quick Draft (0 AI)'}
          </button>
        </div>

        {(!aiReady || !aiCreditsAvailable) && backendHealth && (
          <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2">
            {!aiReady
              ? 'AI drafting needs an API key in backend .env or BYOK in Backend tab. Quick Draft (0 AI) still works.'
              : `Daily free AI quota reached (${quota?.used ?? 0}/${quota?.limit ?? 5} used). Quick Draft (0 AI) still works.`}
          </p>
        )}

        {error && (
          <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-2">
            {error}
          </p>
        )}
      </section>

      {pack && (
        <>
          {pack.guardWarnings.length > 0 && (
            <section className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Guard Notices</span>
              </div>
              {pack.guardWarnings.map((w, idx) => (
                <p key={idx} className="text-[11px] text-amber-100">
                  • {w}
                </p>
              ))}
            </section>
          )}

          {/* LinkedIn Note */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                <MessageSquare className="h-3.5 w-3.5" />
                <span>LinkedIn Note ({pack.contactType.replace('_', ' ')})</span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                    linkedinOver
                      ? 'border-red-500/40 bg-red-500/15 text-red-300'
                      : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {linkedinChars} / {effectiveLimit}
                </span>
                <button
                  onClick={() => void copyText('linkedin', pack.linkedinNote)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200"
                >
                  {copiedKey === 'linkedin' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {copiedKey === 'linkedin' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
            <textarea
              rows={3}
              value={pack.linkedinNote}
              onChange={(e) => updatePackField('linkedinNote', e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </section>

          {/* Application Email */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                <Mail className="h-3.5 w-3.5" />
                <span>Email Draft ({pack.emailVariant.replace('_', ' ')})</span>
              </div>
              <button
                onClick={() =>
                  void copyText('email', `Subject: ${pack.emailSubject}\n\n${pack.emailBody}`)
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200"
              >
                {copiedKey === 'email' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copiedKey === 'email' ? 'Copied' : 'Copy Email'}
              </button>
            </div>
            <input
              type="text"
              value={pack.emailSubject}
              onChange={(e) => updatePackField('emailSubject', e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-100"
            />
            <textarea
              rows={6}
              value={pack.emailBody}
              onChange={(e) => updatePackField('emailBody', e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-200"
            />
            {pack.attachmentChecklist.length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2 space-y-0.5">
                <p className="text-[10px] uppercase font-semibold text-slate-400">
                  Attachment Checklist
                </p>
                {pack.attachmentChecklist.map((item, i) => (
                  <p key={i} className="text-[11px] text-slate-300">
                    • {item}
                  </p>
                ))}
              </div>
            )}
          </section>

          {/* Cover Letter */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-indigo-300">Cover Letter</span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void copyText('cover', pack.coverLetterBody)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200"
                >
                  {copiedKey === 'cover' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {copiedKey === 'cover' ? 'Copied' : 'Copy'}
                </button>
                <button
                  onClick={() => void handleDownloadCoverPdf()}
                  disabled={downloadingCoverPdf || !backendHealth}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-[10px] font-medium text-white"
                >
                  <Download className="h-3 w-3" />
                  {downloadingCoverPdf ? 'PDF...' : 'Download PDF'}
                </button>
                <button
                  onClick={() => void handlePrintCoverLetter()}
                  disabled={printingCover || !backendHealth}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[10px] font-medium text-slate-200"
                >
                  <Printer className="h-3 w-3" />
                  {printingCover ? 'Opening...' : 'Print'}
                </button>
              </div>
            </div>
            <textarea
              rows={9}
              value={pack.coverLetterBody}
              onChange={(e) => updatePackField('coverLetterBody', e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-200"
            />
          </section>

          {/* Interview Prep (STAR+R & Questions) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <p className="text-xs font-semibold text-indigo-300">
              Interview Prep (STAR+R & Screening)
            </p>

            {pack.gapFramingNotes.length > 0 && (
              <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-2.5 space-y-1">
                <p className="text-[10px] uppercase font-semibold text-amber-300">
                  Gap Framing & Strengths
                </p>
                {pack.gapFramingNotes.map((g, i) => (
                  <p key={i} className="text-[11px] text-amber-100">
                    • {g}
                  </p>
                ))}
              </div>
            )}

            {pack.starStories.map((story, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-1 text-[11px]"
              >
                <p className="font-semibold text-white">{story.title}</p>
                <p className="text-[10px] text-indigo-300">Matches: {story.requirementMatched}</p>
                <p className="text-slate-300"><strong className="text-slate-200">S/T:</strong> {story.situation} {story.task}</p>
                <p className="text-slate-300"><strong className="text-slate-200">A:</strong> {story.action}</p>
                <p className="text-slate-300"><strong className="text-slate-200">R:</strong> {story.result}</p>
                <p className="text-slate-400"><strong className="text-slate-300">Reflection:</strong> {story.reflection}</p>
              </div>
            ))}

            {pack.interviewQuestions.map((q, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-1 text-[11px]"
              >
                <span className="inline-block px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-indigo-300 font-medium">
                  {q.round}
                </span>
                <p className="font-medium text-slate-100">{q.question}</p>
                <p className="text-slate-400">{q.suggestedAngle}</p>
              </div>
            ))}

            {pack.questionsToAsk.length > 0 && (
              <div className="space-y-1 border-t border-slate-800 pt-2">
                <p className="text-[10px] uppercase font-semibold text-slate-400">
                  Smart Questions to Ask
                </p>
                {pack.questionsToAsk.map((q, i) => (
                  <p key={i} className="text-[11px] text-slate-300">
                    • {q}
                  </p>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
