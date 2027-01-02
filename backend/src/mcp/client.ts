/**
 * MCP Client - Real Playwright Browser Automation
 * Fetches actual DOM from live pages via Playwright
 */

import { logger } from '../utils/logger';
import { DOMResponse, DOMElement } from '../types';
import { chromium, Browser, Page } from 'playwright';

export class MCPClient {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private serverUrl: string;

  constructor(serverUrl: string = 'http://localhost:4000') {
    this.serverUrl = serverUrl;
    logger.debug('MCPClient initialized for real Playwright browsers');
  }

  /**
   * Initialize browser (headful mode to see DOM extraction)
   */
  private async initBrowser(): Promise<void> {
    if (this.browser) return;
    // Respect environment flags for headless mode. Default to headless=true for server usage.
    const envMcpHeadless = typeof process.env.MCP_HEADLESS !== 'undefined' ? process.env.MCP_HEADLESS : undefined;
    const envHeadless = typeof process.env.HEADLESS !== 'undefined' ? process.env.HEADLESS : undefined;
    const headless = (envMcpHeadless ? String(envMcpHeadless) : (envHeadless ? String(envHeadless) : 'true')).toLowerCase() === 'true';
    logger.info(`🌐 MCP: Launching Chromium browser (headless=${headless}) for real DOM analysis`);
    this.browser = await chromium.launch({ headless });
  }

  /**
   * Open URL in real browser
   */
  async openUrl(url: string): Promise<void> {
    logger.info(`🔗 MCP: Navigating to ${url} with real Playwright`);

    try {
      await this.initBrowser();
      await this.page?.close();
      this.page = await this.browser!.newPage();
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

      // Wait for networkidle and a short buffer to improve DOM extraction reliability
      await this.page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {
        logger.warn('MCP networkidle timeout');
      });
      await this.page.waitForTimeout(2000);

      logger.success(`✓ MCP: Successfully loaded ${url}`);
    } catch (error) {
      logger.error('✗ MCP: Failed to open URL', error);
      throw error;
    }
  }

  /** The elements a person can use, and with content also headings and tables. Never what fields or tables contain. */
  private async readElements(withContent = false): Promise<DOMElement[]> {
    return this.page!.evaluate((withContent) => {
      const result: any[] = [];

      const selectors = [
        ...(withContent ? ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', '[role="table"]', '[role="grid"]'] : []),
        // include bare input to catch inputs without explicit type attribute
        'input',
        'input[type="text"]',
        'input[type="email"]',
        'input[type="password"]',
        'input[type="number"]',
        'input[type="tel"]',
        'textarea',
        'button',
        'select',
        'a[href]',
        '[role="button"]',
        '[role="link"]',
        '[role="menuitem"]',
        '[data-testid]',
      ];

      function generateSelector(el: HTMLElement): string {
        // Try ID first
        if (el.id && !el.id.match(/^[0-9]/))  {
          return `#${el.id}`;
        }

        // Try name attribute
        if ((el as HTMLInputElement).name) {
          return `[name="${(el as HTMLInputElement).name}"]`;
        }

        // Try type + placeholder
        if ((el as HTMLInputElement).type && (el as HTMLInputElement).placeholder) {
          return `${el.tagName.toLowerCase()}[type="${(el as HTMLInputElement).type}"][placeholder="${(el as HTMLInputElement).placeholder}"]`;
        }

        // Try CSS classes
        if (el.className) {
          const classes = el.className
            .split(' ')
            .filter((c: string) => c && !c.includes('ng-') && !c.includes('react'))
            .slice(0, 3)
            .join('.');
          if (classes) {
            return `.${classes}`;
          }
        }

        // Try aria-label
        if (el.getAttribute('aria-label')) {
          return `[aria-label="${el.getAttribute('aria-label')}"]`;
        }

        // Fallback
        return el.tagName.toLowerCase();
      }

      // Many pages put a label next to its field without connecting the two
      function findNearLabel(el: HTMLElement): { text: string; selector: string } | undefined {
        const fields = 'input, select, textarea';
        if (!el.matches(fields) || ['checkbox', 'radio', 'submit', 'button'].includes((el as HTMLInputElement).type)) return undefined;
        const tag = el.tagName.toLowerCase();
        for (let box = el.parentElement, i = 0; box && i < 5; box = box.parentElement, i++) {
          if (box.querySelectorAll(fields).length > 1) return undefined;
          const text = box.querySelector('label')?.textContent?.trim() || '';
          const className = Array.from(box.classList).find((name) => /^[A-Za-z][\w-]*$/.test(name));
          if (!text || text.length > 60 || !className) continue;
          const same = Array.from(document.querySelectorAll(`.${className}`)).filter((other) => other.textContent?.toLowerCase().includes(text.toLowerCase()) && other.querySelector(tag));
          if (same.length === 1) return { text, selector: `.${className}:has-text("${text.replace(/["\\]/g, '\\$&')}") ${tag}` };
        }
        return undefined;
      }

      {
        // One query, so that an element matching several selectors is listed once
        document.querySelectorAll(selectors.join(',')).forEach((el: Element) => {
          const htmlEl = el as HTMLElement;
          // Skip hidden elements
          if (htmlEl.offsetParent === null || htmlEl.style.display === 'none') return;

          let elementSelector = generateSelector(htmlEl);
          const near = document.querySelectorAll(elementSelector).length === 1 ? undefined : findNearLabel(htmlEl);
          if (near) elementSelector = near.selector;
          // What is typed in a field or listed in a table can be personal, so it is not read
          const isTable = el.tagName === 'TABLE' || ['table', 'grid'].includes(el.getAttribute('role') || '');
          const buttonText = ['submit', 'button', 'reset'].includes((el as HTMLInputElement).type) ? (el as HTMLInputElement).value : '';
          const name = near?.text || (isTable ? el.getAttribute('aria-label') || 'table' : htmlEl.textContent?.trim()) || (el as HTMLInputElement).placeholder || buttonText || (el as HTMLInputElement).name || el.getAttribute('aria-label') || el.tagName;

          result.push({
            name: (name as string).substring(0, 100),
            selector: elementSelector,
            role: el.getAttribute('role') || el.tagName.toLowerCase(),
            placeholder: (el as HTMLInputElement).placeholder || null,
            type: (el as HTMLInputElement).type || null,
            label: Array.from((el as HTMLInputElement).labels || []).map((label) => label.textContent?.trim()).join(' ').trim().slice(0, 100) || el.getAttribute('aria-label') || null,
            testId: el.getAttribute('data-testid') || null,
            href: el.tagName === 'A' ? (el as HTMLAnchorElement).href : undefined,
            visible: true,
          });
        });
      }

      return result.slice(0, withContent ? 100 : 50);
    }, withContent);
  }

  /** The page that is open now. */
  async readOpenPage(): Promise<DOMResponse> {
    const url = this.page!.url();
    const title = await this.page!.title();
    return { url, title, elements: await this.readElements(true), pageType: this.detectPageType(title, url) };
  }

  /** Opens another address in the same session, so a sign-in is kept. */
  async follow(url: string): Promise<DOMResponse> {
    await this.page!.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await this.settle();
    return this.readOpenPage();
  }

  /** Signs in on the open page. Returns whether its sign-in form is gone. Tried once, because more attempts could lock the account. */
  async signIn(username: string, password: string): Promise<boolean> {
    const secret = this.page!.locator('input[type="password"]:visible');
    if ((await secret.count()) !== 1) return false;
    const user = this.page!.locator('input:visible:not([type="password"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"])');
    if ((await user.count()) !== 1) return false;
    await user.fill(username);
    await secret.fill(password);
    await secret.press('Enter');
    const isGone = await secret.waitFor({ state: 'hidden', timeout: 15_000 }).then(() => true, () => false);
    if (isGone) await this.settle();
    return isGone;
  }

  private async settle(): Promise<void> {
    await this.page!.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    await this.page!.waitForTimeout(500);
  }

  /**
   * Get real DOM from current page using Playwright
   */
  async getDomJson(url: string): Promise<DOMResponse> {
    logger.info(`📊 MCP: Analyzing REAL DOM structure for ${url}`);
    logger.info('MCP_ENTERED');

    try {
      // Always load the requested URL; an already open page may be a different one
      await this.openUrl(url);

      const title = await this.page!.title();

      // Before extracting, validate navigation succeeded and add diagnostics
      if (!this.page) throw new Error('MCP: no page available for DOM extraction');
      const currentUrl = this.page.url();
      if (!currentUrl || currentUrl === 'about:blank') {
        const msg = `MCP_NAVIGATION_FAILED: page.url()=${currentUrl}`;
        logger.error(msg);
        throw new Error(msg);
      }

      // Diagnostics: report URL, title, and counts of inputs/buttons
      try {
        logger.info('MCP_URL', await this.page.url());
        logger.info('MCP_TITLE', await this.page.title());
        try {
          const inputCount = await this.page.locator('input').count();
          logger.info('MCP_INPUT_COUNT', inputCount);
        } catch (e) {
          logger.warn('MCP_INPUT_COUNT failed', e instanceof Error ? e.message : String(e));
        }
        try {
          const buttonCount = await this.page.locator('button').count();
          logger.info('MCP_BUTTON_COUNT', buttonCount);
        } catch (e) {
          logger.warn('MCP_BUTTON_COUNT failed', e instanceof Error ? e.message : String(e));
        }
      } catch (diagErr) {
        logger.warn('MCP diagnostics failed', diagErr instanceof Error ? diagErr.message : String(diagErr));
      }

      // Extract real interactive elements from page
      const elements = await this.readElements();

      // Diagnostic: log each extracted element for visibility
      // Also surface explicit input diagnostics so we can trace missing inputs
      const inputs = elements.filter(e => {
        const sel = String((e as any).selector || '').toLowerCase();
        const role = String((e as any).role || '').toLowerCase();
        const type = String((e as any).type || '').toLowerCase();
        return sel.includes('input') || role.includes('input') || ['text','password','email','tel','number'].includes(type) || (!!(e as any).placeholder) || !!(e as any).name;
      });
      try {
        logger.info('MCP_RAW_INPUT_COUNT', inputs.length);
        inputs.forEach((input, idx) => {
          logger.info(`MCP_INPUT_${idx}`, JSON.stringify(input));
        });
      } catch (e) {
        logger.warn('MCP input logging failed', e instanceof Error ? e.message : String(e));
      }

      logger.info('MCP_ELEMENTS_FOUND');
      for (const el of elements) {
        logger.info(JSON.stringify({
          selector: el.selector,
          tag: (el as any).tag || null,
          type: el.type || null,
          name: el.name || null,
          id: (el as any).id || null,
          placeholder: el.placeholder || null,
          text: (el as any).text || null,
          role: (el as any).role || null,
        }));
      }

      const pageType = this.detectPageType(title, url);
      logger.success(`✓ MCP: Found ${elements.length} real interactive elements (${pageType} page)`);

      return {
        url,
        title,
        elements,
        pageType,
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      logger.error('✗ MCP: Failed to get DOM', error);
      throw error;
    }
  }

  /**
   * Generate CSS selector for element
   */
  private generateSelector(el: any): string {
    // Try ID first
    if (el.id && !el.id.match(/^[0-9]/))  {
      return `#${el.id}`;
    }

    // Try name attribute
    if (el.name) {
      return `[name="${el.name}"]`;
    }

    // Try type + placeholder
    if (el.type && el.placeholder) {
      return `${el.tagName.toLowerCase()}[type="${el.type}"][placeholder="${el.placeholder}"]`;
    }

    // Try CSS classes
    if (el.className) {
      const classes = el.className
        .split(' ')
        .filter((c: string) => c && !c.includes('ng-') && !c.includes('react'))
        .slice(0, 3)
        .join('.');
      if (classes) {
        return `.${classes}`;
      }
    }

    // Try aria-label
    if (el.getAttribute('aria-label')) {
      return `[aria-label="${el.getAttribute('aria-label')}"]`;
    }

    // Fallback
    return el.tagName.toLowerCase();
  }

  /**
   * Detect page type from content
   */
  private detectPageType(title: string, url: string): string {
    const combined = `${title}${url}`.toLowerCase();

    if (combined.includes('login') || combined.includes('signin') || combined.includes('auth')) {
      return 'login';
    }
    if (combined.includes('shop') || combined.includes('product') || combined.includes('cart')) {
      return 'ecommerce';
    }
    if (combined.includes('dashboard') || combined.includes('admin')) {
      return 'dashboard';
    }
    if (combined.includes('form') || combined.includes('register')) {
      return 'form';
    }

    return 'generic';
  }

  /**
   * Execute tool call
   */
  async executeTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
    logger.debug(`MCP: Executing tool: ${toolName}`, args);

    switch (toolName) {
      case 'open_url':
        await this.openUrl(args.url as string);
        return { success: true };

      case 'get_dom_json':
        return await this.getDomJson(args.url as string);

      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }
  }

  /**
   * Close browser
   */
  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.page = null;
      logger.info('🌐 MCP: Browser closed');
    }
  }
}

export const mcpClient = new MCPClient(process.env.MCP_SERVER_URL);
console.log('MCP CLIENT LOADED');
