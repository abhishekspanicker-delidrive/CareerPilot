import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'CareerPilot',
    description:
      'Local-first AI Job Application Copilot: 1-5 job fit scoring, ATS CV tailoring, outreach drafts, and human-in-the-loop autofill.',
    version: '0.1.0',
    permissions: [
      'sidePanel',
      'activeTab',
      'scripting',
      'storage',
      'downloads',
      'tabs',
      'alarms', 
    ],
    host_permissions: [
      'http://localhost:8080/*',
      'http://127.0.0.1:8080/*',
      '*://*.linkedin.com/*',
      '*://*.naukri.com/*',
      '*://*.greenhouse.io/*',
      '*://*.lever.co/*',
      '*://*.ashbyhq.com/*',
      '*://*.myworkdayjobs.com/*',
      'https://boards-api.greenhouse.io/*',
      'https://api.lever.co/*',
      'https://api.ashbyhq.com/*',
      'https://remotive.com/*',
      'https://www.arbeitnow.com/*',
    ],
    side_panel: {
      default_path: 'sidepanel.html',
    },
    action: {
      default_title: 'Open CareerPilot',
    },
  },
});
