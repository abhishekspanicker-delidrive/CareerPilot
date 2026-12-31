import { useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  Plus,
  Sparkles,
  Trash2,
  UserCheck,
  Wand2,
} from 'lucide-react';
import { backendClient } from '../../../lib/backend-client';
import { KNOWN_CITIES } from '../../../lib/location-commute';
import { readResumeFileText } from '../../../lib/pdf-reader';
import type { QuotaStatus } from '../../../types/ai';
import type {
  CommutePreference,
  MasterCV,
  ScreeningDefaults,
  UserProfile,
  YesNoPreference,
} from '../../../types/profile';

interface OnboardingViewProps {
  initialCv: MasterCV | null;
  initialProfile: UserProfile;
  onQuotaUpdate: (quota: QuotaStatus) => void;
  onSave: (cv: MasterCV, profile: UserProfile) => Promise<void>;
}

function createEmptyCv(): MasterCV {
  return {
    fullName: '',
    email: '',
    phone: '',
    location: '',
    links: { linkedin: '', github: '', portfolio: '' },
    summary: '',
    experience: [],
    projects: [],
    education: [],
    skills: [],
    certifications: [],
    rawText: '',
    updatedAt: new Date().toISOString(),
  };
}

function splitCsv(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatSkillYears(skillYears?: Record<string, number>): string {
  if (!skillYears) return '';
  return Object.entries(skillYears)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
}

function parseSkillYears(raw: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of raw.split(',')) {
    const idx = part.indexOf(':');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const num = Number.parseFloat(part.slice(idx + 1).trim());
    if (key && Number.isFinite(num) && num >= 0) {
      out[key] = num;
    }
  }
  return out;
}

export default function OnboardingView({
  initialCv,
  initialProfile,
  onQuotaUpdate,
  onSave,
}: OnboardingViewProps) {
  const [cv, setCv] = useState<MasterCV>(() => initialCv ?? createEmptyCv());
  const [profile, setProfile] = useState<UserProfile>(() => initialProfile);
  const [skillYearsText, setSkillYearsText] = useState<string>(() =>
    formatSkillYears(initialProfile.screeningDefaults?.skillYears),
  );
  const [rawInput, setRawInput] = useState<string>(initialCv?.rawText ?? '');
  const [parseBusy, setParseBusy] = useState(false);
  const [parseMessage, setParseMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [saveBusy, setSaveBusy] = useState(false);
  const [savedOk, setSavedOk] = useState(false);

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseBusy(true);
    setParseMessage(null);
    try {
      const text = await readResumeFileText(file);
      if (!text.trim()) {
        setParseMessage({
          kind: 'err',
          text: 'No selectable text found in this file. Try pasting your CV text below.',
        });
        return;
      }
      setRawInput(text);
      setParseMessage({
        kind: 'ok',
        text: `Loaded ${file.name} (${text.length.toLocaleString()} chars). Choose "Parse with AI" or "Quick Extract".`,
      });
    } catch (err) {
      setParseMessage({
        kind: 'err',
        text: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setParseBusy(false);
      e.target.value = '';
    }
  }

  async function handleBackendParse(useAi: boolean) {
    if (!rawInput.trim()) {
      setParseMessage({ kind: 'err', text: 'Upload a PDF or paste your CV text first.' });
      return;
    }
    setParseBusy(true);
    setParseMessage(null);
    try {
      const res = await backendClient.parseCv(rawInput, useAi);
      onQuotaUpdate(res.quota);
      setCv((prev) =>
        useAi
          ? res.cv
          : {
              ...res.cv,
              experience: prev.experience,
              projects: prev.projects,
              education: prev.education,
            },
      );
      setParseMessage({
        kind: 'ok',
        text: useAi
          ? `Parsed via Java backend AI (quota ${res.quota.remaining}/${res.quota.limit}). Review fields before saving.`
          : 'Extracted contact details, links, and skills via Java backend (0 AI credits used).',
      });
    } catch (err) {
      setParseMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setParseBusy(false);
    }
  }

  async function handleSaveAll() {
    setSaveBusy(true);
    setSavedOk(false);
    try {
      const nextCv: MasterCV = {
        ...cv,
        rawText: rawInput.trim() || cv.rawText,
        updatedAt: new Date().toISOString(),
      };
      await onSave(nextCv, profile);
      setCv(nextCv);
      setSavedOk(true);
      setTimeout(() => setSavedOk(false), 2500);
    } finally {
      setSaveBusy(false);
    }
  }

  function updateScreening(patch: Partial<ScreeningDefaults>) {
    setProfile((prev) => ({
      ...prev,
      screeningDefaults: {
        ...(prev.screeningDefaults ?? {}),
        ...patch,
      },
    }));
  }

  return (
    <div className="space-y-4 pb-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
            <FileUp className="h-4 w-4" />
            <span>1. Import Master CV (PDF / Markdown / Text)</span>
          </div>
        </div>

        <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-700 hover:border-indigo-400/60 bg-slate-950/70 px-3 py-3 text-xs text-slate-300 cursor-pointer transition-colors">
          <FileUp className="h-4 w-4 text-indigo-400" />
          <span>Choose .pdf, .md, or .txt resume</span>
          <input
            type="file"
            accept=".pdf,.md,.txt,application/pdf,text/plain,text/markdown"
            onChange={(e) => void handleFileUpload(e)}
            className="hidden"
          />
        </label>

        <textarea
          rows={4}
          placeholder="Or paste your resume text / Markdown here..."
          value={rawInput}
          onChange={(e) => setRawInput(e.target.value)}
          className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-2 text-xs text-slate-200 placeholder:text-slate-600"
        />

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleBackendParse(true)}
            disabled={parseBusy || !rawInput.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{parseBusy ? 'Parsing...' : 'Parse with AI'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleBackendParse(false)}
            disabled={parseBusy || !rawInput.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>Quick Extract (No AI)</span>
          </button>
        </div>

        {parseMessage && (
          <div
            className={`rounded-lg border px-2.5 py-2 text-[11px] flex items-start gap-2 ${
              parseMessage.kind === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {parseMessage.kind === 'ok' ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            )}
            <span>{parseMessage.text}</span>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-3">
        <div className="text-xs font-semibold text-indigo-300">
          2. Ground-Truth CV Details (Never Fabricated)
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Field label="Full Name" value={cv.fullName} onChange={(v) => setCv({ ...cv, fullName: v })} />
          <Field label="Email" value={cv.email} onChange={(v) => setCv({ ...cv, email: v })} />
          <Field label="Phone" value={cv.phone ?? ''} onChange={(v) => setCv({ ...cv, phone: v })} />
          <Field label="Location" value={cv.location ?? ''} onChange={(v) => setCv({ ...cv, location: v })} />
          <Field
            label="LinkedIn URL"
            value={cv.links.linkedin ?? ''}
            onChange={(v) => setCv({ ...cv, links: { ...cv.links, linkedin: v } })}
          />
          <Field
            label="GitHub URL"
            value={cv.links.github ?? ''}
            onChange={(v) => setCv({ ...cv, links: { ...cv.links, github: v } })}
          />
        </div>

        <Field
          label="Portfolio / Website"
          value={cv.links.portfolio ?? ''}
          onChange={(v) => setCv({ ...cv, links: { ...cv.links, portfolio: v } })}
        />

        <label className="block space-y-1 text-[11px]">
          <span className="text-slate-400">Professional Summary</span>
          <textarea
            rows={3}
            value={cv.summary}
            onChange={(e) => setCv({ ...cv, summary: e.target.value })}
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
          />
        </label>

        {/* Experience */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              Experience ({cv.experience.length})
            </span>
            <button
              type="button"
              onClick={() =>
                setCv({
                  ...cv,
                  experience: [
                    ...cv.experience,
                    { id: crypto.randomUUID(), company: '', role: '', dates: '', location: '', bullets: [] },
                  ],
                })
              }
              className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add Role
            </button>
          </div>

          {cv.experience.map((exp, idx) => (
            <div key={exp.id} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Role #{idx + 1}</span>
                <button
                  type="button"
                  onClick={() =>
                    setCv({ ...cv, experience: cv.experience.filter((item) => item.id !== exp.id) })
                  }
                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field
                  label="Company"
                  value={exp.company}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      experience: cv.experience.map((item) =>
                        item.id === exp.id ? { ...item, company: v } : item,
                      ),
                    })
                  }
                />
                <Field
                  label="Job Title"
                  value={exp.role}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      experience: cv.experience.map((item) =>
                        item.id === exp.id ? { ...item, role: v } : item,
                      ),
                    })
                  }
                />
                <Field
                  label="Dates"
                  value={exp.dates}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      experience: cv.experience.map((item) =>
                        item.id === exp.id ? { ...item, dates: v } : item,
                      ),
                    })
                  }
                />
                <Field
                  label="Location"
                  value={exp.location ?? ''}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      experience: cv.experience.map((item) =>
                        item.id === exp.id ? { ...item, location: v } : item,
                      ),
                    })
                  }
                />
              </div>
              <label className="block space-y-1 text-[11px]">
                <span className="text-slate-400">Bullets (one per line)</span>
                <textarea
                  rows={3}
                  value={exp.bullets.join('\n')}
                  onChange={(e) =>
                    setCv({
                      ...cv,
                      experience: cv.experience.map((item) =>
                        item.id === exp.id
                          ? { ...item, bullets: e.target.value.split('\n').map((b) => b.trim()).filter(Boolean) }
                          : item,
                      ),
                    })
                  }
                  className="w-full rounded-lg bg-slate-900 border border-slate-800 px-2 py-1.5 text-xs text-slate-100"
                />
              </label>
            </div>
          ))}
        </div>

        {/* Projects */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              Projects ({cv.projects.length})
            </span>
            <button
              type="button"
              onClick={() =>
                setCv({
                  ...cv,
                  projects: [...cv.projects, { id: crypto.randomUUID(), name: '', tech: [], bullets: [] }],
                })
              }
              className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add Project
            </button>
          </div>
          {cv.projects.map((proj) => (
            <div key={proj.id} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-2">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    setCv({ ...cv, projects: cv.projects.filter((item) => item.id !== proj.id) })
                  }
                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field
                  label="Project Name"
                  value={proj.name}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      projects: cv.projects.map((item) =>
                        item.id === proj.id ? { ...item, name: v } : item,
                      ),
                    })
                  }
                />
                <Field
                  label="Tech (comma-separated)"
                  value={proj.tech.join(', ')}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      projects: cv.projects.map((item) =>
                        item.id === proj.id ? { ...item, tech: splitCsv(v) } : item,
                      ),
                    })
                  }
                />
              </div>
              <label className="block space-y-1 text-[11px]">
                <span className="text-slate-400">Bullets (one per line)</span>
                <textarea
                  rows={2}
                  value={proj.bullets.join('\n')}
                  onChange={(e) =>
                    setCv({
                      ...cv,
                      projects: cv.projects.map((item) =>
                        item.id === proj.id
                          ? { ...item, bullets: e.target.value.split('\n').map((b) => b.trim()).filter(Boolean) }
                          : item,
                      ),
                    })
                  }
                  className="w-full rounded-lg bg-slate-900 border border-slate-800 px-2 py-1.5 text-xs text-slate-100"
                />
              </label>
            </div>
          ))}
        </div>

        {/* Education */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              Education ({cv.education.length})
            </span>
            <button
              type="button"
              onClick={() =>
                setCv({
                  ...cv,
                  education: [...cv.education, { id: crypto.randomUUID(), institution: '', degree: '', dates: '' }],
                })
              }
              className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add Education
            </button>
          </div>
          {cv.education.map((edu) => (
            <div key={edu.id} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-2">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    setCv({ ...cv, education: cv.education.filter((item) => item.id !== edu.id) })
                  }
                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field
                  label="Institution"
                  value={edu.institution}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      education: cv.education.map((item) =>
                        item.id === edu.id ? { ...item, institution: v } : item,
                      ),
                    })
                  }
                />
                <Field
                  label="Degree"
                  value={edu.degree}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      education: cv.education.map((item) =>
                        item.id === edu.id ? { ...item, degree: v } : item,
                      ),
                    })
                  }
                />
                <Field
                  label="Dates"
                  value={edu.dates}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      education: cv.education.map((item) =>
                        item.id === edu.id ? { ...item, dates: v } : item,
                      ),
                    })
                  }
                />
                <Field
                  label="Location"
                  value={edu.location ?? ''}
                  onChange={(v) =>
                    setCv({
                      ...cv,
                      education: cv.education.map((item) =>
                        item.id === edu.id ? { ...item, location: v } : item,
                      ),
                    })
                  }
                />
              </div>
            </div>
          ))}
        </div>

        {/* Skills */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              Skills ({cv.skills.length} groups)
            </span>
            <button
              type="button"
              onClick={() =>
                setCv({ ...cv, skills: [...cv.skills, { category: 'Core Skills', items: [] }] })
              }
              className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add Skill Group
            </button>
          </div>
          {cv.skills.map((group, idx) => (
            <div key={`${group.category}-${idx}`} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={group.category}
                  placeholder="Category (e.g. Languages)"
                  onChange={(e) =>
                    setCv({
                      ...cv,
                      skills: cv.skills.map((s, sIdx) =>
                        sIdx === idx ? { ...s, category: e.target.value } : s,
                      ),
                    })
                  }
                  className="flex-1 rounded-lg bg-slate-900 border border-slate-800 px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCv({ ...cv, skills: cv.skills.filter((_, sIdx) => sIdx !== idx) })
                  }
                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <input
                type="text"
                value={group.items.join(', ')}
                placeholder="Java, Spring Boot, PostgreSQL"
                onChange={(e) =>
                  setCv({
                    ...cv,
                    skills: cv.skills.map((s, sIdx) =>
                      sIdx === idx ? { ...s, items: splitCsv(e.target.value) } : s,
                    ),
                  })
                }
                className="w-full rounded-lg bg-slate-900 border border-slate-800 px-2 py-1 text-xs"
              />
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
          <UserCheck className="h-4 w-4" />
          <span>3. Job Preferences & Autofill Defaults</span>
        </div>

        <Field
          label="Target Roles (comma-separated)"
          value={profile.targetRoles.join(', ')}
          placeholder="Java Developer, Backend Engineer"
          onChange={(v) => setProfile({ ...profile, targetRoles: splitCsv(v) })}
        />

        <div className="grid grid-cols-2 gap-2">
          <Field
            label="Work Authorization"
            value={profile.workAuthorization}
            placeholder="Authorized / Citizen / Visa"
            onChange={(v) => setProfile({ ...profile, workAuthorization: v })}
          />
          <label className="block space-y-1 text-[11px]">
            <span className="text-slate-400">Remote Preference</span>
            <select
              value={profile.remotePreference}
              onChange={(e) =>
                setProfile({
                  ...profile,
                  remotePreference: e.target.value as UserProfile['remotePreference'],
                })
              }
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100"
            >
              <option value="any">Any</option>
              <option value="remote">Remote only</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">On-site</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <Field
            label="Notice (days)"
            value={profile.noticePeriodDays !== undefined ? String(profile.noticePeriodDays) : ''}
            placeholder="30"
            onChange={(v) => {
              const num = Number.parseInt(v, 10);
              setProfile({ ...profile, noticePeriodDays: Number.isFinite(num) ? num : undefined });
            }}
          />
          <Field
            label="Min Salary"
            value={profile.minSalary ? String(profile.minSalary.amount) : ''}
            placeholder="1500000"
            onChange={(v) => {
              const num = Number.parseInt(v, 10);
              setProfile({
                ...profile,
                minSalary: Number.isFinite(num)
                  ? {
                      amount: num,
                      currency: profile.minSalary?.currency ?? 'INR',
                      period: profile.minSalary?.period ?? 'annual',
                    }
                  : undefined,
              });
            }}
          />
          <Field
            label="Currency"
            value={profile.minSalary?.currency ?? 'INR'}
            placeholder="INR / USD"
            onChange={(v) =>
              setProfile({
                ...profile,
                minSalary: profile.minSalary
                  ? { ...profile.minSalary, currency: v.toUpperCase() }
                  : { amount: 0, currency: v.toUpperCase(), period: 'annual' },
              })
            }
          />
        </div>

        <Field
          label="Dealbreakers (comma-separated)"
          value={profile.dealbreakers.join(', ')}
          placeholder="Unpaid internship, 6-day week, bond"
          onChange={(v) => setProfile({ ...profile, dealbreakers: splitCsv(v) })}
        />

        <Field
          label="Banned AI Phrases (comma-separated)"
          value={profile.bannedAiPhrases.join(', ')}
          onChange={(v) => setProfile({ ...profile, bannedAiPhrases: splitCsv(v) })}
        />
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
            <UserCheck className="h-4 w-4" />
            <span>4. Screening Questions (Auto-Fill FAQs)</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Saved answers are filled automatically during Auto-Apply so forms advance without stopping.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Field
            label="Default Years of Experience"
            value={
              profile.screeningDefaults?.defaultYearsOfExperience !== undefined
                ? String(profile.screeningDefaults.defaultYearsOfExperience)
                : ''
            }
            placeholder="e.g. 3"
            onChange={(v) => {
              const num = Number.parseFloat(v);
              updateScreening({
                defaultYearsOfExperience: Number.isFinite(num) && num >= 0 ? num : undefined,
              });
            }}
          />
          <Field
            label="Skill Years (Skill: Years)"
            value={skillYearsText}
            placeholder="Java: 3, Spring Boot: 3"
            onChange={(v) => {
              setSkillYearsText(v);
              updateScreening({ skillYears: parseSkillYears(v) });
            }}
          />
        </div>

        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <label className="block space-y-1">
            <span className="text-slate-400">Commuting OK?</span>
            <select
              value={profile.screeningDefaults?.willingToCommute ?? ''}
              onChange={(e) => {
                const next = e.target.value as CommutePreference;
                const patch: Partial<ScreeningDefaults> = { willingToCommute: next };
                if (
                  next === 'local_only' &&
                  !profile.screeningDefaults?.commuteCity &&
                  (cv.location ?? '').trim()
                ) {
                  patch.commuteCity = (cv.location ?? '').trim();
                }
                updateScreening(patch);
              }}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100"
            >
              <option value="">Ask me</option>
              <option value="yes">Yes (any city)</option>
              <option value="local_only">Only within city / radius</option>
              <option value="no">No</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-slate-400">Willing to Relocate?</span>
            <select
              value={profile.screeningDefaults?.willingToRelocate ?? ''}
              onChange={(e) =>
                updateScreening({ willingToRelocate: e.target.value as YesNoPreference })
              }
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100"
            >
              <option value="">Ask me</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-slate-400">Bachelor&apos;s Degree?</span>
            <select
              value={profile.screeningDefaults?.hasBachelorsDegree ?? ''}
              onChange={(e) =>
                updateScreening({ hasBachelorsDegree: e.target.value as YesNoPreference })
              }
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100"
            >
              <option value="">Ask me</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
        </div>

        {profile.screeningDefaults?.willingToCommute === 'local_only' && (
          <div className="rounded-lg border border-indigo-500/25 bg-slate-950/70 p-2.5 space-y-2">
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <label className="block space-y-1 col-span-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-400">Commute City</span>
                  {(cv.location ?? '').trim() &&
                    (cv.location ?? '').trim().toLowerCase() !==
                      (profile.screeningDefaults?.commuteCity ?? '').trim().toLowerCase() && (
                      <button
                        type="button"
                        onClick={() =>
                          updateScreening({ commuteCity: (cv.location ?? '').trim() })
                        }
                        className="text-[10px] text-indigo-400 hover:text-indigo-300"
                      >
                        Use CV
                      </button>
                    )}
                </div>
                <input
                  type="text"
                  list="careerpilot-commute-cities"
                  value={profile.screeningDefaults?.commuteCity ?? ''}
                  placeholder={(cv.location ?? '').trim() || 'e.g. Bengaluru'}
                  onChange={(e) => updateScreening({ commuteCity: e.target.value })}
                  className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-600"
                />
                <datalist id="careerpilot-commute-cities">
                  {KNOWN_CITIES.map((city) => (
                    <option key={city.name} value={city.name} />
                  ))}
                </datalist>
              </label>

              <label className="block space-y-1">
                <span className="text-slate-400">Radius (km)</span>
                <select
                  value={String(profile.screeningDefaults?.commuteRadiusKm ?? 25)}
                  onChange={(e) =>
                    updateScreening({ commuteRadiusKm: Number.parseInt(e.target.value, 10) || 25 })
                  }
                  className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100"
                >
                  <option value="10">10 km</option>
                  <option value="25">25 km</option>
                  <option value="50">50 km</option>
                  <option value="100">100 km</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-slate-400">Outside Radius</span>
                <select
                  value={profile.screeningDefaults?.commuteOutsideAction ?? ''}
                  onChange={(e) =>
                    updateScreening({
                      commuteOutsideAction: e.target.value as '' | 'no',
                    })
                  }
                  className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100"
                >
                  <option value="">Ask me</option>
                  <option value="no">Answer No</option>
                </select>
              </label>
            </div>
            <p className="text-[10px] text-slate-400">
              Auto-answers <span className="text-emerald-300 font-medium">Yes</span> within{' '}
              {profile.screeningDefaults?.commuteRadiusKm ?? 25} km of{' '}
              {profile.screeningDefaults?.commuteCity?.trim() || 'your city'}; otherwise{' '}
              {profile.screeningDefaults?.commuteOutsideAction === 'no'
                ? 'answers No'
                : 'pauses to ask you'}
              .
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <Field
            label="Current Salary / CTC"
            value={profile.screeningDefaults?.currentSalary ?? ''}
            placeholder="e.g. 1200000"
            onChange={(v) => updateScreening({ currentSalary: v })}
          />
          <Field
            label="Expected Salary / CTC"
            value={profile.screeningDefaults?.expectedSalary ?? ''}
            placeholder="e.g. 1600000"
            onChange={(v) => updateScreening({ expectedSalary: v })}
          />
        </div>

        <div className="space-y-2 pt-1 border-t border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              Custom Question Rules (keyword → answer)
            </span>
            <button
              type="button"
              onClick={() =>
                updateScreening({
                  customRules: [
                    ...(profile.screeningDefaults?.customRules ?? []),
                    { keyword: '', answer: '' },
                  ],
                })
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 cursor-pointer"
            >
              <Plus className="h-3 w-3" /> Add Rule
            </button>
          </div>
          {(profile.screeningDefaults?.customRules ?? []).map((rule, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-1.5 items-center">
              <input
                type="text"
                value={rule.keyword}
                placeholder="Question contains (e.g. night shift)"
                onChange={(e) => {
                  const next = (profile.screeningDefaults?.customRules ?? []).map((r, rIdx) =>
                    rIdx === idx ? { ...r, keyword: e.target.value } : r,
                  );
                  updateScreening({ customRules: next });
                }}
                className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-[11px] text-slate-100"
              />
              <input
                type="text"
                value={rule.answer}
                placeholder="Answer (e.g. Yes / 3)"
                onChange={(e) => {
                  const next = (profile.screeningDefaults?.customRules ?? []).map((r, rIdx) =>
                    rIdx === idx ? { ...r, answer: e.target.value } : r,
                  );
                  updateScreening({ customRules: next });
                }}
                className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-[11px] text-slate-100"
              />
              <button
                type="button"
                onClick={() =>
                  updateScreening({
                    customRules: (profile.screeningDefaults?.customRules ?? []).filter(
                      (_, rIdx) => rIdx !== idx,
                    ),
                  })
                }
                className="text-rose-400 hover:text-rose-300 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      <div className="sticky bottom-0 bg-slate-950/95 backdrop-blur border-t border-slate-800 pt-2.5 pb-1 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => void handleSaveAll()}
          disabled={saveBusy}
          className="flex-1 py-2 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          {saveBusy ? 'Saving...' : 'Save Master CV & Profile'}
        </button>
        {savedOk && (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-400 shrink-0">
            <CheckCircle2 className="h-4 w-4" /> Saved
          </span>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (val: string) => void;
}) {
  return (
    <label className="block space-y-1 text-[11px]">
      <span className="text-slate-400">{label}</span>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-600"
      />
    </label>
  );
}
