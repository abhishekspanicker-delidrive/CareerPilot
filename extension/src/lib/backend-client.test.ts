import { describe, expect, it, vi } from 'vitest';
import { backendClient } from './backend-client';
import { detectLikelyClosed, detectPlatform } from './jd-dom-extractor';

describe('backendClient (Java-only extension layer)', () => {
  it('throws a clear offline message when Java backend is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(backendClient.sanitizeJd('Senior Java Developer', 0)).rejects.toThrow(
      'Java backend unreachable',
    );
    vi.unstubAllGlobals();
  });

  it('detects supported job platforms and closed banners in DOM helpers', () => {
    expect(detectPlatform('https://www.linkedin.com/jobs/view/123')).toBe('linkedin');
    expect(detectPlatform('https://careers.example.com/jobs/1')).toBe('generic');
    expect(detectLikelyClosed('No longer accepting applications')).toBe(true);
  });

  it('calls /api/v1/autopilot/prepare and /api/v1/autopilot/answers with expected JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ packet: { qualified: true }, quota: { remaining: 5 } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await backendClient.prepareAutopilot({
      jd: {
        url: 'https://boards.greenhouse.io/acme/jobs/1',
        platform: 'greenhouse',
        title: 'Java Engineer',
        company: 'Acme',
        rawText: 'Java Spring Boot',
        sanitizedText: 'Java Spring Boot',
        isLikelyClosed: false,
        injectionWarnings: [],
        extractedAt: '2026-12-15T00:00:00Z',
      },
      cv: {
        fullName: 'Priya Nair',
        email: 'priya@example.com',
        links: {},
        summary: 'Java dev',
        experience: [],
        projects: [],
        education: [],
        skills: [],
        updatedAt: '2026-12-15T00:00:00Z',
      },
      profile: {
        targetRoles: ['Java Engineer'],
        workAuthorization: 'Citizen',
        remotePreference: 'any',
        dealbreakers: [],
        bannedAiPhrases: [],
        lockedSections: [],
      },
      minScoreThreshold: 3.5,
      useAi: false,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8080/api/v1/autopilot/prepare',
      expect.objectContaining({ method: 'POST' }),
    );

    await backendClient.getAutopilotAnswers({
      cv: {
        fullName: 'Priya Nair',
        email: 'priya@example.com',
        links: {},
        summary: '',
        experience: [],
        projects: [],
        education: [],
        skills: [],
        updatedAt: '2026-12-15T00:00:00Z',
      },
      profile: {
        targetRoles: [],
        workAuthorization: 'Citizen',
        remotePreference: 'any',
        dealbreakers: [],
        bannedAiPhrases: [],
        lockedSections: [],
      },
    });

    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8080/api/v1/autopilot/answers',
      expect.objectContaining({ method: 'POST' }),
    );
    vi.unstubAllGlobals();
  });
});
