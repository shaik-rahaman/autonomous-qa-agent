/**
 * Stands in for '@playwright/test' when the backend runs a generated spec (see tsconfig.run.json).
 * When a test fails it records the elements of the page it failed on, so that healing looks at
 * that page and not at the start page. Specs themselves are not modified.
 */
import fs from 'fs';
import { test as base } from 'playwright/test';

export * from 'playwright/test';

export const test = base.extend<{ recordFailurePage: void }>({
  recordFailurePage: [
    async ({ page }, use, testInfo) => {
      // Tells a broken application apart from a broken test
      let httpStatus: number | undefined;
      page.on('response', (response) => {
        const request = response.request();
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) httpStatus = response.status();
      });

      await use();

      const target = process.env.QA_FAILURE_PAGE_FILE;
      if (!target || testInfo.status === testInfo.expectedStatus) return;

      try {
        const elements = await page.evaluate(() => {
          const query = 'input, textarea, button, select, a[href], [role="button"], [role="link"], [role="menuitem"], [data-testid]';
          const quote = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

          return Array.from(document.querySelectorAll<HTMLElement>(query))
            .filter((el) => el.getClientRects().length > 0)
            .slice(0, 200)
            .map((el) => {
              const attr = (name: string) => el.getAttribute(name) || '';
              const tag = el.tagName.toLowerCase();
              const classes = attr('class').split(/\s+/).filter(Boolean).slice(0, 3);
              let selector = tag;
              if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) selector = `#${el.id}`;
              else if (attr('name')) selector = `[name="${quote(attr('name'))}"]`;
              else if (attr('data-testid')) selector = `[data-testid="${quote(attr('data-testid'))}"]`;
              else if (attr('placeholder')) selector = `${tag}[placeholder="${quote(attr('placeholder'))}"]`;
              else if (attr('aria-label')) selector = `[aria-label="${quote(attr('aria-label'))}"]`;
              else if (classes.length > 0) selector = classes.map((c) => `.${CSS.escape(c)}`).join('');

              return {
                selector,
                tag,
                role: attr('role') || tag,
                type: attr('type') || null,
                name: (el.textContent?.trim() || attr('placeholder') || attr('name') || attr('aria-label') || tag).slice(0, 100),
                placeholder: attr('placeholder') || null,
                id: el.id || null,
                attributes: {
                  name: attr('name'),
                  id: el.id,
                  placeholder: attr('placeholder'),
                  'aria-label': attr('aria-label'),
                  'data-testid': attr('data-testid'),
                  class: attr('class'),
                },
              };
            });
        });
        fs.writeFileSync(target, JSON.stringify({ url: page.url(), title: await page.title(), httpStatus, elements }));
      } catch (error) {
        console.warn(`Could not record the failure page: ${error instanceof Error ? error.message : error}`);
      }
    },
    { auto: true, timeout: 15_000 },
  ],
});

export default test;
