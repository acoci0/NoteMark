import config from './playwright.config.mjs';
import { defineConfig } from '@playwright/test';
export default defineConfig({ ...config, testDir: './acceptance', retries: 0 });
