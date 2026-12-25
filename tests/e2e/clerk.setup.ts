import { test as setup } from '@playwright/test';
import { clerkSetup } from '@clerk/testing/playwright';

setup('prepare Clerk development testing token', async () => { await clerkSetup({ dotenv: false }); });
