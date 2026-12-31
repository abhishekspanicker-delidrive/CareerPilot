import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildLinkedInSearchUrl,
  buildNaukriSearchUrl,
  detectAuthOrCaptchaWall,
  extractSearchLinksFromDocument,
  fetchAtsBoardJds,
  fetchPublicGlobalFeedJds,
  findLinkedInClickableCards,
  normalizeJobUrl,
} from './portal-scanner';

describe('portal-scanner', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds LinkedIn and Naukri search URLs and normalizes job URLs', () => {
    const li = buildLinkedInSearchUrl('Java Developer', 'India', {
      remoteOnly: true,
      past24h: true,
    });
    expect(li).toContain('https://www.linkedin.com/jobs/search/');
    expect(li).toContain('keywords=Java+Developer');
    expect(li).toContain('f_WT=2');
    expect(li).toContain('f_TPR=r86400');

    expect(buildNaukriSearchUrl('Java Spring Boot', 'Bengaluru')).toBe(
      'https://www.naukri.com/java-spring-boot-jobs-in-bengaluru',
    );

    expect(
      normalizeJobUrl('https://www.linkedin.com/jobs/view/4099123456/?refId=abc&trk=public'),
    ).toBe('https://www.linkedin.com/jobs/view/4099123456/');
    expect(
      normalizeJobUrl('https://in.linkedin.com/jobs/view/java-developer-at-acme-4099123456?position=1'),
    ).toBe('https://www.linkedin.com/jobs/view/4099123456/');
    expect(
      normalizeJobUrl(
        'https://www.linkedin.com/jobs/search-results?skipRedirect=true&currentJobId=4099123456&keywords=Java',
      ),
    ).toBe('https://www.linkedin.com/jobs/view/4099123456/');
  });

  it('extracts deduplicated job links (including slugged URLs and data-job-id) and detects auth walls', () => {
    const anchors = [
      {
        getAttribute: () => '/jobs/view/111222333/?trk=search',
        href: 'https://www.linkedin.com/jobs/view/111222333/?trk=search',
        textContent: 'Senior Java Engineer',
        closest: () => null,
      },
      {
        getAttribute: () => '/jobs/view/senior-java-engineer-at-acme-111222333?position=1',
        href: 'https://www.linkedin.com/jobs/view/senior-java-engineer-at-acme-111222333?position=1',
        textContent: 'Senior Java Engineer',
        closest: () => null,
      },
      {
        getAttribute: () => '/jobs/view/java-backend-at-beta-444555666?position=2',
        href: 'https://www.linkedin.com/jobs/view/java-backend-at-beta-444555666?position=2',
        textContent: 'Java Backend',
        closest: () => null,
      },
      {
        getAttribute: () => '/jobs/search/?currentJobId=555666777&keywords=Java',
        href: 'https://www.linkedin.com/jobs/search/?currentJobId=555666777&keywords=Java',
        textContent: 'Spring Boot Engineer',
        closest: () => null,
      },
    ];
    const idCards = [
      {
        getAttribute: (attr: string) => (attr === 'data-job-id' ? '777888999' : null),
        querySelector: () => ({ textContent: 'Platform Java Engineer' }),
      },
      {
        getAttribute: (attr: string) =>
          attr === 'data-entity-urn' ? 'urn:li:fsd_jobPosting:888999000' : null,
        querySelector: () => ({ textContent: 'Staff Java Architect' }),
      },
    ];
    const fakeDoc = {
      body: { innerText: 'Search results', textContent: 'Search results' },
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel === 'a[href]') return anchors;
        if (sel.includes('data-job-id')) return idCards;
        return [];
      },
    } as unknown as Document;

    const links = extractSearchLinksFromDocument(
      fakeDoc,
      'https://www.linkedin.com/jobs/search/?keywords=Java',
    );
    expect(links).toHaveLength(5);
    expect(links.map((l) => l.url)).toEqual([
      'https://www.linkedin.com/jobs/view/111222333/',
      'https://www.linkedin.com/jobs/view/444555666/',
      'https://www.linkedin.com/jobs/view/555666777/',
      'https://www.linkedin.com/jobs/view/777888999/',
      'https://www.linkedin.com/jobs/view/888999000/',
    ]);
    expect(
      detectAuthOrCaptchaWall(fakeDoc, 'https://www.linkedin.com/jobs/search/?keywords=Java'),
    ).toBeNull();

    const authDoc = {
      body: {
        innerText: 'Please verify you are human to continue',
        textContent: 'Please verify you are human to continue',
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    } as unknown as Document;
    expect(
      detectAuthOrCaptchaWall(authDoc, 'https://www.linkedin.com/checkpoint/challenge/123'),
    ).toContain('login or security challenge');
  });

  it('extracts LinkedIn job IDs from shadow DOM and <code> Voyager fallback on /jobs/search', () => {
    const shadowAnchor = {
      getAttribute: () => '/jobs/view/9911223344/',
      href: 'https://www.linkedin.com/jobs/view/9911223344/',
      textContent: 'Shadow DOM Java Role',
      closest: () => null,
    };
    const fakeShadowRoot = {
      children: [],
      querySelectorAll: (sel: string) => (sel === 'a[href]' ? [shadowAnchor] : []),
    };
    const shadowHost = {
      shadowRoot: fakeShadowRoot,
      children: [],
    };
    const codeEl = {
      textContent:
        '{"included":[{"entityUrn":"urn:li:fsd_jobPosting:1234567890"},{"entityUrn":"urn:li:fsd_jobPosting:9876543210"}]}',
    };
    const fakeDoc = {
      documentElement: { children: [shadowHost] },
      querySelectorAll: (sel: string) => (sel === 'code' ? [codeEl] : []),
    } as unknown as Document;

    const links = extractSearchLinksFromDocument(
      fakeDoc,
      'https://www.linkedin.com/jobs/search/?keywords=Java',
    );
    expect(links.map((l) => l.url)).toEqual([
      'https://www.linkedin.com/jobs/view/9911223344/',
      'https://www.linkedin.com/jobs/view/1234567890/',
      'https://www.linkedin.com/jobs/view/9876543210/',
    ]);
  });

  it('fetches and parses Greenhouse public board JSON into ExtractedJD', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          jobs: [
            {
              title: 'Staff Java Engineer',
              absolute_url: 'https://boards.greenhouse.io/stripe/jobs/999',
              location: { name: 'Remote' },
              content: '<p>Build Java 21 and PostgreSQL APIs.</p>',
            },
          ],
        }),
      }),
    );

    const jds = await fetchAtsBoardJds('greenhouse_api', 'stripe', 'Stripe');
    expect(jds).toHaveLength(1);
    expect(jds[0]?.platform).toBe('greenhouse');
    expect(jds[0]?.company).toBe('Stripe');
    expect(jds[0]?.rawText).toContain('Java 21 and PostgreSQL');
  });

  it('fetches global Remotive + Arbeitnow feeds without company names and filters by keywords', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('remotive.com')) {
          return {
            ok: true,
            json: async () => ({
              jobs: [
                {
                  url: 'https://remotive.com/remote-jobs/software-dev/java-1',
                  title: 'Senior Java Engineer',
                  company_name: 'CloudPay',
                  candidate_required_location: 'Worldwide',
                  description: '<p>Spring Boot and PostgreSQL microservices.</p>',
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            data: [
              {
                url: 'https://www.arbeitnow.com/jobs/companies/acme/java-backend',
                title: 'Java Backend Developer',
                company_name: 'Acme GmbH',
                location: 'Remote',
                tags: ['Java', 'Spring Boot'],
                description: '<p>Build REST APIs in Java 21.</p>',
              },
              {
                url: 'https://www.arbeitnow.com/jobs/companies/other/hr-manager',
                title: 'HR People Partner',
                company_name: 'Other Corp',
                location: 'Berlin',
                tags: ['Recruiting'],
                description: '<p>Manage hiring pipelines.</p>',
              },
            ],
          }),
        };
      }),
    );

    const jds = await fetchPublicGlobalFeedJds('Java');
    expect(jds).toHaveLength(2);
    expect(jds.map((j) => j.company)).toEqual(expect.arrayContaining(['CloudPay', 'Acme GmbH']));
    expect(jds.some((j) => j.title.includes('HR People Partner'))).toBe(false);
  });

  it('finds clickable left-pane cards in SDUI /jobs/search-results fallback', () => {
    const card1 = {
      textContent: 'Lead Java Engineer · FinTech Corp · Bengaluru · 2h ago',
      contains: (other: unknown) => other === card1,
      getBoundingClientRect: () => ({ width: 340, height: 110, left: 40 }),
    };
    const card2 = {
      textContent: 'Senior Spring Boot Developer · CloudCo · Remote · 4h ago',
      contains: (other: unknown) => other === card2,
      getBoundingClientRect: () => ({ width: 340, height: 110, left: 40 }),
    };
    const leftScrollList = {
      scrollHeight: 1600,
      clientHeight: 600,
      getBoundingClientRect: () => ({ width: 380, height: 600, left: 20 }),
      querySelectorAll: () => [card1, card2],
    };
    const fakeDoc = {
      defaultView: { innerWidth: 1280 },
      documentElement: null,
      querySelectorAll: (sel: string) =>
        sel === 'div, ul, section' ? [leftScrollList] : [],
    } as unknown as Document;

    const cards = findLinkedInClickableCards(fakeDoc);
    expect(cards).toHaveLength(2);
  });
});
